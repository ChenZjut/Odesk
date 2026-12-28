#pragma once
#include <stdint.h>

namespace odesk::channel {
// Local supervisor -> native endpoint. The trusted parent has already deducted
// the reverse direction, control, audio, files and transport overhead.
struct VideoLease {
    uint32_t generation = 0;
    uint64_t version = 0, expires = 0; // local Unix milliseconds
    unsigned bps = 0;
    static constexpr uint64_t max_safe = 9007199254740991ull;

    bool parse(const char* args) {
        auto field = [&](uint64_t& out, uint64_t limit, char separator) {
            if (*args < '0' || *args > '9') return false;
            out = 0;
            do {
                out = out*10+unsigned(*args++-'0');
                if (out > limit) return false;
            } while (*args >= '0' && *args <= '9');
            return *args++ == separator;
        };
        uint64_t g, rate;
        if (!field(g,UINT32_MAX,' ') || !g || !field(version,max_safe,' ') || !version ||
            !field(expires,max_safe,' ') || !field(rate,2200000,0)) return false;
        generation = uint32_t(g);
        bps = unsigned(rate);
        return true;
    }
};

// One active route per screen worker. Only the old static allocation mode
// derives video from a gross share. Leased rates already represent video.
class ScreenPacer {
    static constexpr uint64_t burst = 8192ull*8000;
    uint64_t stamp = 0, credit = 0;
    uint64_t version = 0, until = 0;
    uint32_t generation = 0;
    unsigned bps = 0, shaped = 0;
    uint64_t capacity = burst;
    void accrue(uint64_t ms) {
        const uint64_t delta = ms-stamp;
        stamp = ms;
        const auto rate = shaped && shaped<bps ? shaped : bps;
        credit = delta >= (capacity-credit+rate-1)/rate ? capacity : credit+delta*rate;
    }
public:
    bool reset(bool relay, unsigned share, uint64_t ms, uint32_t g = 1) {
        const bool local = !relay && share == 2; // explicit local uplink cap
        if (!g || (!local && (relay != (share != 0) || share > 2200000 || (share > 1 && share < 5)))) return false;
        *this = {};
        if (share == 1 || local) generation = g; // pending, no startup credit
        else if (relay) {
            bps = share*4/5;
            credit = burst;
        }
        stamp = ms;
        return true;
    }
    uint32_t leased_generation() const { return generation; }
    unsigned video_limit(uint64_t ms) const {
        if (!generation) return bps ? bps : UINT32_MAX; // static TURN or unmetered direct
        return ms >= stamp && ms < until ? bps : 0;
    }
    bool apply(VideoLease lease, uint64_t ms, uint64_t wall) {
        if (!generation || lease.generation != generation || lease.version <= version ||
            lease.bps > 2200000 || ms < stamp) return false;
        // Delay in the local pipe consumes the grant. A late newer revision
        // fences off its predecessor even if it is already out of time.
        auto ttl = wall && lease.expires > wall ? lease.expires-wall : 0;
        if (ttl > 15000) ttl = 15000; // bound even if clocks differ in precision
        if (!ttl || ms > UINT64_MAX-ttl) lease.bps = 0;
        if (video_limit(ms) && lease.bps >= bps) accrue(ms);
        else credit = 0; // shrink, pause or gap: no saved burst
        stamp = ms;
        bps = lease.bps;
        version = lease.version;
        until = bps ? ms+ttl : ms;
        return true;
    }
    // Local congestion can only tighten the lease. Never mint credit
    // retroactively when recovering. Native relay fragments are <= 2128 B.
    void shape(uint64_t ms,unsigned ceiling) {
        if (!bps || !ceiling || ms<stamp || shaped==ceiling) return;
        accrue(ms);
        shaped=ceiling;
        capacity=4096ull*8000;
        if (credit>capacity) credit=capacity;
    }
    bool allow(uint64_t ms, unsigned bytes) {
        if (!video_limit(ms)) return false;
        if (!bps) return true;
        if (ms < stamp || bytes > 8192) return false;
        accrue(ms);
        const auto cost = bytes*8000ull;
        if (cost > credit) return false;
        credit -= cost;
        return true;
    }
};
} // namespace odesk::channel
