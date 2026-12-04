package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
)

// 配对码沿用 Odesk 既有形态：8 位 Crockford Base32，60 秒有效且一次性消费。
const (
	pairCodeAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
	pairCodeLength   = 8
	pairCodeTTL      = 60 * time.Second
	// 配对接口限流：每 IP 每分钟报告 10 次、解析 20 次。
	pairReportLimit  = 10
	pairResolveLimit = 20
	pairRateWindow   = time.Minute
)

// Binding 描述一次设备绑定上报。同一 device_id 重复上报时覆盖可更新字段，
// 并保留最早一次绑定的时间，便于控制台展示“已绑定多久”。
type Binding struct {
	DeviceID   string    `json:"device_id"`
	DeviceName string    `json:"device_name,omitempty"`
	Platform   string    `json:"platform,omitempty"`
	AppVersion string    `json:"app_version,omitempty"`
	UserID     string    `json:"user_id,omitempty"`
	FirstSeen  time.Time `json:"first_seen"`
	LastSeen   time.Time `json:"last_seen"`
}

type bindRequest struct {
	DeviceID   string `json:"device_id"`
	DeviceName string `json:"device_name"`
	Platform   string `json:"platform"`
	AppVersion string `json:"app_version"`
	UserID     string `json:"user_id"`
}

// Store 用内存 map 做查询，用追加 JSONL 做持久化；进程重启时重放文件恢复状态。
type Store struct {
	mu      sync.Mutex
	file    *os.File
	devices map[string]Binding
}

func NewStore(path string) (*Store, error) {
	if dir := filepath.Dir(path); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, fmt.Errorf("create data dir: %w", err)
		}
	}
	store := &Store{devices: make(map[string]Binding)}
	if err := store.load(path); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return nil, fmt.Errorf("open data file: %w", err)
	}
	store.file = file
	return store, nil
}

func (s *Store) load(path string) error {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read data file: %w", err)
	}
	for lineNo, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		var b Binding
		if err := json.Unmarshal([]byte(line), &b); err != nil {
			log.Printf("skip malformed data line %d: %v", lineNo+1, err)
			continue
		}
		if b.DeviceID == "" {
			continue
		}
		s.devices[b.DeviceID] = mergeBinding(s.devices[b.DeviceID], b)
	}
	return nil
}

func mergeBinding(old, next Binding) Binding {
	next.LastSeen = latestTime(old.LastSeen, next.LastSeen)
	if !old.FirstSeen.IsZero() {
		next.FirstSeen = old.FirstSeen
	} else if next.FirstSeen.IsZero() {
		next.FirstSeen = next.LastSeen
	}
	if next.DeviceName == "" {
		next.DeviceName = old.DeviceName
	}
	if next.Platform == "" {
		next.Platform = old.Platform
	}
	if next.AppVersion == "" {
		next.AppVersion = old.AppVersion
	}
	if next.UserID == "" {
		next.UserID = old.UserID
	}
	return next
}

func latestTime(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}

func (s *Store) Bind(req bindRequest, now time.Time) (Binding, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	next := Binding{
		DeviceID:   req.DeviceID,
		DeviceName: req.DeviceName,
		Platform:   req.Platform,
		AppVersion: req.AppVersion,
		UserID:     req.UserID,
		FirstSeen:  now,
		LastSeen:   now,
	}
	merged := mergeBinding(s.devices[req.DeviceID], next)
	if merged.FirstSeen.IsZero() {
		merged.FirstSeen = now
	}

	line, err := json.Marshal(merged)
	if err != nil {
		return Binding{}, fmt.Errorf("encode binding: %w", err)
	}
	if _, err := s.file.Write(append(line, '\n')); err != nil {
		return Binding{}, fmt.Errorf("append binding: %w", err)
	}
	s.devices[merged.DeviceID] = merged
	return merged, nil
}

func (s *Store) List() []Binding {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Binding, 0, len(s.devices))
	for _, b := range s.devices {
		out = append(out, b)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].DeviceID < out[j].DeviceID })
	return out
}

func (s *Store) Count() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.devices)
}

func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.file == nil {
		return nil
	}
	err := s.file.Close()
	s.file = nil
	return err
}

// pairEntry 记录一次性配对码到设备的映射。
type pairEntry struct {
	deviceID  string
	expiresAt time.Time
}

// pairStore 只在内存中保存配对码，不落盘：进程重启后旧码自然失效。
type pairStore struct {
	mu       sync.Mutex
	byCode   map[string]pairEntry
	byDevice map[string]string
	now      func() time.Time
}

func newPairStore() *pairStore {
	return &pairStore{
		byCode:   make(map[string]pairEntry),
		byDevice: make(map[string]string),
		now:      time.Now,
	}
}

