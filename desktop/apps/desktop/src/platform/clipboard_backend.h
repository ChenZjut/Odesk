#ifndef ODESK_PLATFORM_CLIPBOARD_BACKEND_H_
#define ODESK_PLATFORM_CLIPBOARD_BACKEND_H_

namespace odesk::platform {

bool ClipboardMonitoring();
void HandleClipboardChange();
void RunClipboardMonitor(int check_interval_ms);
void WakeClipboardMonitor();

}  // namespace odesk::platform

#endif  // ODESK_PLATFORM_CLIPBOARD_BACKEND_H_
