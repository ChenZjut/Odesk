#pragma once
#include <stdint.h>

namespace odesk::screen {
// One timeline per authenticated viewer. Local display identity never crosses
// the channel. Use local monotonic milliseconds, never subtract a remote stamp.
struct SurfaceKey {
    uint64_t generation, display, monitor;
    unsigned epoch, width, height, hz;
    bool operator==(const SurfaceKey&) const = default;
};
struct Sample {
    unsigned decoded=0, presented=0, depth=0;
    uint64_t queue_ms=0, decode_ms=0, render_ms=0, freeze_ms=0;
};
class Presentation {
    SurfaceKey key{};
    Sample current{};
    uint64_t start=0, due=0, pending=0;
    bool active=false, waiting=false, painted=false;
    static void peak(uint64_t& n,uint64_t candidate) { if (candidate>n) n=candidate; }
    void check_freeze(uint64_t t) {
        // A healthy static desktop (no pending image) is not a freeze.
        if (painted && waiting && t>=pending && t-pending>=250) {
            peak(current.freeze_ms,t-pending);
            peak(longest,t-pending);
        }
    }
public:
    Sample last{};
    uint64_t longest=0;
    unsigned resets=0, total_decoded=0, total_presented=0, high_water=0;
    bool measured=false;
    static constexpr unsigned capacity=2;
    static unsigned rate(unsigned hz) { return hz>=10 && hz<=500 ? hz : 60; }
    bool bind(SurfaceKey k,uint64_t t) {
        k.hz=rate(k.hz);
        if (active && k==key) return false;
        key=k;
        active=true;
        start=t;
        due=0;
        painted=waiting=measured=false;
        last=current={};
        ++resets;
        return true;
    }
    void hide(uint64_t t) {
        check_freeze(t);
        active=waiting=measured=painted=false;
        last=current={};
        due=0;
    }
    void expect(uint64_t t) {
        if (!active || waiting) return;
        pending=t;
        waiting=true;
    }
    void queued(unsigned n) {
        if (n>current.depth) current.depth=n;
        if (n>high_water) high_water=n;
    }
    bool tick(uint64_t t) {
        if (!active || t<start) return false;
        check_freeze(t);
        if (t-start<1000) return false;
        const auto windows=(t-start)/1000;
        last=windows==1 ? current : Sample{};
        if (windows>1) last.freeze_ms=current.freeze_ms;
        start+=windows*1000;
        current={};
        measured=true;
        return true;
    }
    void decoded(uint64_t queued_at,uint64_t began,uint64_t finished) {
        ++current.decoded;
        ++total_decoded;
        if (began>=queued_at) peak(current.queue_ms,began-queued_at);
        if (finished>=began) peak(current.decode_ms,finished-began);
    }
    bool ready(uint64_t ms) const { return active && (!due || ms*key.hz>=due); }
    void presented(uint64_t began,uint64_t finished) {
        check_freeze(finished);
        waiting=false;
        painted=true;
        ++current.presented;
        ++total_presented;
        if (finished>=began) peak(current.render_ms,finished-began);
        // Fixed point in ms*Hz. A missed slot never builds a catch-up backlog.
        // Start from dispatch, so blocking vsync isn't charged a second time.
        const auto base=began*key.hz;
        if (!due || base>=due+1000) due=base;
        due+=1000;
    }
};
} // namespace odesk::screen