// Issue 为设备签发新码，同一设备旧码立即失效。
func (p *pairStore) Issue(deviceID string) (string, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()

	now := p.now()
	p.pruneLocked(now)
	for attempt := 0; attempt < 8; attempt++ {
		code, err := generatePairCode()
		if err != nil {
			return "", false
		}
		if _, exists := p.byCode[code]; exists {
			continue
		}
		if previous, ok := p.byDevice[deviceID]; ok {
			delete(p.byCode, previous)
		}
		p.byCode[code] = pairEntry{deviceID: deviceID, expiresAt: now.Add(pairCodeTTL)}
		p.byDevice[deviceID] = code
		return code, true
	}
	return "", false
}

// Consume 原子消费配对码；过期、未知与已使用统一返回失败。
func (p *pairStore) Consume(code string) (string, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()

	now := p.now()
	p.pruneLocked(now)
	entry, ok := p.byCode[code]
	if !ok {
		return "", false
	}
	delete(p.byCode, code)
	delete(p.byDevice, entry.deviceID)
	return entry.deviceID, true
}

func (p *pairStore) pruneLocked(now time.Time) {
	for code, entry := range p.byCode {
		if !now.Before(entry.expiresAt) {
			delete(p.byCode, code)
			delete(p.byDevice, entry.deviceID)
		}
	}
}

func generatePairCode() (string, error) {
	raw := make([]byte, pairCodeLength)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	code := make([]byte, pairCodeLength)
	for i, b := range raw {
		code[i] = pairCodeAlphabet[int(b)&0x1F]
	}
	return string(code), nil
}

func normalizePairCode(code string) string {
	var normalized strings.Builder
	normalized.Grow(len(code))
	for _, c := range strings.ToUpper(code) {
		switch c {
		case ' ', '\t', '\r', '\n', '-':
			continue
		}
		normalized.WriteRune(c)
	}
	return normalized.String()
}

func validPairCode(code string) bool {
	if len(code) != pairCodeLength {
		return false
	}
	for _, c := range code {
		if !strings.ContainsRune(pairCodeAlphabet, c) {
			return false
		}
	}
	return true
}

// rateCounter 是固定窗口计数器，用于配对接口的按 IP 限流。
type rateCounter struct {
	windowStart time.Time
	count       int
}

type rateLimiter struct {
	mu      sync.Mutex
	entries map[string]rateCounter
	now     func() time.Time
}

func newRateLimiter() *rateLimiter {
	return &rateLimiter{entries: make(map[string]rateCounter), now: time.Now}
}

// Allow 返回是否放行；被拒绝时同时给出建议的 retry_after 秒数。
func (l *rateLimiter) Allow(key string, limit int, window time.Duration) (bool, int) {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := l.now()
	counter := l.entries[key]
	if counter.windowStart.IsZero() || !now.Before(counter.windowStart.Add(window)) {
		l.entries[key] = rateCounter{windowStart: now, count: 1}
		return true, 0
	}
	if counter.count >= limit {
		retry := int(counter.windowStart.Add(window).Sub(now).Seconds())
		if retry < 1 {
			retry = 1
		}
		return false, retry
	}
	counter.count++
	l.entries[key] = counter
	return true, 0
}

type server struct {
	store   *Store
	key     string
	webRoot string
	pairs   *pairStore
	limiter *rateLimiter
	now     func() time.Time
}

func newServer(store *Store, key string) *server {
	return &server{
		store:   store,
		key:     key,
		pairs:   newPairStore(),
		limiter: newRateLimiter(),
		now:     time.Now,
	}
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /devices/bind", s.handleBind)
	mux.HandleFunc("GET /healthz", s.handleHealth)
	mux.HandleFunc("GET /devices", s.handleList)
	mux.HandleFunc("POST /api/pair/report", s.handlePairReport)
	mux.HandleFunc("POST /api/pair/resolve", s.handlePairResolve)
	// 会话预校验已下线：与 join_transmission 重复，固定返回 410。
	mux.HandleFunc("/api/session/verify", s.handleSessionVerify)
	// 其余路径交给静态站点，支持前端路由回退到 index.html。
	mux.Handle("/", spaHandler(s.webRoot))
	return mux
}

func (s *server) authorized(r *http.Request) bool {
	if s.key == "" {
		return true
	}
	return r.Header.Get("X-Odesk-Bind-Key") == s.key
}

