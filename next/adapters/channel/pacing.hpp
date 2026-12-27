#pragma once
#include <stdint.h>

namespace odesk::channel {
// One gross allocation per relayed pair, not one per screen. Preserve headroom
// for control, DTLS/SCTP and TURN. Credit never transfers across a new path.
class ScreenPacer {
    static constexpr uint64_t burst = 8192ull*8000;
    uint64_t stamp = 0, credit = 0;
    unsigned bps = 0;
public:
    bool reset(bool relay, unsigned share, uint64_t ms) {
        if (relay != (share != 0) || share > 2200000 || (relay && share < 5)) return false;
        bps = share*4/5;
        stamp = ms;
        credit = burst;
        return true;
    }
    bool allow(uint64_t ms, unsigned bytes) {
        if (!bps) return true;
        if (ms < stamp || bytes > 8192) return false;
        const uint64_t delta = ms-stamp;
        stamp = ms;
        credit = delta >= (burst-credit+bps-1)/bps ? burst : credit+delta*bps;
        const auto cost = bytes*8000ull;
        if (cost > credit) return false;
        credit -= cost;
        return true;
    }
};
} // namespace odesk::channel
