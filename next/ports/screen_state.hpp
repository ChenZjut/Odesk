#pragma once
#include <stdint.h>

namespace odesk::screen {
// ODV1 display hint advertised only by screen viewers, outside the signed
// operation set. An old host can ignore this optional bit.
inline constexpr unsigned pointer_hint=1u<<29;
inline constexpr unsigned attention_hint=1u<<28; // host accepts receiver scheduling hints
enum class Tier : uint8_t { active, background, wall };
enum class Motion : uint8_t { steady, scroll, drag, zoom };
struct Pointer {
    enum Mode : uint8_t { hidden, separate, embedded };
    Mode mode=hidden;
    unsigned x=0,y=0;
    bool operator==(const Pointer&) const = default;
    bool valid() const {
        return mode==separate ? x<=65535 && y<=65535 :
            (mode==hidden || mode==embedded) && !x && !y;
    }
};
// The UI never receives a raw network error, device name or codec payload.
enum class Notice {
    approval, first, refreshing, silent, live, view_only,
    cancelled, stopped, rejected, first_timeout, offline, interrupted, media_error, expired, incompatible
};
inline const char* label(Notice n) {
    switch (n) {
        case Notice::approval: return "approval";
        case Notice::first: return "first";
        case Notice::refreshing: return "refreshing";
        case Notice::silent: return "silent";
        case Notice::live: return "live";
        case Notice::view_only: return "view_only";
        case Notice::cancelled: return "cancelled";
        case Notice::stopped: return "stopped";
        case Notice::rejected: return "rejected";
        case Notice::first_timeout: return "first_timeout";
        case Notice::offline: return "offline";
        case Notice::interrupted: return "interrupted";
        case Notice::media_error: return "media_error";
        case Notice::incompatible: return "no_common_codec";
        case Notice::expired: return "expired";
    }
    return "unknown";
}
} // namespace odesk::screen
