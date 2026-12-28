#pragma once
#include "session/cadence.hpp"
#include "ports/screen_state.hpp"

namespace odesk::screen {
// Coalesce focus and monitor changes independently. Untrusted hints cannot
// raise the negotiated caps, request a mode change or authorize input.
struct Attention {
    Tier tier=Tier::active, wanted=Tier::active;
    unsigned dpi=96, scale=96;
    uint64_t focus_at=0, scale_at=0, hold=0;
    // The first authenticated monitor report establishes the baseline.
    // Apply it on tick without treating startup as a focus change or zoom.
    void initial(Tier next,unsigned value) {
        dpi=scale=value;
        wanted=next;
        focus_at=scale_at=hold=0;
    }
    void request(uint64_t ms,Tier next,unsigned value) {
        if (wanted!=next) {
            wanted=next;
            focus_at=ms+(next==Tier::background ? 500 : next==Tier::active ? 80 : 0);
        }
        if (scale!=value) { scale=value; scale_at=ms+200; }
    }
    void tick(uint64_t ms) {
        if (ms>=focus_at && ms>=hold && tier!=wanted) {
            tier=wanted;
            hold=ms+400;
        }
        if (ms>=scale_at) dpi=scale;
    }
};

// Lease reductions are mandatory. Probe a higher rate only when the
// minimum available throughout a whole interval justifies reconfiguration.
struct StableRate {
    // Overlap the observation periods of successive grants. Rounding
    // noise or an intermediate file release must not spend a whole hold
    // before we start timing the final, larger grant.
    struct Probe { unsigned bps; uint64_t since; };
    Probe probes[8]{};
    unsigned current=0, count=0;
    unsigned apply(uint64_t ms,unsigned limit) {
        if (!current || limit<=current) {
            current=limit;
            count=0;
            return current;
        }
        // Increasing levels, oldest first. A cut preserves only the time
        // for which that lower level really was available continuously.
        uint64_t since=ms;
        while (count && probes[count-1].bps>limit) since=probes[--count].since;
        const auto previous=count ? probes[count-1].bps : current;
        if (limit>previous && (previous<32000 || limit-previous>=previous/16)) {
            if (count==8) --count; // discard the newest probe, never backdate an increase
            probes[count++]={limit,since};
        }
        unsigned ready=0;
        while (ready<count && ms>=probes[ready].since && ms-probes[ready].since>=1200)
            current=probes[ready++].bps;
        if (ready) {
            count-=ready;
            for (unsigned i=0;i<count;++i) probes[i]=probes[i+ready];
        }
        return current;
    }
};

// Session-local intent. Never grant bandwidth or invent an input event.
// Poll first, then refine the most recent retained surface only on confirmed idle.
class Office {
    uint64_t warm_until=0, scroll_until=0, quiet_at=0, expire=0, cooldown=0;
    bool refine=false;
    bool held=false, ctrl=false;
    Motion kind=Motion::steady;
    uint64_t moving_until=0;
public:
    Motion motion(uint64_t ms) const { return ms<moving_until ? kind : Motion::steady; }
    void button(bool down) { held=down; }
    void modifier(bool down) { ctrl=down; }
    bool drag(uint64_t ms) {
        if (!held) return false;
        input(ms,true);
        kind=Motion::drag;
        return true;
    }
    void scaled(uint64_t ms) {
        input(ms,true);
        kind=Motion::zoom;
        refine=true;
        expire=ms+1500;
    }
    bool input(uint64_t ms,bool scroll) {
        const bool wake=ms>=warm_until || (scroll && ms>=scroll_until);
        warm_until=ms+(scroll ? 450 : 250);
        if (scroll) {
            kind=ctrl ? Motion::zoom : Motion::scroll;
            moving_until=ms+700;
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
        if (moved && !held) {
            const auto last=motion(ms);
            input(ms,true);
            if (last==Motion::zoom) kind=last;
        }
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
