package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func newTestServer(t *testing.T, key string) (*server, *Store, http.Handler) {
	t.Helper()
	store, err := NewStore(filepath.Join(t.TempDir(), "bindings.jsonl"))
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })
	srv := newServer(store, key)
	srv.webRoot = newTestWebRoot(t)
	return srv, store, srv.routes()
}

// newTestWebRoot 构造最小静态站点，验证 index.html 与 SPA 回退。
func newTestWebRoot(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "index.html"), []byte("<html>odesk</html>"), 0o644); err != nil {
		t.Fatalf("write index.html: %v", err)
	}
	return root
}

func doJSON(t *testing.T, handler http.Handler, method, path, key string, body any) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode body: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	if key != "" {
		req.Header.Set("X-Odesk-Bind-Key", key)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	var payload map[string]any
	if rec.Body.Len() > 0 {
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatalf("decode response %q: %v", rec.Body.String(), err)
		}
	}
	return rec, payload
}

func TestBindAndList(t *testing.T) {
	_, _, handler := newTestServer(t, "")

	rec, payload := doJSON(t, handler, http.MethodPost, "/devices/bind", "", map[string]string{
		"device_id":   "dev-1",
		"device_name": "前台机",
		"platform":    "windows",
		"app_version": "0.1.0-dev",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("bind status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if ok, _ := payload["ok"].(bool); !ok {
		t.Fatalf("bind ok = %v", payload["ok"])
	}

	rec, payload = doJSON(t, handler, http.MethodGet, "/healthz", "", nil)
	if rec.Code != http.StatusOK || payload["devices"].(float64) != 1 {
		t.Fatalf("healthz = %d %v", rec.Code, payload)
	}

	rec, payload = doJSON(t, handler, http.MethodGet, "/devices", "", nil)
	if rec.Code != http.StatusOK || payload["total"].(float64) != 1 {
		t.Fatalf("devices = %d %v", rec.Code, payload)
	}
}

func TestBindRequiresDeviceID(t *testing.T) {
	_, _, handler := newTestServer(t, "")

	rec, payload := doJSON(t, handler, http.MethodPost, "/devices/bind", "", map[string]string{
		"device_name": "no-id",
	})
	if rec.Code != http.StatusBadRequest || payload["error"] != "device_id_required" {
		t.Fatalf("status = %d, payload = %v", rec.Code, payload)
	}
}

func TestAuthRequiredWhenKeyConfigured(t *testing.T) {
	_, _, handler := newTestServer(t, "secret")

	rec, _ := doJSON(t, handler, http.MethodPost, "/devices/bind", "", map[string]string{"device_id": "dev-1"})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated bind status = %d", rec.Code)
	}

	rec, _ = doJSON(t, handler, http.MethodGet, "/devices", "", nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated list status = %d", rec.Code)
	}

	rec, _ = doJSON(t, handler, http.MethodPost, "/devices/bind", "secret", map[string]string{"device_id": "dev-1"})
	if rec.Code != http.StatusOK {
		t.Fatalf("authenticated bind status = %d", rec.Code)
	}
}

func TestRebindUpdatesLastSeenPreservingFirstSeen(t *testing.T) {
	srv, _, handler := newTestServer(t, "")
	first := srv.now()
	srv.now = func() time.Time { return first }

	if rec, _ := doJSON(t, handler, http.MethodPost, "/devices/bind", "", map[string]string{
		"device_id": "dev-1", "device_name": "旧名字",
	}); rec.Code != http.StatusOK {
		t.Fatalf("first bind status = %d", rec.Code)
	}

	second := first.Add(time.Hour)
	srv.now = func() time.Time { return second }
	if rec, _ := doJSON(t, handler, http.MethodPost, "/devices/bind", "", map[string]string{
		"device_id": "dev-1", "device_name": "新名字",
	}); rec.Code != http.StatusOK {
		t.Fatalf("second bind status = %d", rec.Code)
	}

	_, payload := doJSON(t, handler, http.MethodGet, "/devices", "", nil)
	devices := payload["devices"].([]any)
	if len(devices) != 1 {
		t.Fatalf("devices count = %d", len(devices))
	}
	device := devices[0].(map[string]any)
	if device["device_name"] != "新名字" {
		t.Fatalf("device_name = %v", device["device_name"])
	}
}

func TestStorePersistsAcrossRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "bindings.jsonl")

	store, err := NewStore(path)
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}
	if _, err := store.Bind(bindRequest{DeviceID: "dev-1", DeviceName: "持久化"}, time.Now()); err != nil {
		t.Fatalf("Bind: %v", err)
	}
	if err := store.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}

	reloaded, err := NewStore(path)
	if err != nil {
		t.Fatalf("reload NewStore: %v", err)
	}
	defer reloaded.Close()

	list := reloaded.List()
	if len(list) != 1 || list[0].DeviceID != "dev-1" || list[0].DeviceName != "持久化" {
		t.Fatalf("reloaded devices = %+v", list)
	}
}

