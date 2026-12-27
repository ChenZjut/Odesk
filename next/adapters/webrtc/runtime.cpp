#include "adapters/webrtc/runtime.h"

#include "rtc_base/ssl_adapter.h"
#include "rtc_base/thread.h"

namespace {
thread_local webrtc::Thread* owned = nullptr;
}

int odesk_rtc_acquire() {
    auto* manager = webrtc::ThreadManager::Instance();
    if (owned || manager->CurrentThread() || !webrtc::InitializeSSL()) return 0;
    owned = manager->WrapCurrentThread();
    if (!owned) webrtc::CleanupSSL();
    return owned != nullptr;
}

int odesk_rtc_release() {
    auto* manager = webrtc::ThreadManager::Instance();
    if (!owned || manager->CurrentThread() != owned) return 0;
    manager->UnwrapCurrentThread();
    owned = nullptr;
    return webrtc::CleanupSSL() && !manager->CurrentThread();
}
