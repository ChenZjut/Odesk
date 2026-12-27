#include "apps/observed_operation.hpp"
#include "session/coordinator.hpp"
#include "tests/probe.hpp"

namespace odesk::test {
namespace {
using namespace wire;
using trace::Recorder;
constexpr Id seed = 93847561029384ULL;
constexpr Owner active{seed, seed+1, 1, 1, seed+2};
constexpr Id target = seed+3;
constexpr Id frame_id = seed+4;

#define CHECK(test) do { if (!(test)) { fprintf(stderr, "03C check failed at %d\n", __LINE__); return false; } } while (0)

// Pass real 03B packets through both ends. Virtual controller times never subtract a host clock.
bool input(Recorder& log, trace::Meter& meter, Owner owner, bool lose_result = false) {
    constexpr Id peer = seed + 5;
    const auto client = hello(Role::desktop, peer, target);
    const auto host = hello(Role::host, target, peer);
    Link rx, tx;
    CHECK(negotiate(client, host, Role::host, tx) == Error::ok);
    CHECK(negotiate(host, client, Role::desktop, rx) == Error::ok);
    Frame sent{Kind::key, tx.minor};
    sent[F::source] = peer; sent[F::target] = target;
    sent[F::s] = owner.session; sent[F::g] = owner.generation; sent[F::p] = owner.permission;
    sent[F::q] = 1; sent[F::key] = 57123; sent[F::down] = 1;
    Packet packet;
    Frame request;
    CHECK(encode(sent, packet) == Error::ok && decode(packet.bytes, packet.size, request) == Error::ok);
    ObservedOperation operation(log, owner, seed+6, sent);
    Inbox inbox(rx);
    Grant grant{};
    grant.session = owner.session;
    grant.generation = uint32_t(owner.generation);
    grant.permission = uint32_t(owner.permission);
    grant.rights = uint32_t(Cap::control);
    grant.until = 100;
    const auto start = meter.now_us;
    auto ack = [&](Result result, uint64_t delta) {
        meter.now_us = start + delta;
        Frame reply;
        Packet p;
        return encode(receipt(request, result.phase, result.reason), p) == Error::ok &&
            decode(p.bytes, p.size, reply) == Error::ok && operation.apply(tx, reply);
    };
    CHECK(ack(inbox.receive(request, grant, 1), 1300));
    CHECK(ack(inbox.claim(request, grant, 2), 4200));
    auto done = inbox.finish(request, Phase::completed);
    if (lose_result) {
        meter.now_us += 100000;
        operation.timeout();
        return true;
    }
    CHECK(ack(done, 6500));
    CHECK(!ack(inbox.receive(request, grant, 3), 7000));
    meter.now_us = start + 23750;
    log.observe(Step::presented, owner, Cause::none, frame_id+1);
    operation.visible(frame_id+1);
    return true;
}

bool private_payloads(Recorder& log) {
    static constexpr uint8_t secret[] =
        "password=canary-03C ticket=private-token clipboard-text /private/secret-name.txt 192.0.2.13";
    const Link link{seed+5, target, Role::host, MINOR, supported[MINOR]};
    const Kind kinds[] = {Kind::clipWrite, Kind::fileBlock};
    for (auto kind : kinds) {
        Frame frame{kind, MINOR};
        frame[F::source] = link.local; frame[F::target] = link.remote;
        frame[F::s] = active.session; frame[F::g] = active.generation; frame[F::p] = active.permission;
        frame[F::q] = 1;
        if (kind == Kind::fileBlock) frame[F::t] = seed+7;
        else { frame[F::content] = seed+8; frame[F::focus] = seed+9; }
        frame.data = secret; frame.size = sizeof(secret)-1;
        Packet p;
        Frame request;
        CHECK(encode(frame, p) == Error::ok && decode(p.bytes, p.size, request) == Error::ok);
        ObservedOperation action(log, active, 0, request);
        CHECK(action.apply(link, receipt(request, Phase::rejected, Reason::denied)));
    }
    return true;
}

bool connection(unsigned series) {
    Probe probe(active);
    auto& meter = probe.meter;
    Recorder log(meter);
    Coordinator session(probe, probe, &log);
    CHECK(session.begin(active.attempt, target));
    meter.now_us = 80000;
    if (series == 8 || series == 9) {
        probe.notice = series != 8;
        probe.allow_open = series != 9;
        CHECK(!session.admit(active) && probe.clean());
        return log.write(stdout, series);
    }
    CHECK(session.admit(active));
    meter.now_us = 110250;
    log.observe(Step::media_arrived, active, Cause::none, frame_id);
    meter.now_us = 115500;
    log.observe(Step::decoded, active, Cause::none, frame_id);
    meter.now_us = 120000;
    CHECK(session.presented(active, frame_id));
    CHECK(!session.presented(active, frame_id));
    meter.now_us = 123000;
    CHECK(session.input_ready(active));
    log.queue(active, 2, 2048, 8);
    log.budget(active, 300000, 2200000, 950000, Cause::congestion);
    CHECK(input(log, meter, active, series == 10));
    if (series == 5) CHECK(private_payloads(log));
    meter.now_us = 1000000;
    log.route(active, 2, Cause::network);
    log.queue(active, 0, 0, 0);
    meter.now_us += 5000;
    if (series == 10) CHECK(session.stop(active.attempt, Cause::timeout));
    else CHECK(session.closed(active));
    probe.complete(active);
    log.observe(Step::released, active);
    CHECK(probe.clean());
    return log.write(stdout, series);
}

// Synthetic recovery markers only. Actual reconnect policy belongs to 04B/07B.
bool recovery(bool child) {
    trace::Meter meter;
    Recorder log(meter);
    log.observe(Step::attempt, {active.attempt, 0, 0, 0, 0});
    meter.now_us = 20000;
    log.observe(Step::admitted, active);
    meter.resources = 1;
    meter.now_us = 50000;
    log.observe(Step::network_lost, active, Cause::network);
    meter.now_us = 1000000;
    log.observe(Step::network_back, active);
    meter.now_us += 5000;
    log.observe(Step::signaling_ready, active);
    auto next = active;
    meter.now_us += 10000;
    if (child) {
        next.attempt += 10; next.session += 10;
        log.mark(Step::retry, {next.attempt, 0, 0, 0, 0}, {0, 0, 0, 0, active.attempt});
        meter.now_us += 10000;
        log.observe(Step::admitted, next);
    } else {
        ++next.generation;
        log.observe(Step::resumed, next);
    }
    meter.now_us = 1050000;
    log.observe(Step::input_ready, next);
    meter.now_us += 1000;
    log.observe(Step::media_arrived, next, Cause::none, frame_id);
    meter.now_us += 1000;
    log.observe(Step::decoded, next, Cause::none, frame_id);
    meter.now_us += 1000;
    log.observe(Step::presented, next, Cause::none, frame_id);
    CHECK(input(log, meter, next));
    meter.resources = 0;
    log.observe(Step::stopped, next, Cause::revoked);
    return log.write(stdout, child ? 7 : 6);
}

bool guards() {
    trace::Meter m;
    Recorder full(m), backwards(m), invalid(m);
    for (unsigned i = 0; i < 257; ++i) full.observe(Step::input_ready, active);
    CHECK(!full.complete() && !full.write(stdout, 1));
    m.now_us = 2;
    backwards.observe(Step::input_ready, active);
    m.now_us = 1;
    backwards.observe(Step::stopped, active, Cause::local_stop);
    CHECK(!backwards.complete());
    invalid.observe(Step::stopped, active, Cause::count);
    CHECK(!invalid.complete());
    return true;
}
} // namespace

bool observations() {
    return guards() && connection(5) && recovery(false) && recovery(true) &&
           connection(8) && connection(9) && connection(10);
}
} // namespace odesk::test