func (s *server) handleBind(w http.ResponseWriter, r *http.Request) {
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "unauthorized"})
		return
	}

	var req bindRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	if err := dec.Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid_json"})
		return
	}
	req.DeviceID = strings.TrimSpace(req.DeviceID)
	if req.DeviceID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "device_id_required"})
		return
	}

	binding, err := s.store.Bind(req, s.now())
	if err != nil {
		log.Printf("bind %s failed: %v", req.DeviceID, err)
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "storage_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "device": binding})
}

func (s *server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "devices": s.store.Count()})
}

func (s *server) handleList(w http.ResponseWriter, r *http.Request) {
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "unauthorized"})
		return
	}
	devices := s.store.List()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "devices": devices, "total": len(devices)})
}

// handlePairReport 由被控端调用：登记设备并签发一次性配对码。
// 沿用 Odesk 既有契约，签名校验待与 CrossDesk 设备库打通后补齐。
func (s *server) handlePairReport(w http.ResponseWriter, r *http.Request) {
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "unauthorized"})
		return
	}

	var req struct {
		DeviceID string `json:"device_id"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
	if err := dec.Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid_json"})
		return
	}
	deviceID := strings.TrimSpace(req.DeviceID)
	if !validDeviceID(deviceID) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "device_id_required"})
		return
	}

	ip := clientIP(r)
	if ok, retry := s.limiter.Allow("report-ip:"+ip, pairReportLimit, pairRateWindow); !ok {
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"ok": false, "error": "rate_limited", "retry_after": retry})
		return
	}
	if ok, retry := s.limiter.Allow("report-device:"+deviceID, pairReportLimit, pairRateWindow); !ok {
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"ok": false, "error": "rate_limited", "retry_after": retry})
		return
	}

	code, ok := s.pairs.Issue(deviceID)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "server_error"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"device_id":  deviceID,
		"pair_code":  code,
		"expires_in": int(pairCodeTTL.Seconds()),
	})
}

// handlePairResolve 由控制端调用：用配对码换回设备 ID，码只能用一次。
func (s *server) handlePairResolve(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code string `json:"code"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
	if err := dec.Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid_json"})
		return
	}

	ip := clientIP(r)
	if ok, retry := s.limiter.Allow("resolve-ip:"+ip, pairResolveLimit, pairRateWindow); !ok {
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"ok": false, "error": "rate_limited", "retry_after": retry})
		return
	}

	code := normalizePairCode(req.Code)
	if !validPairCode(code) {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "invalid_or_expired"})
		return
	}
	deviceID, ok := s.pairs.Consume(code)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "invalid_or_expired"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "device_id": deviceID})
}

func (s *server) handleSessionVerify(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusGone, map[string]any{
		"ok":      false,
		"error":   "SESSION_VERIFY_RETIRED",
		"message": "会话预校验已停用，请使用设备 ID 与密码直接连接",
	})
}

func validDeviceID(deviceID string) bool {
	if len(deviceID) != 9 {
		return false
	}
	for _, c := range deviceID {
		if c < '0' || c > '9' {
			return false
		}
	}
	return true
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// spaHandler 托管 web 构建产物；未命中的前端路由回退到 index.html。
func spaHandler(root string) http.Handler {
	fs := http.Dir(root)
	files := http.FileServer(fs)
	indexPath := filepath.Join(root, "index.html")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		clean := path.Clean(r.URL.Path)
		if clean == "/api" || strings.HasPrefix(clean, "/api/") {
			writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "not_found"})
			return
		}
		if _, err := os.Stat(indexPath); err != nil {
			writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "web_root_missing"})
			return
		}
		if clean == "/" {
			http.ServeFile(w, r, indexPath)
			return
		}
		if f, err := fs.Open(clean); err == nil {
			_ = f.Close()
			files.ServeHTTP(w, r)
			return
		}
		http.ServeFile(w, r, indexPath)
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func main() {
	addr := envOr("ODESK_BIND_ADDR", "127.0.0.1:8081")
	dataPath := envOr("ODESK_BIND_DATA", filepath.Join("data", "bindings.jsonl"))
	key := strings.TrimSpace(os.Getenv("ODESK_BIND_KEY"))
	// 静态站点与配对接口同端口：生产由本服务直接托管 web 构建产物。
	webRoot := envOr("ODESK_WEB_ROOT", filepath.Join("web", "dist"))

	store, err := NewStore(dataPath)
	if err != nil {
		log.Fatalf("open store: %v", err)
	}
	defer store.Close()

	srv := newServer(store, key)
	srv.webRoot = webRoot

	httpServer := &http.Server{
		Addr:              addr,
		Handler:           srv.routes(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-stop
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(ctx)
	}()

	log.Printf("odesk business service listening on %s (data=%s, web=%s, auth=%v)",
		addr, dataPath, webRoot, key != "")
	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("listen: %v", err)
	}
}
