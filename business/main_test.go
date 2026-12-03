package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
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
	return srv, store, srv.routes()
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
