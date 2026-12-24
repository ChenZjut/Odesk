#include "platform/windows/screen_capturer/capture_backend_policy.h"

int main() {
  using namespace odesk;
  using Method = ScreenCaptureMethod;
  using Action = CaptureStallAction;
  for (const auto method : {Method::Gdi, Method::Wgc}) {
    CursorFallbackRecovery recovery;
    recovery.BackendChanged(method, false);
    if (recovery.pending()) return 1;
    recovery.BackendChanged(method, true);
    if (!recovery.pending() || recovery.ShouldRetry(100, true)) return 2;
    if (recovery.ShouldRetry(2099, true) || recovery.ShouldRetry(2100, false)) return 3;
    if (recovery.ShouldRetry(4000, true) || !recovery.ShouldRetry(6000, true)) return 4;
    // Another cursor fallback during the same session must not loop.
    recovery.BackendChanged(Method::Dxgi);
    recovery.BackendChanged(Method::Gdi, true);
    if (recovery.pending() || recovery.ShouldRetry(10000, true)) return 5;
    recovery = {};
    recovery.BackendChanged(Method::Dxgi, true);
    if (recovery.pending()) return 6;
  }
  if (CheckCaptureStall(3000, 1000, 0, true, true, false) != Action::RefreshDxgi ||
      CheckCaptureStall(3999, 1000, 3000, true, true, false) != Action::Wait ||
      CheckCaptureStall(4000, 1000, 3000, true, true, false) != Action::SwitchBackend ||
      CheckCaptureStall(4000, 1000, 0, false, true, false) != Action::SwitchBackend)
    return 7;
  GdiRecovery gdi;
  if (gdi.ShouldRetry(100, true) || gdi.ShouldRetry(15099, true) ||
      gdi.ShouldRetry(15100, false) || gdi.ShouldRetry(20000, true) ||
      !gdi.ShouldRetry(35000, true)) return 8;
  gdi.BackendChanged();
  if (gdi.ShouldRetry(40000, true) || gdi.ShouldRetry(99999, true) ||
      !gdi.ShouldRetry(100000, true) || gdi.ShouldRetry(101000, true) ||
      !gdi.ShouldRetry(281000, true) || gdi.ShouldRetry(282000, true) ||
      gdi.ShouldRetry(900000, true)) return 9;
  if (!AcceptEmbeddedCursor(true, true, false, false) ||
      AcceptEmbeddedCursor(false, true, false, false) ||
      AcceptEmbeddedCursor(true, false, false, false) ||
      AcceptEmbeddedCursor(true, true, true, false) ||
      AcceptEmbeddedCursor(true, true, false, true)) return 10;
  return 0;
}
