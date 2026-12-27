#include "session/cadence.hpp"
#include "session/send_queue.hpp"
#include "adapters/channel/pacing.hpp"
#include <stdio.h>

using namespace odesk::screen;
#define CHECK(...) do { if (!(__VA_ARGS__)) { fprintf(stderr,"08B failed line %d\n",__LINE__); return false; } } while (0)

namespace {
constexpr unsigned pool = 1760000;

bool queue() {
    SendWindow w;
    Flight ack{};
    CHECK(!w.room(4,0) && !w.room(0,pool));
    Flight first{1,1,100,1,200,90000};
    first.barrier = true;
    CHECK(w.push(first) && !w.room(4,pool));
    CHECK(!w.push({1,2,101,2,201,200}) && !w.retire(2,1,100,ack));
    CHECK(!w.expired(199) && w.expired(200));
    CHECK(w.retire(1,1,100,ack) && !w.retire(1,1,100,ack));
    CHECK(w.push({1,2,101,2,201,8000}));
    CHECK(!w.room(4,320000,193) && w.room(4,320000,192));
    CHECK(!w.push({1,4,102,3,202,192}) && !w.push({1,3,101,3,202,192}));
    CHECK(w.push({1,3,102,3,202,192}) && !w.room(4,320000));
    CHECK(!w.retire(1,3,102,ack) && !w.retire(1,2,102,ack));
    CHECK(w.size()==2 && w.bytes()==8192 && w.expired(201));
    CHECK(w.retire(1,2,101,ack) && !w.expired(201) && w.expired(202));
    CHECK(w.retire(1,3,102,ack) && !w.bytes());
    // 30 fps source, fixed 100 ms RTT, ten seconds of continuous motion.
    for (unsigned depth = 1; depth <= 4; depth += 3) {
        unsigned sent = 0;
        for (unsigned t = 0; t < 10000; ++t) {
            if (w.size() && w.front().sent+100 <= t)
                CHECK(w.retire(1,w.front().serial,w.front().stamp,ack));
            if (t*30/1000 != (t+1)*30/1000 && w.room(depth,pool,2000)) {
                ++sent;
                CHECK(w.push({1,sent,t,t,t+1000,2000}));
            }
            CHECK(w.size()<=depth && w.bytes()<=8000 && !w.expired(t));
        }
        CHECK(sent == (depth == 1 ? 100u : 300u));
        w = {};
        CHECK(!w.retire(1,sent,9999,ack));
    }
    CaptureSlot slot{320,180,1,100};
    CHECK(!slot.stale(199) && slot.stale(200) && !CaptureSlot{}.stale(500));
    CHECK(Dispatch::fragment(true,320000)==512 && Dispatch::fragment(true,pool)==1760);
    CHECK(Dispatch::fragment(true,4000000)==2048 && Dispatch::fragment(false,pool)==4096);
    puts("08C bounded window, stale sample, layout and 100 ms RTT: 100 vs 300 frames passed");
    return true;
}

// One source, two independently scheduled consumers. The feedback below is
// deterministic simulated work, not a physical measurement of display FPS.
bool b04() {
    Cadence fast, slow;
    CaptureSchedule<2> source;
    odesk::channel::ScreenPacer link;
    CHECK(fast.begin({60,60,60},false));
    fast.budget(UINT32_MAX);
    unsigned captured = 0, direct = 0, relay = 0;
    for (unsigned t = 0; t < 110000; ++t) {
        if (t == 10000) {
            CHECK(link.reset(true,1,t,1));
            CHECK(slow.begin({60,30,60},true));
        }
        if (t >= 10000 && t < 100000 && !(t%5000)) {
            const bool weak = t >= 40000 && t < 70000;
            CHECK(link.apply({1,t/5000,1000000+t+15000,weak ? 800000u : pool},t,1000000+t));
            slow.budget(link.video_limit(t));
        }
        if (t == 100000) {
            CHECK(link.reset(false,0,t,2));
            slow.budget(0);
        }
        if (t == 101000) CHECK(!link.apply({1,999,1200000,pool},t,1101000));
        const unsigned expected = t < 10000 || t >= 100000 ? 0 :
                                  (t >= 40000 && t < 70000 ? 20 : 30);
        CHECK(fast.plan().target == 60 && slow.plan().target == expected);
        const unsigned needs[] = {fast.plan().capture,slow.plan().capture};
        const auto mask = source.poll(t,needs);
        CHECK(source.rate() == 60 && (!(mask&2) || (mask&1)));
        captured += mask != 0;
        if (mask&1) { ++direct; fast.presented(t,{3,0,4}); }
        if (mask&2) { ++relay; slow.presented(t,{5,0,19}); }
        if (t%1000 == 999) {
            CHECK(direct == 60 && captured == 60 && relay == expected);
            direct = relay = captured = 0;
        }
    }
    return true;
}

bool scheduling() {
    CaptureSchedule<4> group;
    unsigned needs[] = {60,30,24,7};
    unsigned actual[4]{};
    for (unsigned t = 0; t < 10000; ++t) {
        const auto mask = group.poll(t,needs,50);
        CHECK(group.rate() == 50);
        for (unsigned i = 0; i < 4; ++i) actual[i] += (mask>>i)&1;
    }
    CHECK(actual[0] == 500 && actual[1] == 300 && actual[2] == 240 && actual[3] == 70);
    needs[0] = 0;
    CHECK(!(group.poll(10000,needs)&1) && group.rate() == 30);
    needs[1] = needs[2] = needs[3] = 0;
    CHECK(!group.poll(10001,needs) && group.rate() == 0);
    needs[1] = 60;
    CHECK(group.poll(11000,needs) == 2);
    CHECK(group.poll(12000,needs) == 2);
    for (unsigned t = 12000; t <= 12016; ++t) CHECK(!group.poll(t,needs));
    CHECK(group.poll(12017,needs) == 2);
    return true;
}

bool limits() {
    Cadence r;
    CHECK(!r.begin({0,60,60},true) && !r.begin({60,61,60},false) && !r.begin({60,30,0},true));
    CHECK(r.begin({60,30,24},true));
    CHECK(!r.plan().target);
    r.budget(pool);
    CHECK(r.plan().target == 24 && r.plan().bps == pool);
    r.source(20);
    CHECK(r.plan().target == 20);
    r.source(60);
    CHECK(r.plan().target == 24);
    CHECK(r.begin({60,60,60},true));
    for (unsigned routes = 1; routes <= 4; routes *= 2) {
        r.budget(pool/routes);
        CHECK(r.plan().target == (routes == 1 ? 30 : routes == 2 ? 22 : 11));
    }
    r.budget(31999);
    CHECK(!r.plan().target && !r.plan().bps);
    r.budget(32000);
    CHECK(r.plan().target == 5);
    r.budget(0);
    r.presented(2500,{800,900,80});
    CHECK(!r.plan().target && !r.plan().capture);
    r.budget(pool);
    CHECK(r.plan().target == 30);
    CHECK(r.begin({17,60,60},false));
    r.budget(UINT32_MAX);
    CHECK(r.plan().target == 17);
    CHECK(r.begin({60,60,60},false));
    r.budget(480000);
    CHECK(r.plan().target == 16);
    return true;
}

// Six acknowledged changed frames per window, deliberately far below 55.
// Idle source time is never counted as queue or device work.
struct Series {
    Cadence r;
    uint64_t t = 0;
    void window(FrameCost cost) {
        for (unsigned i = 0; i < 6; ++i) {
            r.presented(t,cost);
            t += 200;
        }
    }
};

bool feedback() {
    Series a;
    auto& r = a.r;
    CHECK(r.begin({60,30,60},true));
    r.budget(pool);
    constexpr FrameCost clear{3,0,10}, weak{4,120,15};
    a.window(clear);
    a.window(weak);
    CHECK(r.plan().target == 30);
    r.budget(pool); // renewal between samples must not clear history
    a.window(weak);
    CHECK(r.plan().target == 24 && r.plan().bps == 1408000 && r.limitation() == Constraint::queue);
    for (unsigned i = 0; i < 3; ++i) a.window(clear);
    CHECK(r.plan().target == 27 && r.plan().bps == 1548800);
    a.window(weak);
    CHECK(r.plan().target == 24 && r.plan().bps == 1408000);
    for (unsigned i = 0; i < 4; ++i) a.window(clear);
    CHECK(r.plan().target == 24);
    for (unsigned i = 0; i < 5; ++i) a.window(clear);
    CHECK(r.plan().target == 30 && r.plan().bps == pool);

    // A stable RTT ceiling on the single-outstanding-AU transport is not
    // bandwidth loss. A slow encoder also must not charge the relay twice.
    for (unsigned i = 0; i < 4; ++i) a.window({2,0,50});
    CHECK(r.plan().target < 24 && r.plan().bps == pool && r.limitation() == Constraint::presentation);
    for (unsigned i = 0; i < 9; ++i) a.window(clear);
    CHECK(r.plan().target == 30);
    for (unsigned i = 0; i < 2; ++i) a.window({50,0,8});
    CHECK(r.plan().target == 24 && r.plan().bps == pool && r.limitation() == Constraint::device);
    CHECK(r.begin({60,60,60},false,r.device_limit()));
    r.budget(UINT32_MAX);
    CHECK(r.plan().target == 24 && r.plan().budget == 60);
    for (unsigned i = 0; i < 12; ++i) a.window(clear);
    CHECK(r.plan().target == 60);
    a.window(weak);
    r.interrupt();
    a.window(weak);
    CHECK(r.plan().target == 60);
    for (unsigned ms = 0; ms < 30000; ++ms) {
        r.idle(a.t+ms);
        CHECK(r.plan().target == 60 && r.plan().bps == 1800000);
        CHECK(r.plan().capture == (ms < 500 ? 60 : 10));
    }
    r.activity();
    CHECK(r.plan().capture == 60);
    a.t += 30000;
    for (unsigned i = 0; i < 30; ++i) a.window(clear);
    CHECK(r.plan().target == 60 && r.limitation() == Constraint::none);
    // At five requested frames/s, a 160 ms pacing wait still fits the
    // subscription. It must not be treated as a congested transport.
    CHECK(r.begin({5,60,60},true));
    r.budget(pool);
    for (unsigned i = 0; i < 8; ++i) a.window({4,0,10,43000,160});
    CHECK(r.plan().target == 5 && r.plan().bps == pool && r.limitation() == Constraint::none);
    return true;
}

// N5-B policy replay: fixed application grant. The link serialises each
// frame at 3/1/3 Mbps with no local queue, then we replay persistent local
// backpressure for the full middle phase. Both use a single outstanding AU.
enum class Condition { link, persistent, latency };
bool disturbance(Condition mode) {
    Cadence r;
    CaptureSchedule<1> source;
    CHECK(r.begin({60,30,60},true));
    unsigned initial = 0, restored = 0, lowest = 30, low_bps = pool;
    uint64_t next = 0;
    FrameCost cost{};
    for (unsigned ms = 0; ms < 90000; ++ms) {
        if (!(ms%5000)) r.budget(pool);
        if (ms < next) continue;
        if (next) {
            r.presented(ms,cost);
            initial += ms >= 20000 && ms < 30000;
            restored += ms >= 80000;
            next = 0;
        }
        const auto plan = r.plan();
        CHECK(plan.budget == 30 && plan.bps <= pool);
        const unsigned needs[] = {plan.capture};
        if (!source.poll(ms,needs)) continue;
        const bool weak = ms >= 30000 && ms < 60000;
        if (weak) {
            lowest = lower(lowest,plan.target);
            low_bps = lower(low_bps,plan.bps);
        }
        const unsigned bytes = plan.bps/(8*plan.target);
        const unsigned serial = bytes*8/(weak ? 1000 : 3000);
        if (mode == Condition::latency) {
            // Small, rapidly changing desktop. A delayed ACK alone must
            // lower only the outstanding-frame ceiling, not the byte grant.
            cost = {3,0,weak ? 150u : 50u,256};
            CHECK(plan.bps == pool);
        } else cost = {3,mode == Condition::persistent && weak ? 120u : 0u,8+serial,bytes};
        next = ms+cost.work_ms+cost.blocked_ms+cost.return_ms;
    }
    printf("08B %s: simulated ACKs %u -> %u per 10 s, low %u, final %u fps / %u bps\n",
           mode == Condition::persistent ? "persistent" : mode == Condition::link ? "1 Mbps" : "50/150/50 ms",
           initial,restored,lowest,r.plan().target,r.plan().bps);
    if (mode == Condition::latency) {
        CHECK(lowest <= 8 && initial >= 170 && initial < 200 && restored*10 >= 9*initial);
        return true;
    }
    CHECK(lowest < 30 && lowest >= 5 && low_bps <= 1000000);
    CHECK(initial == 300 && restored*10 >= 9*initial);
    CHECK(r.plan().target == 30 && r.plan().bps == pool);
    return true;
}
} // namespace

int main() {
    if (!queue() || !b04() || !scheduling() || !limits() || !feedback() ||
        !disturbance(Condition::link) || !disturbance(Condition::persistent) ||
        !disturbance(Condition::latency)) return 1;
    puts("08B B04 shared capture, lag, per-path limits, idle, cooldown and weak link recovery passed");
}
