#pragma once
#include <stdint.h>
#include "ports/screen_state.hpp"
#include "ports/scene.hpp"

namespace odesk::screen {

constexpr unsigned lower(unsigned a, unsigned b) { return a < b ? a : b; }
constexpr unsigned higher(unsigned a, unsigned b) { return a > b ? a : b; }

// Values belong to a single approved stream. The receiver can only tighten
// its request. A missing lease and an unmetered direct route are distinct.
struct FrameIntent {
    unsigned requested = 60, receiver = 60, device = 60;
    bool valid() const {
        return requested && requested <= 60 && receiver && receiver <= 60 && device && device <= 60;
    }
    unsigned negotiated() const { return lower(requested,receiver); }
};

struct FramePlan {
    unsigned budget = 0, target = 0, capture = 0, bps = 0;
};

enum class Constraint { none, queue, device, presentation };

// One observation per *acknowledged* update. No observations for polls with
// no new desktop image. All intervals are measured on the same host clock.
struct FrameCost {
    unsigned work_ms;     // acquire through conversion and encoding
    unsigned blocked_ms;  // transport buffer backpressure
    unsigned return_ms;   // last send through presentation ACK
    unsigned bytes = 0;   // access unit only, never the desktop content
    unsigned paced_ms = 0; // authorized waits inside the local byte pacer
    unsigned depth = 1;    // independent outstanding frames allowed on this route
};

class Cadence {
    static constexpr unsigned codec_limit = 1800000;
    struct Window {
        uint64_t start = 0, work = 0, cycle = 0;
        unsigned count = 0, over = 0, peak = 0, loaded = 0;
    } w;
    struct Adaptation {
        unsigned net = 60, device = 60, delivery = 60, bps = codec_limit;
    } caps, previous;
    FrameIntent intent;
    Tier tier=Tier::active;
    Scene scene=Scene::office;
    bool dense=false, moving=false;
    bool relay = false, probing = false, still = false, gap = false;
    unsigned grant = 0, refresh = 60, good = 0, bad = 0, base = UINT32_MAX;
    uint64_t idle_since = 0, cool_until = 0, last_ack = 0;
    Constraint last_bad = Constraint::none;
    unsigned raise(unsigned v) const {
        const unsigned divisor = probing ? 5 : 10;
        return v+(v+divisor-1)/divisor;
    }
    void window_reset() {
        w = {};
        bad = good = 0;
        last_bad = Constraint::none;
    }
    void decide(uint64_t ms) {
        const auto current = plan();
        const auto fps = current.target;
        const auto n = w.count;
        // Require sustained pressure. A lone large keyframe, scheduler hitch
        // or a low number of changed frames cannot lower this subscription.
        const bool hot = w.work*fps > uint64_t(1050)*n;
        const bool slow = w.cycle*fps > uint64_t(1150)*n;
        // Even a narrow link can saturate before any
        // sender queue fills. Require both payload and increased latency.
        const bool pressure = (w.over >= 2 && w.over*3 >= n) ||
            (!hot && slow && w.loaded*2 >= n);
        const auto reason = pressure ? Constraint::queue : hot ? Constraint::device :
                            slow ? Constraint::presentation : Constraint::none;
        const bool clear = w.peak < 40 && w.cycle*fps <= uint64_t(1050)*n;
        w = {};
        if (reason != Constraint::none) {
            good = 0;
            if (probing) {
                caps = previous;
                probing = false;
                cool_until = ms+5000;
                bad = 0;
                return;
            }
            bad = last_bad == reason ? bad+1 : 1;
            last_bad = reason;
            if (bad < 2) return;
            bad = 0;
            // Back off a single cause. Never infer link bandwidth from the
            // number of frames painted, or debit a slow codec as network loss.
            const auto next = higher(lower(5,fps),fps*4/5);
            if (reason == Constraint::queue) {
                caps.net = next;
                caps.bps = lower(current.bps,higher(64000,current.bps*4/5));
            } else if (reason == Constraint::device) caps.device = next;
            else caps.delivery = next;
            return;
        }
        bad = 0;
        if (!clear) { good = 0; probing = false; return; }
        // Start after three clean windows. On a continuing run of clean
        // evidence advance one step per window, with rollback on regression.
        if (++good < 3 && !probing) return;
        good = 0;
        if (ms < cool_until) return;
        previous = caps;
        // Compare against the effective target, never e.g. 55/60 on a
        // negotiated 30 fps path. Probe only one limiting resource at a time.
        if (caps.device == fps && fps < current.budget) {
            caps.device = lower(60,raise(fps));
        } else if (caps.delivery == fps && fps < current.budget) {
            caps.delivery = lower(60,raise(fps));
        } else if ((caps.net == fps && fps < current.budget) || caps.bps < grant) {
            caps.net = lower(60,raise(caps.net));
            caps.bps = lower(codec_limit,raise(caps.bps));
        } else {
            probing = false;
            return;
        }
        probing = true;
    }
public:
    // New authenticated route, new link evidence. Device pressure belongs
    // to the host and survives a transport handoff.
    bool begin(FrameIntent value, bool through_turn, unsigned device_limit = 60) {
        if (!value.valid() || !device_limit || device_limit > 60) return false;
        *this = {};
        intent = value;
        relay = through_turn;
        caps.device = device_limit;
        return true;
    }
    unsigned device_limit() const { return caps.device; }
    unsigned source_limit() const { return refresh; }
    FrameIntent limits() const { return intent; }
    void prefer(Scene mode) { scene=mode; }
    Limit constraint() const {
        if (!grant) return Limit::suspended;
        if (tier!=Tier::active) return Limit::background;
        if (still) return Limit::idle;
        const auto cause=limitation();
        if (cause==Constraint::device) return Limit::device;
        if (cause==Constraint::queue) return Limit::queue;
        if (cause==Constraint::presentation) return Limit::display;
        const auto p=plan();
        if (p.capture<p.target) return Limit::density;
        if (p.target<intent.requested && p.target==intent.device) return Limit::device;
        if (p.target<intent.requested && (p.target==refresh || p.target==intent.receiver)) return Limit::display;
        if (p.target<intent.requested) return relay ? Limit::relay : Limit::budget;
        return Limit::none;
    }
    bool view(Tier next,unsigned dpi,bool motion) {
        const auto before=plan();
        if (tier!=next) {
            tier=next;
            if (tier==Tier::active) activity();
            window_reset();
            probing=false;
            last_ack=0;
        }
        dense=dpi>=144 || (dense && dpi>120);
        moving=motion;
        return before.capture!=plan().capture || before.bps!=plan().bps;
    }
    void interrupt() {
        window_reset();
        probing = still = gap = false;
    }
    void source(unsigned fps) {
        if (fps && fps <= 60 && fps != refresh) { refresh = fps; interrupt(); }
    }
    bool budget(unsigned bps) {
        bps = bps < 32000 ? 0 : lower(bps,codec_limit);
        if (grant == bps) return false; // ordinary renewal retains all evidence
        grant = bps;
        interrupt();
        return true;
    }
    FramePlan plan() const {
        if (!grant) return {};
        const unsigned path = relay ? 30 : 60;
        // Initial density estimate, not a measured link rate. The pacer
        // continues to enforce the independent byte limit even at the floor.
        const unsigned network = lower(path,higher(5,grant/(relay ? 40000 : 30000)));
        const unsigned ceiling=tier==Tier::wall ? 2 : tier==Tier::background ? 10 : 60;
        const unsigned hard = lower(ceiling,lower(lower(intent.negotiated(),intent.device),lower(refresh,network)));
        const unsigned target = lower(hard,lower(caps.net,lower(caps.device,caps.delivery)));
        const auto capture=lower(target,still ? 10 : scene==Scene::office && dense && !moving ? 30 : 60);
        const unsigned limit=tier==Tier::wall ? 128000 : tier==Tier::background ? 480000 : codec_limit;
        return {hard,target,capture,lower(limit,lower(grant,caps.bps))};
    }
    Constraint limitation() const {
        const auto p = plan();
        if (p.target == caps.device && p.target < p.budget) return Constraint::device;
        if (p.target == caps.delivery && p.target < p.budget) return Constraint::presentation;
        if (p.target < p.budget || p.bps < grant) return Constraint::queue;
        return Constraint::none;
    }
    void idle(uint64_t ms) {
        if (!gap) { gap = true; idle_since = ms; }
        if (!still && ms-idle_since >= 500) {
            still = true;
            window_reset();
        }
    }
    void activity() { gap = still = false; }
    // Re-test a stale low estimate on the first operation after idle.
    // Retain grant, source and device ceilings, rollback and cooldown.
    void wake(uint64_t ms) {
        const auto p=plan();
        if (still) last_ack=0; // ignore the quiet gap, retain a new recovery probe
        if (tier==Tier::active && still && !probing && ms>=cool_until && p.target && p.target<p.budget) {
            previous=caps;
            const auto step=lower(p.budget,p.target+higher(1,p.target/5));
            if (caps.delivery==p.target) caps.delivery=step;
            else if (caps.net==p.target) caps.net=step;
            else caps.device=step;
            probing=true;
            cool_until=ms+3000;
        }
        activity();
    }
    void presented(uint64_t ms, FrameCost cost) {
        if (tier!=Tier::active || !grant || still || (last_ack && ms <= last_ack)) return;
        if (last_ack && ms-last_ack > 1500) interrupt();
        last_ack = ms;
        if (!w.count) w.start = ms;
        ++w.count;
        base = lower(cost.return_ms,base);
        // Stable high RTT limits the bounded flight window but is
        // not a growing queue. Charge excess RTT and local stalls only once.
        const unsigned queued = cost.blocked_ms ?
            higher(cost.blocked_ms,cost.return_ms-base) : 0;
        w.peak = higher(w.peak,queued);
        w.over += queued > 100;
        const auto p = plan();
        w.loaded += uint64_t(cost.bytes)*8*p.target*2 >= p.bps &&
                    (cost.return_ms-base >= 15 || cost.blocked_ms >= 40);
        w.work += cost.work_ms;
        // Only the presentation round trip overlaps. Local capture, encode
        // and buffer pressure are paid once per frame regardless of depth.
        const auto depth = lower(4,higher(1,cost.depth));
        w.cycle += uint64_t(cost.work_ms)+cost.blocked_ms+cost.paced_ms+
                   (uint64_t(cost.return_ms)+depth-1)/depth;
        if (ms-w.start >= 1000 && w.count >= 3) decide(ms);
    }
};

// One instance per approved physical source. Each subscription has a separate
// phase. Changing a slow subscriber must not rephase the fast source clock.
template<unsigned N>
class CaptureSchedule {
    static_assert(N && N <= 32);
    unsigned hz = 0, phase[N]{}, last[N]{};
    uint64_t due = 0;
public:
    unsigned rate() const { return hz; }
    uint32_t poll(uint64_t ms, const unsigned (&needs)[N], unsigned source = 60) {
        unsigned peak = 0;
        for (auto fps : needs) peak = higher(peak,fps);
        peak = lower(60,lower(peak,source));
        if (!peak) { *this = {}; return 0; }
        if (peak != hz) {
            for (auto& p : phase) p = hz ? p*peak/hz : 0;
            hz = peak;
            due = ms*hz;
        }
        for (unsigned i = 0; i < N; ++i)
            if (!needs[i]) last[i] = phase[i] = 0;
        const auto now = ms*hz;
        if (now < due) return 0;
        // Absolute rational clock. Skip missed periods, never repay a backlog
        // as a catch-up burst after a long encode or scheduler suspension.
        due = now-due >= 1000 ? now+1000 : due+1000;
        uint32_t mask = 0;
        for (unsigned i = 0; i < N; ++i) {
            const auto rate = lower(hz,needs[i]);
            if (!rate) continue;
            phase[i] = last[i] ? phase[i]+rate : hz;
            last[i] = rate;
            if (phase[i] >= hz) {
                phase[i] -= hz;
                mask |= uint32_t(1)<<i;
            }
        }
        return mask;
    }
};
} // namespace odesk::screen
