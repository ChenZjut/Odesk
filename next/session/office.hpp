#pragma once
#include "session/cadence.hpp"
#include "ports/screen_state.hpp"

namespace odesk::screen {
// Session-local intent. Never grant bandwidth or invent an input event.
// Poll first, then refine the most recent retained surface only on confirmed idle.
class Office {
    uint64_t warm_until=0, scroll_until=0, quiet_at=0, expire=0, cooldown=0;
    bool refine=false;
public:
    bool input(uint64_t ms,bool scroll) {
        const bool wake=ms>=warm_until || (scroll && ms>=scroll_until);
        warm_until=ms+(scroll ? 450 : 250);
        if (scroll) {
            if (ms>=scroll_until) refine=false;
            scroll_until=ms+450;
            quiet_at=ms+240;
        } else {
            scroll_until=0;
            refine=false;
        }
        return wake;
    }
    void image(uint64_t ms,bool moved) {
        if (moved) input(ms,true);
        // Follow inertial scrolling while changes keep coming. Never repeat
        // the pre-scroll image when a wheel event had no visible effect.
        refine=ms<scroll_until || (refine && ms<quiet_at);
        quiet_at=ms+240;
        expire=ms+1500;
    }
    bool warm(uint64_t ms) const { return ms<warm_until; }
    bool take(uint64_t ms,unsigned bps,bool clear) {
        if (!refine || ms<quiet_at || ms<cooldown) return false;
        if (ms>=expire) { refine=false; return false; }
        if (!clear || bps<160000) return false;
        refine=false;
        cooldown=ms+1000;
        return true;
    }
};

// Latest position wins. Cursor updates never take a video/ACK slot.
struct PointerChannel {
    Pointer latest{}, sent{};
    uint64_t due=0;
    bool ready(uint64_t ms) const { return latest!=sent && ms>=due; }
    void commit(uint64_t ms,bool relay) {
        sent=latest;
        due=ms+(relay ? 125 : 50);
    }
};
} // namespace odesk::screen
