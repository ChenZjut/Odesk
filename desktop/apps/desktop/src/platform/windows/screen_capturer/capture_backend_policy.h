/*
 * @Author: DI JUNKUN
 * @Date: 2026-09-23
 * Copyright (c) 2026 by DI JUNKUN, All Rights Reserved.
 */

#ifndef _CAPTURE_BACKEND_POLICY_H_
#define _CAPTURE_BACKEND_POLICY_H_

#include <array>
#include <cstdint>

#include "screen_capture_method.h"

namespace odesk {

enum class CaptureStallAction { Wait, RefreshDxgi, SwitchBackend };

// WGC can fail to start after DXGI requests cursor exclusion. Keep the
// recovery reason through the GDI fallback, separate from driver recovery.
class CursorFallbackRecovery {
 public:
  void BackendChanged(ScreenCaptureMethod method, bool cursor_fallback = false) {
    active_ = cursor_fallback && (method == ScreenCaptureMethod::Wgc ||
                                  method == ScreenCaptureMethod::Gdi);
    safe_since_ = 0;
  }
  bool active() const { return active_; }
  bool pending() const { return active_ && !used_; }
  bool ShouldRetry(uint64_t now, bool safe) {
    if (!pending() || !safe) {
      safe_since_ = 0;
      return false;
    }
    if (!safe_since_ || now < safe_since_) safe_since_ = now;
    if (now - safe_since_ < 2000) return false;
    used_ = true;
    return true;
  }

 private:
  bool active_ = false;
  bool used_ = false;
  uint64_t safe_since_ = 0;
};

// Try to leave an otherwise healthy GDI fallback after a driver restart.
// Keep the attempt count even if DXGI starts and falls straight back to GDI.
class GdiRecovery {
 public:
  void BackendChanged() { healthy_since_ = 0; }
  bool ShouldRetry(uint64_t now, bool eligible) {
    constexpr uint64_t delays[] = {15000, 60000, 180000};
    if (!eligible || attempts_ >= 3) {
      healthy_since_ = 0;
      return false;
    }
    if (!healthy_since_ || now < healthy_since_) healthy_since_ = now;
    if (now - healthy_since_ < delays[attempts_]) return false;
    ++attempts_;
    healthy_since_ = 0;
    return true;
  }

 private:
  unsigned attempts_ = 0;
  uint64_t healthy_since_ = 0;
};

// The first desktop can arrive with no pointer-plane information at all.
// Don't hide the viewer's local pointer just because this sample is missing.
inline constexpr bool AcceptEmbeddedCursor(bool opted_in, bool known_hidden_plane,
                                           bool virtual_output, bool privacy) {
  return opted_in && known_hidden_plane && !virtual_output && !privacy;
}

// A healthy DXGI desktop offers an idle frame every second. Allow two
// missed deliveries, then one refresh interval before changing backends.
// Keep the longer startup allowance for the first frame and other backends.
inline constexpr CaptureStallAction CheckCaptureStall(
    uint64_t now, uint64_t progress, uint64_t last_retry, bool dxgi,
    bool delivered, bool reset_pending) {
  if (!progress || now < progress || now < last_retry)
    return CaptureStallAction::Wait;
  if (dxgi && last_retry && progress <= last_retry)
    return now - last_retry >= 1000 ? CaptureStallAction::SwitchBackend
                                    : CaptureStallAction::Wait;
  if (now - progress < (dxgi && delivered ? 2000u : 3000u) ||
      (last_retry && now - last_retry < 3000))
    return CaptureStallAction::Wait;
  return dxgi && !reset_pending ? CaptureStallAction::RefreshDxgi
                                 : CaptureStallAction::SwitchBackend;
}

inline constexpr std::array<ScreenCaptureMethod, 3> WindowsCaptureBackendOrder(
    bool prefer_gdi = false) {
  if (prefer_gdi)
    return {ScreenCaptureMethod::Gdi, ScreenCaptureMethod::Dxgi,
            ScreenCaptureMethod::Wgc};
  return {ScreenCaptureMethod::Dxgi, ScreenCaptureMethod::Wgc,
          ScreenCaptureMethod::Gdi};
}

}  // namespace odesk

#endif