func TestPairReportAndResolve(t *testing.T) {
	_, _, handler := newTestServer(t, "")

	rec, payload := doJSON(t, handler, http.MethodPost, "/api/pair/report", "", map[string]string{
		"device_id": "319258520",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("report status = %d, body = %s", rec.Code, rec.Body.String())
	}
	code, _ := payload["pair_code"].(string)
	if len(code) != pairCodeLength {
		t.Fatalf("pair_code = %q", code)
	}
	if payload["expires_in"].(float64) != pairCodeTTL.Seconds() {
		t.Fatalf("expires_in = %v", payload["expires_in"])
	}

	// 小写、带分隔符的输入也应被规范化后命中。
	rec, payload = doJSON(t, handler, http.MethodPost, "/api/pair/resolve", "", map[string]string{
		"code": strings.ToLower(code[:4]) + "-" + strings.ToLower(code[4:]),
	})
	if rec.Code != http.StatusOK || payload["device_id"] != "319258520" {
		t.Fatalf("resolve = %d %v", rec.Code, payload)
	}

	// 一次性：同一个码第二次解析必须失败。
	rec, payload = doJSON(t, handler, http.MethodPost, "/api/pair/resolve", "", map[string]string{"code": code})
	if rec.Code != http.StatusNotFound || payload["error"] != "invalid_or_expired" {
		t.Fatalf("second resolve = %d %v", rec.Code, payload)
	}
}

func TestPairResolveRejectsUnknownCode(t *testing.T) {
	_, _, handler := newTestServer(t, "")

	for _, code := range []string{"", "ABC", "IIIIIIII", "AAAAAAAA"} {
		rec, payload := doJSON(t, handler, http.MethodPost, "/api/pair/resolve", "", map[string]string{"code": code})
		if rec.Code != http.StatusNotFound || payload["error"] != "invalid_or_expired" {
			t.Fatalf("code %q => %d %v", code, rec.Code, payload)
		}
	}
}

func TestPairCodeExpires(t *testing.T) {
	srv, _, handler := newTestServer(t, "")
	base := time.Now()
	srv.pairs.now = func() time.Time { return base }

	_, payload := doJSON(t, handler, http.MethodPost, "/api/pair/report", "", map[string]string{
		"device_id": "319258520",
	})
	code := payload["pair_code"].(string)

	srv.pairs.now = func() time.Time { return base.Add(pairCodeTTL) }
	rec, payload := doJSON(t, handler, http.MethodPost, "/api/pair/resolve", "", map[string]string{"code": code})
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expired resolve = %d %v", rec.Code, payload)
	}
}

func TestPairReportValidationAndAuth(t *testing.T) {
	_, _, handler := newTestServer(t, "secret")

	rec, _ := doJSON(t, handler, http.MethodPost, "/api/pair/report", "", map[string]string{"device_id": "319258520"})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated report = %d", rec.Code)
	}

	rec, payload := doJSON(t, handler, http.MethodPost, "/api/pair/report", "secret", map[string]string{"device_id": "123"})
	if rec.Code != http.StatusBadRequest || payload["error"] != "device_id_required" {
		t.Fatalf("invalid device = %d %v", rec.Code, payload)
	}

	rec, _ = doJSON(t, handler, http.MethodPost, "/api/pair/report", "secret", map[string]string{"device_id": "319258520"})
	if rec.Code != http.StatusOK {
		t.Fatalf("authenticated report = %d", rec.Code)
	}
}

func TestSessionVerifyRetired(t *testing.T) {
	_, _, handler := newTestServer(t, "")

	rec, payload := doJSON(t, handler, http.MethodPost, "/api/session/verify", "", map[string]string{"device_id": "319258520"})
	if rec.Code != http.StatusGone || payload["error"] != "SESSION_VERIFY_RETIRED" {
		t.Fatalf("session verify = %d %v", rec.Code, payload)
	}
}

func TestStaticHostingWithSpaFallback(t *testing.T) {
	_, _, handler := newTestServer(t, "")
	raw := func(target string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, target, nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}

	rec := raw("/")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "odesk") {
		t.Fatalf("index = %d %q", rec.Code, rec.Body.String())
	}

	// 前端路由未命中真实文件时回退到 index.html。
	rec = raw("/dashboard")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "odesk") {
		t.Fatalf("spa fallback = %d %q", rec.Code, rec.Body.String())
	}

	rec = raw("/api/unknown")
	var payload map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode api response %q: %v", rec.Body.String(), err)
	}
	if rec.Code != http.StatusNotFound || payload["error"] != "not_found" {
		t.Fatalf("unknown api = %d %v", rec.Code, payload)
	}
}
