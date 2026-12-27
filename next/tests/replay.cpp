#include "session/coordinator.hpp"
#include "desktop/view.hpp"
#include "wire/protocol.hpp"
#include <stdio.h>
#include <string.h>

using namespace odesk;

namespace {
constexpr Owner a1{1, 1, 1, 1, 1}, a2{2, 2, 1, 1, 1};
using wire::Kind;
using wire::F;
struct Event {
    int ms;
    Kind kind;
    Owner owner;
};
constexpr Event b01[] = {
    {0, Kind::join, a1}, {50, Kind::admit, a1}, {100, Kind::cancel, a1},
    {150, Kind::closed, a1}, {200, Kind::join, a2}, {300, Kind::admit, a2},
    {400, Kind::inputReady, a2}, {500, Kind::firstFrame, a2}, {600, Kind::admit, a1},
    {700, Kind::firstFrame, a1}, {800, Kind::closed, a1}
};

struct Probe final : Transport, Host {
    bool notice = true, local_stop = true, allow_open = true;
    Owner attached{}, live{}, retiring{};
    int opens = 0, closes = 0, writes = 0, errors = 0;

    bool can_reuse_trust(Id target) const override { return target == 1; }
    bool attach_notice_and_stop(Owner who) override {
        if (attached.session) ++errors;
        if (!notice || !local_stop) return false;
        attached = who;
        return true;
    }
    bool open(Owner who) override {
        if (attached != who || live.session) ++errors;
        if (!allow_open) return false;
        live = who;
        ++opens;
        return true;
    }
    void close(Owner who) override {
        if (who != live || retiring.session) ++errors;
        retiring = who; // Completion is separate from revoking the foreground.
        live = {};
    }
    void complete(Owner who) {
        if (retiring == who) {
            retiring = {};
            ++closes;
        }
    }
    void detach(Owner who) override {
        if (who != attached || live.session) ++errors;
        attached = {};
    }
    void record_success(Owner who) override {
        if (live != who || attached != who || who != a2) ++errors;
        ++writes;
    }
    bool clean() const {
        return !errors && !attached.session && !live.session && !retiring.session && opens == closes;
    }
};

struct Clock {
    int now = -1;
    unsigned sequence = 0;
    bool advance(int ms) {
        if (ms < now) return false;
        now = ms;
        ++sequence;
        return true;
    }
};

// A check must survive optimized builds with NDEBUG.
#define CHECK(expr) do { if (!(expr)) { fprintf(stderr, "B01 failed at %d: %s\n", __LINE__, #expr); return false; } } while (0)

bool replay(bool accepted_first, bool change_target, bool inject_stale_write) {
    Clock clock;
    Probe probe;
    Coordinator session(probe, probe);
    int successes = 0;
    const int expected = accepted_first ? 2 : 1;
    for (auto [ms, kind, original] : b01) {
        if (!accepted_first && (ms == 50 || ms == 150)) continue;
        CHECK(clock.advance(ms));
        const Id target = original == a2 && change_target ? 2 : 1;
        const bool to_host = kind == Kind::join || kind == Kind::cancel;
        wire::Frame input{kind};
        input[F::source] = to_host ? 10 : target;
        input[F::target] = to_host ? target : 10;
        input[F::a] = original.attempt;
        if (kind == Kind::join || kind == Kind::admit) input[F::control] = 1;
        if (to_host) input[F::q] = 1;
        else {
            input[F::s] = original.session;
            input[F::g] = original.generation;
            input[F::p] = original.permission;
            input[F::d] = original.display;
            input[F::layout] = input[F::stream] = 1;
        }
        wire::Packet packet;
        wire::Frame message;
        CHECK(wire::encode(input, packet) == wire::Error::ok);
        CHECK(wire::decode(packet.bytes, packet.size, message) == wire::Error::ok);
        const Owner source{message[F::a], message[F::s], message[F::g], message[F::p], message[F::d]};
        const View before = session.view();
        const auto previous = session.active();
        bool applied = false;
        switch (message.kind) {
        case Kind::join:
            applied = session.begin(source.attempt, message[F::target]);
            break;
        case Kind::admit: applied = session.admit(source); break;
        case Kind::inputReady: applied = session.input_ready(source); break;
        case Kind::firstFrame: applied = session.presented(source); break;
        case Kind::cancel: applied = session.stop(source.attempt); break;
        case Kind::closed:
            probe.complete(source);
            applied = session.closed(source);
            break;
        default: return false;
        }
        // Fault in the test adapter only, never a production bypass.
        if (inject_stale_write && ms == 600) probe.record_success(source);
        const auto view = session.view();
        const auto active = session.active();
        if (!before.can_control() && view.can_control()) ++successes;
        printf("B01 first=%d H%d seq=%u t=%d A%u S%u G%u P%u D%u applied=%d %s opens=%d writes=%d closes=%d\n",
               accepted_first, change_target ? 2 : 1, clock.sequence, clock.now,
               unsigned(source.attempt), unsigned(active.session), unsigned(active.generation),
               unsigned(active.permission), unsigned(active.display), applied,
               describe(view), probe.opens, probe.writes, probe.closes);
        CHECK(applied == (ms <= 500 && ms != 150));
        CHECK(view.can_control() == (ms >= 500));
        CHECK(probe.writes == (ms >= 500 ? 1 : 0));
        CHECK(!probe.errors);
        if (ms == 50) CHECK(probe.live == a1 && !probe.writes);
        if (ms == 100 || ms == 150) CHECK(view.stage == Stage::idle && !probe.live.session);
        if (ms >= 200) CHECK(view.target == (change_target ? 2u : 1u) && view.may_reuse_trust == !change_target);
        if (ms >= 300) CHECK(active == a2 && probe.live == a2 && probe.attached == a2);
        if (ms > 500) CHECK(active == previous && view == before);
    }
    CHECK(successes == 1 && probe.opens == expected && probe.closes == expected - 1);
    CHECK(session.stop(2));
    probe.complete(a2);
    CHECK(probe.clean() && session.view().stage == Stage::idle && !session.active().attempt);
    printf("B01 accepted=%d operational=%d history=%d outstanding=0\n", expected, successes, probe.writes);
    return true;
}

bool guards() {
    Clock clock;
    CHECK(clock.advance(100) && !clock.advance(99));
    for (int failure = 0; failure < 3; ++failure) {
        Probe p;
        p.notice = failure != 0;
        p.local_stop = failure != 1;
        p.allow_open = failure != 2;
        Coordinator s(p, p);
        CHECK(s.begin(1, 1) && !s.admit(a1) && !s.presented(a1));
        CHECK(!p.opens && !p.writes && p.clean() && s.view().stage == Stage::idle);
    }
    Probe p;
    Coordinator s(p, p);
    // Same-tick cancel precedes success. Reusing a retired attempt is invalid.
    CHECK(s.begin(1, 1) && s.stop(1) && !s.admit(a1) && !s.begin(1, 1));
    CHECK(s.begin(2, 1) && !s.begin(3, 1) && s.admit(a2) && !s.admit(a2));
    for (int field = 0; field < 5; ++field) {
        Owner old = a2;
        Id* fields[] = {&old.attempt, &old.session, &old.generation, &old.permission, &old.display};
        ++*fields[field];
        CHECK(!s.presented(old) && !s.input_ready(old) && !s.closed(old));
    }
    CHECK(s.presented(a2) && !s.presented(a2) && !s.view().can_control());
    CHECK(s.input_ready(a2) && !s.input_ready(a2) && s.view().can_control());
    CHECK(s.closed(a2) && !s.closed(a2));
    p.complete(a2);
    CHECK(p.clean() && p.writes == 1);
    return true;
}
} // namespace

int main(int argc, char** argv) {
    const bool inject = argc == 2 && strcmp(argv[1], "--inject-stale-write") == 0;
    if (argc != 1 && !inject) return 2;
    for (int branch = 0; branch < 2; ++branch)
        for (int other = 0; other < 2; ++other)
            if (!replay(branch, other, inject)) return 1;
    return guards() ? 0 : 1;
}
