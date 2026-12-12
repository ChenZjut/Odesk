#include <mutex>

#include "captured_cursor_state.h"
#include "path_manager.h"
#include "rd_log.h"
#include "screen_capturer_wgc.h"
#include "wgc_plugin_api.h"

namespace {

void InitializePluginLogger() {
  static std::once_flag once;
  std::call_once(once, []() {
    odesk::PathManager path_manager("Odesk");
    odesk::InitLogger(path_manager.GetLogPath().string(), "odesk-wgc");
  });
}

}  // namespace

extern "C" {

odesk::ScreenCapturer* OdeskCreateWgcCapturer() {
  return OdeskCreateWgcCapturerWithFrameRate(nullptr, nullptr);
}

odesk::ScreenCapturer* OdeskCreateWgcCapturerWithFrameRate(
    OdeskWgcReadFrameRate read_rate, const void* context) {
  InitializePluginLogger();
  return new odesk::ScreenCapturerWgc(read_rate, context);
}

void OdeskDestroyWgcCapturer(odesk::ScreenCapturer* capturer) {
  delete capturer;
}

int OdeskSetWgcCursorCapture(odesk::ScreenCapturer* capturer, bool enabled) {
  return static_cast<odesk::ScreenCapturerWgc*>(capturer)->SetCursorCapture(enabled);
}

void OdeskSetWgcPointerRefresh(odesk::ScreenCapturer* capturer, bool enabled) {
  static_cast<odesk::ScreenCapturerWgc*>(capturer)->SetPointerRefresh(enabled);
}

bool OdeskWgcFrameIsRepeat() {
  return odesk::current_capture_frame.repeated;
}

bool OdeskWgcFrameCapturesCursor() {
  return odesk::current_capture_frame.cursor_embedded;
}
}
