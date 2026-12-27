#pragma once
#include <chrono>
#include <stdint.h>

namespace odesk::screen {
// Acquisition, frame timestamps and feedback intervals only. Keep the original
// clock domain for approvals, lease expiry and reconnect deadlines.
inline uint64_t media_now() {
    using namespace std::chrono;
    return uint64_t(duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count());
}
} // namespace odesk::screen
