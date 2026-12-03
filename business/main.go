package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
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

type server struct {
	store *Store
	key   string
	now   func() time.Time
}

func newServer(store *Store, key string) *server {
	return &server{store: store, key: key, now: time.Now}
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /devices/bind", s.handleBind)
	mux.HandleFunc("GET /healthz", s.handleHealth)
	mux.HandleFunc("GET /devices", s.handleList)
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

	store, err := NewStore(dataPath)
	if err != nil {
		log.Fatalf("open store: %v", err)
	}
	defer store.Close()

	httpServer := &http.Server{
		Addr:              addr,
		Handler:           newServer(store, key).routes(),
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

	log.Printf("odesk business service listening on %s (data=%s, auth=%v)", addr, dataPath, key != "")
	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("listen: %v", err)
	}
}
