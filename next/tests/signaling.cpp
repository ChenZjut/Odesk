#include "signaling/client.hpp"
#include <stdio.h>
#include <string.h>

using namespace odesk;
using namespace odesk::signaling;
using devices::Direction;
using devices::Origin;
using devices::Realm;
using wire::F;
using wire::Kind;
using wire::Phase;
using wire::Role;
namespace {
#define CHECK(x) do { if (!(x)) { fprintf(stderr, "04B assertion at line %d\n", __LINE__); return false; } } while (0)
Fingerprint service{}, host{}, guest{}, second{}, other{};
unsigned channel = 0;
Fingerprint fresh_channel() {
    Fingerprint result{};
    result.bytes[0] = uint8_t(++channel);
    result.bytes[1] = uint8_t(channel >> 8);
    return result;
}
bool bytes(uint8_t* out, size_t n) {
    for (size_t i = 0; i < n; ++i) {
        unsigned b = 0;
        if (scanf("%2x", &b) != 1) return false;
        out[i] = uint8_t(b);
    }
    return true;
}
bool prove(Login& login, Claim claim, Number now, Proofs& p) {
    if (!claim.channel) claim.channel = fresh_channel();
    const auto role = claim.visitor.device.actor == Origin::web ? Role::web : Role::desktop;
    auto visitor = claim.visitor.instance;
    Challenge c{};
    CHECK(login.begin(claim, wire::hello(Role::host, 41, visitor),
                      wire::hello(role, visitor, 41), now, c));
    CHECK(c.length == 228);
    for (size_t i = 0; i < c.length; ++i) printf("%02x", unsigned(c.bytes[i]));
    puts("");
    fflush(stdout);
    CHECK(bytes(p.service.key, 65) && bytes(p.service.signature, 64));
    CHECK(bytes(p.host.key, 65) && bytes(p.host.signature, 64));
    CHECK(bytes(p.client.key, 65) && bytes(p.client.signature, 64));
    return true;
}
bool auth(Login& login, Claim c, Number now) {
    Proofs proofs{};
    return prove(login, c, now, proofs) && login.finish(proofs, now);
}
Frame hop(const Frame& m) {
    wire::Packet packet;
    Frame result{};
    if (wire::encode(m, packet) != wire::Error::ok ||
        wire::decode(packet.bytes, packet.size, result) != wire::Error::ok) return {};
    return result;
}
bool phase(const Frame& m, Phase p) {
    return m.kind == Kind::receipt && m[F::phase] == unsigned(p);
}
struct Probe final : Local, Transport, Observer {
    Surface screen{72, 6, true, false, true, true, true, true};
    bool notice = true, card_ok = true, opening = true;
    unsigned prompts = 0, cards = 0, markers = 0, opens = 0, streams = 0, writes = 0;
    unsigned published = 0, keys = 0, releases = 0, admissions = 0, resumes = 0, errors = 0;
    Surface surface() const override { return screen; }
    bool prompt(const Card& c) override {
        if (!c.handle || !c.until || !c.visitor.instance || c.desktop != screen.desktop) ++errors;
        if (!card_ok) return false;
        ++cards; ++prompts;
        return true;
    }
    void dismiss(Number) override { --cards; }
    bool attach(Owner, Access) override { if (!notice) return false; ++markers; return true; }
    bool attached(Owner) const override { return notice && markers; }
    void detach(Owner) override { if (streams >= markers) ++errors; --markers; }
    bool open(Owner o) override {
        if (!attached(o) || streams >= markers) ++errors;
        if (!opening) return false;
        ++opens; ++streams;
        return true;
    }
    void release_inputs(Owner) override { ++releases; }
    void close(Owner) override { --streams; }
    bool publish(Owner o) override {
        if (!attached(o) || !streams) ++errors;
        ++published;
        return true;
    }
    bool key(Owner o, uint16_t, bool) override {
        if (!attached(o) || !streams) ++errors;
        ++keys;
        return true;
    }
    void record_success(Owner) override { ++writes; }
    void observe(Step step, Owner, Cause, Id) override {
        if (step == Step::admitted) ++admissions;
        if (step == Step::resumed) ++resumes;
    }
    bool clean() const { return !errors && !cards && !markers && !streams && releases == opens; }
};
struct Setup {
    devices::Directory directory{{23, Origin::windows, host}, 92};
    Probe ui;
    Broker broker{directory, 41, ui, ui, &ui};
    devices::Device peer{{Realm::hosted, service}, guest, Origin::windows, Direction::incoming};
    Entry entry{peer, Visit::ordinary, Access::control, 120000, 200000, 8, false};
    Number credential = 0, handle = 0;
    Claim claim{};
    devices::Directory outgoing;
    Client client{outgoing};
    explicit Setup(Origin actor = Origin::windows) : outgoing({1, actor, guest}, 94) {
        peer.actor = actor;
    }
    Frame join{};
    bool start(Number a = 1, Number now = 0, Access level = Access::control) {
        entry.device = peer;
        if (!credential) credential = broker.issue(entry, now);
        CHECK(credential);
        claim = {{peer,22}, host, 41, entry.visit, level, credential, a};
        claim.channel = fresh_channel();
        Login login;
        CHECK(auth(login, claim, now));
        handle = broker.login(login, now);
        CHECK(handle && !broker.login(login, now));
        devices::Target target{};
        CHECK(devices::parse(peer.service, peer.service.realm == Realm::lan ? "192.0.2.1" : "012345678", target));
        CHECK(auth(login, claim, now));
        join = hop(client.begin(login, target, devices::Network::both, devices::Review::confirmed, now, 1111));
        CHECK(join.kind == Kind::join);
        return true;
    }
    Frame send(const Frame& f, Number now) { return hop(broker.receive(handle, hop(f), now)); }
    bool ask(Number now = 0) {
        const auto response = send(join, now);
        CHECK(phase(response, Phase::received) && client.receive(response));
        CHECK(client.status().state == State::waiting && broker.status(handle, now).state == State::waiting);
        CHECK(!broker.status(handle, now).owner.session);
        return true;
    }
    Owner owner(Number now) { return broker.status(handle, now).owner; }
    bool accept(Number now = 1, Access choice = Access::control) {
        CHECK(broker.decide(handle, 72, choice, now));
        CHECK(phase(send(join, now), Phase::completed));
        CHECK(client.receive(hop(broker.admission(handle, now))));
        return true;
    }
    Frame key(Owner o, Number q = 1) {
        Frame m{Kind::key, 1};
        m[F::source] = 22; m[F::target] = 41; m[F::s] = o.session; m[F::g] = o.generation;
        m[F::p] = o.permission; m[F::q] = q; m[F::key] = 45; m[F::down] = 1;
        return m;
    }
    bool ready(Number now) {
        auto o = owner(now);
        CHECK(broker.publish(handle, o, now) && broker.presented(handle, o, now));
        CHECK(broker.input_ready(handle, o, now));
        CHECK(broker.status(handle, now).state == State::ready);
        return true;
    }
    bool trust() {
        devices::Target t{};
        devices::Binding b{};
        CHECK(devices::parse(peer.service, "123456789", t));
        CHECK(directory.bind(t, {peer,22}, devices::Network::both, Visit::ordinary,
            devices::Review::confirmed, 1234, b) == devices::Status::ok);
        CHECK(directory.trust(b, peer.peer) && directory.exception(b, Access::control, true));
        CHECK(directory.release(b));
        return true;
    }
    Claim resume_claim(Owner o) {
        Claim next = claim;
        next.channel = {};
        next.session = o.session; next.generation = uint32_t(o.generation);
        next.permission = uint32_t(o.permission);
        return next;
    }
    bool recover(Owner o, Number now) {
        Login proof;
        CHECK(auth(proof, resume_claim(o), now));
        return broker.resume(handle, proof, now);
    }
    bool replace(Owner o, Number now) {
        auto c = resume_claim(o);
        c.channel = fresh_channel();
        c.access = client.status().access;
        Login server, viewer;
        CHECK(auth(server,c,now) && auth(viewer,c,now));
        CHECK(broker.resume(handle,server,now));
        Frame admit = hop(broker.admission(handle,now));
        CHECK(!client.receive(admit)); // no fresh proof at the controller yet
        CHECK(client.resume(viewer,now) && !client.resume(viewer,now));
        CHECK(client.status().state == State::recovering);
        Frame wrong = admit;
        ++wrong[F::d];
        CHECK(!client.receive(wrong));
        wrong = admit;
        ++wrong[F::s];
        CHECK(!client.receive(wrong));
        CHECK(client.receive(admit) && !client.receive(admit));
        CHECK(client.status().state == State::connecting && owner(now) == client.status().owner);
        CHECK(!client.presented(o));
        claim.channel = c.channel;
        return true;
    }
    bool interactive(Number now) {
        const auto o = owner(now);
        auto m = broker.admission(handle,now);
        m.kind = Kind::inputReady;
        m[F::control] = 0;
        CHECK(broker.input_ready(handle,o,now) && client.receive(hop(m)));
        CHECK(client.status().state == State::connecting);
        CHECK(broker.publish(handle,o,now) && broker.presented(handle,o,now));
        CHECK(client.presented(o) && client.status().state == State::ready);
        CHECK(broker.status(handle,now).state == State::ready);
        return true;
    }
};

bool identity() {
    Setup x;
    Number id = x.broker.issue(x.entry, 0);
    Claim c{{x.peer,22}, host, 41, Visit::ordinary, Access::control, id, 1};
    Login proof;
    Proofs signed_once{}, p{};
    CHECK(prove(proof, c, 0, signed_once));
    p = signed_once;
    p.client.signature[1] ^= 16;
    CHECK(!proof.finish(p, 1) && !proof.finish(signed_once, 1));
    CHECK(prove(proof, c, 2, p) && !proof.finish(signed_once, 2));
    CHECK(prove(proof, c, 3, p));
    p.host = p.client;
    CHECK(!proof.finish(p, 4) && !x.broker.login(proof, 4));
    CHECK(prove(proof, c, 4, p));
    p.service.key[10] ^= 1;
    CHECK(!proof.finish(p, 4));
    CHECK(prove(proof, c, 5, p) && !proof.finish(p, 20005));
    c.visitor.device.service.pin = other;
    CHECK(auth(proof, c, 6) && !x.broker.login(proof, 6));
    c.visitor.device = x.peer; c.credential = id + 10;
    CHECK(auth(proof, c, 7) && !x.broker.login(proof, 7));
    c.credential = id; c.host = second;
    CHECK(auth(proof, c, 8) && !x.broker.login(proof, 8));
    CHECK(!x.ui.prompts && x.ui.clean());
    return true;
}

bool b01(bool early, bool different) {
    Setup x;
    auto& b = x.broker;
    CHECK(x.start() && x.ask());
    auto old = x.handle;
    auto old_join = x.join;
    CHECK(phase(x.send(x.join, 1), Phase::received) && x.ui.prompts == 1);
    Frame wrong = x.join;
    wrong[F::control] = 0;
    CHECK(phase(x.send(wrong, 2), Phase::rejected));
    CHECK(!b.publish(old, x.owner(3), 3) && !b.input_ready(old, x.owner(3), 3));
    CHECK(!x.ui.published && !x.ui.opens && !x.ui.keys && !x.ui.admissions);
    CHECK(phase(x.send(x.key({1,1,1,1,6}), 4), Phase::rejected));
    CHECK(!b.decide(old, 99, Access::control, 10));
    if (early) CHECK(x.accept(50));
    const auto old_owner = x.owner(50);
    auto cancel = x.client.cancel();
    CHECK(phase(x.send(cancel, 100), Phase::completed));
    CHECK(!b.decide(old, 72, Access::control, 100));
    CHECK(!b.active() && x.ui.clean());
    if (different) { x.peer.service.pin = other; x.credential = 0; }
    CHECK(x.start(2, 200) && x.ask(200) && x.accept(300));
    auto s = x.owner(300);
    CHECK(!b.presented(x.handle, s, 301));
    auto ready = b.admission(x.handle, 400);
    ready.kind = Kind::inputReady;
    ready[F::control] = 0;
    CHECK(b.input_ready(x.handle, s, 400) && x.client.receive(hop(ready)));
    CHECK(!x.ui.writes && x.client.status().state == State::connecting && !x.client.commit_history(1112));
    CHECK(phase(x.send(x.key(s), 401), Phase::rejected) && !x.ui.keys);
    CHECK(b.publish(x.handle, s, 499) && b.presented(x.handle, s, 500) && x.client.presented(s));
    CHECK(x.client.status().state == State::ready && b.status(x.handle, 500).state == State::ready);
    CHECK(x.client.commit_history(1113) && !x.client.commit_history(1114));
    CHECK(phase(x.send(x.key(s), 501), Phase::rejected));
    CHECK(phase(x.send(x.key(s, 2), 501), Phase::completed));
    CHECK(phase(x.send(x.key(s, 2), 502), Phase::completed) && x.ui.keys == 1);
    CHECK(!b.decide(old, 72, Access::control, 600) && !b.presented(old, old_owner, 700));
    CHECK(!x.client.receive(hop(wire::receipt(old_join, Phase::rejected, wire::Reason::denied))));
    CHECK(!b.cancel(old) && phase(x.send(cancel, 800), Phase::rejected));
    CHECK(x.ui.writes == 1 && x.ui.admissions == (early ? 2u : 1u) && b.active() == 1);
    CHECK(phase(x.send(x.client.cancel(), 801), Phase::completed) && x.ui.clean());
    return true;
}
bool restrictions() {
    for (unsigned variant = 0; variant < 3; ++variant) {
        Setup x(variant == 2 ? Origin::web : Origin::windows);
        if (variant == 1) x.peer.service.realm = Realm::lan;
        CHECK(x.start() && x.ask() && x.accept(10, Access::view));
        const auto o = x.owner(10);
        CHECK(x.broker.publish(x.handle, o, 11) && x.broker.presented(x.handle, o, 11));
        CHECK(x.client.presented(o) && x.client.status().state == State::viewing);
        CHECK(x.client.commit_history(1112) == (variant != 2));
        CHECK(!x.broker.input_ready(x.handle, o, 11));
        CHECK(phase(x.send(x.key(o), 11), Phase::rejected) && !x.ui.keys);
        CHECK(!x.broker.receive(x.handle, Frame{Kind::clipWrite}, 12)[F::source]);
        x.ui.notice = false;
        CHECK(!x.broker.publish(x.handle, o, 12) && x.ui.clean());
    }
    for (int i = 0; i < 10; ++i) {
        Setup x;
        CHECK(x.start() && x.ask());
        if (i == 0) x.ui.screen.desktop++;
        if (i == 1) x.ui.screen.before_login = true;
        if (i == 2) x.ui.screen.local_ui = false;
        if (i == 3) x.ui.notice = false;
        if (i == 4) x.ui.opening = false;
        if (i == 5) CHECK(x.directory.policy({x.peer.service, false, true}));
        if (i == 6) CHECK(x.broker.revoke(x.peer));
        if (i == 8) x.ui.screen.protected_prompt = false;
        if (i == 9) ++x.ui.screen.display;
        CHECK(!x.broker.decide(x.handle, 72, i == 7 ? Access::none : Access::control, 5));
        CHECK(x.ui.clean() && !x.ui.keys && !x.ui.published && !x.broker.active());
    }
    Setup x;
    CHECK(x.trust() && x.start());
    x.ui.screen.before_login = true;
    x.ui.screen.local_ui = false;
    CHECK(phase(x.send(x.join, 0), Phase::completed) && !x.ui.cards && x.ui.markers == 1);
    CHECK(x.ready(1) && x.directory.policy({x.peer.service, false, true}));
    CHECK(x.broker.active() == 1 && phase(x.send(x.client.cancel(), 2), Phase::completed));
    CHECK(x.start(2, 3) && phase(x.send(x.join, 3), Phase::rejected));
    CHECK(!x.ui.prompts && x.ui.clean());
    return true;
}

bool timeouts() {
    for (Number t = 59999; t <= 60001; ++t) {
        Setup x;
        CHECK(x.start() && x.ask());
        CHECK(phase(x.send(x.join, 30000), Phase::received));
        CHECK(x.broker.decide(x.handle, 72, Access::control, t) == (t < 60000));
        if (t >= 60000) CHECK(x.broker.status(x.handle, t).cause == Cause::timeout);
        x.broker.stop_all();
        CHECK(x.ui.clean());
    }
    Setup x;
    CHECK(x.start());
    CHECK(x.broker.status(x.handle, 5000).hint == Hint::waiting);
    CHECK(x.broker.poll(x.handle, 10000, true) == Action::query);
    CHECK(x.broker.poll(x.handle, 10001, true) == Action::none);
    CHECK(phase(x.send(x.join, 20000), Phase::rejected) && !x.ui.prompts);
    Setup y;
    CHECK(y.start() && y.ask() && y.accept());
    CHECK(y.broker.poll(y.handle, 5001, true) == Action::request_frame);
    CHECK(!y.broker.publish(y.handle, y.owner(20001), 20001) && y.ui.clean());
    Setup z;
    z.entry.join_until = 350;
    CHECK(z.start() && z.ask());
    CHECK(!z.broker.decide(z.handle, 72, Access::control, 350) && z.ui.clean());
    return true;
}

bool recovery() {
    Setup x, ip;
    ip.peer.service.realm = Realm::lan;
    CHECK(ip.start() && ip.ask());
    CHECK(!ip.broker.disconnected(ip.handle,ip.owner(0),true,0));
    CHECK(ip.accept() && ip.interactive(5));
    auto& b = x.broker;
    CHECK(x.start() && x.ask() && x.accept() && x.interactive(5));
    auto h = x.handle;
    auto o = x.owner(5);
    CHECK(b.disconnected(h, o, true, 1000));
    CHECK(!ip.broker.disconnected(ip.handle,ip.owner(1000),true,1000));
    CHECK(!b.disconnected(h,o,true,1001));
    CHECK(b.publish(h, o, 1001) && phase(x.send(x.key(o), 1002), Phase::completed));
    CHECK(b.poll(h, 1999, true) == Action::none && b.poll(h, 2000, true) == Action::relogin);
    CHECK(b.poll(h,2001,true) == Action::none && b.poll(h,3400,true) == Action::none);
    CHECK(x.recover(o, 3500) && x.owner(3500) == o && x.ui.opens == 1);
    CHECK(x.ui.releases == 0 && x.ui.admissions == 1 && x.ui.prompts == 1);
    CHECK(!ip.broker.migrate(ip.handle,ip.owner(5000),5000));
    CHECK(b.migrate(h,o,5000) && !b.migrate(h,o,5000));
    CHECK(b.poll(h,5000,true) == Action::reconnect && b.poll(h,5000,true) == Action::none);
    CHECK(b.publish(h,o,5000) && !x.ui.releases); // still live while proving standby
    CHECK(x.client.lost(o,5000) && x.replace(o,5000));
    CHECK(b.status(h,5000).deadline == 25000 && x.ui.releases == 1);
    CHECK(x.interactive(5001));
    CHECK(!b.publish(h,o,5500) && !b.disconnected(h,o,false,5500));
    CHECK(phase(x.send(x.key(o,2),5500),Phase::rejected));
    o = x.owner(5500);
    CHECK(phase(x.send(x.key(o,2),5500),Phase::completed));
    CHECK(b.disconnected(h, o, false, 10000) && x.client.lost(o,10000));
    CHECK(b.status(h,10000).deadline == 55000 && x.ui.releases == 2);
    CHECK(!b.publish(h, o, 10000) && !x.ui.streams && x.ui.markers == 1);
    CHECK(b.poll(h, 20000, false) == Action::none && b.poll(h, 28000, true) == Action::reconnect);
    CHECK(b.poll(h, 28000, true) == Action::none);
    CHECK(ip.broker.poll(ip.handle,28000,true) == Action::none && ip.ui.releases == 0);
    CHECK(phase(ip.send(ip.key(ip.owner(28000)),28000),Phase::completed));
    Login swapped;
    auto claim = x.resume_claim(o);
    claim.visitor.instance++;
    CHECK(auth(swapped, claim, 28001) && !b.resume(h, swapped, 28001));
    CHECK(auth(swapped,claim,28001) && !x.client.resume(swapped,28001));
    claim = x.resume_claim(o);
    claim.channel = x.claim.channel;
    CHECK(auth(swapped,claim,28001) && !b.resume(h,swapped,28001));
    CHECK(auth(swapped,claim,28001) && !x.client.resume(swapped,28001));
    CHECK(x.replace(o,28002));
    auto next = x.owner(28002);
    CHECK(next.session == o.session && next.generation == o.generation+1 &&
          next.display == o.display && next.permission == o.permission);
    CHECK(!b.publish(h, o, 28003) && !b.presented(h, o, 28003) && !b.input_ready(h, o, 28003));
    CHECK(!b.disconnected(h, o, false, 28003));
    CHECK(x.interactive(28100) && x.ui.writes == 1 && x.ui.prompts == 1 && x.ui.admissions == 1);
    CHECK(phase(x.send(x.key(o,2),28101),Phase::rejected));    // retired channel
    CHECK(phase(x.send(x.key(next,2),28101),Phase::rejected)); // old Q on new channel
    CHECK(phase(x.send(x.key(next,4),28102),Phase::completed)); // Q=3 was lost
    CHECK(phase(x.send(x.key(next,4),28103),Phase::completed) && x.ui.keys == 3);
    CHECK(phase(x.send(x.key(next,6),28104),Phase::rejected)); // ordered again
    CHECK(phase(x.send(x.key(next,5),28105),Phase::completed) && x.ui.keys == 4);
    CHECK(b.disconnected(h, next, false, 30000) && b.poll(h, 30001, true) == Action::reconnect);
    CHECK(x.client.lost(next,30000));
    Login late;
    CHECK(auth(late, x.resume_claim(next), 30001));
    CHECK(b.revoke(x.peer) && !b.resume(h, late, 30002));
    Frame revoke = hop(b.termination(h));
    CHECK(revoke.kind == Kind::revoke);
    CHECK(phase(hop(x.client.revoke(revoke)), Phase::completed));
    CHECK(x.client.status().state == State::ended && x.client.status().cause == Cause::revoked);
    CHECK(auth(late,x.resume_claim(next),30003) && !x.client.resume(late,30003));
    Frame again = hop(b.termination(h));
    CHECK(again.kind == Kind::revoke && !x.client.lost(next));
    b.receive(h, hop(x.client.revoke(again)), 30002);
    CHECK(!b.termination(h)[F::source]);
    CHECK(b.status(h, 30002).cause == Cause::revoked && b.poll(h, 30003, true) == Action::none);
    CHECK(!b.publish(h, next, 30003) && phase(x.send(x.key(next, 2), 30004), Phase::rejected));
    CHECK(!b.issue(x.entry, 30005) && x.ui.clean() && !b.active());
    Login rejoin;
    claim = x.claim; claim.attempt++;
    CHECK(auth(rejoin, claim, 30006) && !b.login(rejoin, 30006));
    ip.broker.stop_all();
    CHECK(ip.ui.clean());
    return true;
}

bool leases() {
    Setup x;
    x.entry.central = true;
    CHECK(x.start() && x.ask() && x.accept() && x.ready(2));
    auto o = x.owner(2);
    CHECK(x.broker.poll(x.handle, 10001, true) == Action::renew && x.recover(o, 10002));
    CHECK(x.broker.disconnected(x.handle, o, true, 10003));
    CHECK(x.broker.publish(x.handle, o, 40001) && !x.broker.publish(x.handle, o, 40002));
    CHECK(x.broker.status(x.handle, 40002).cause == Cause::expired && x.ui.clean());
    Setup y;
    CHECK(y.start() && y.ask() && y.accept() && y.ready(2));
    CHECK(y.broker.disconnected(y.handle, y.owner(2), false, 5));
    CHECK(y.broker.poll(y.handle, 45004, true) == Action::reconnect);
    CHECK(!y.recover(y.owner(45004), 45005) && y.ui.clean());
    Setup z;
    z.entry.visit = Visit::invitation;
    z.entry.uses = 1;
    CHECK(z.trust() && z.start() && z.ask() && z.accept() && z.ready(2));
    CHECK(z.broker.disconnected(z.handle, z.owner(2), false, 3));
    CHECK(z.broker.poll(z.handle, 4, true) == Action::none && z.ui.clean());
    return true;
}

bool recovery_windows() {
    // Repeated outages share the deadline until ten full seconds of stability.
    for (unsigned i = 0; i < 3; ++i) {
        Setup x;
        CHECK(x.start() && x.ask() && x.accept() && x.interactive(5));
        auto& b = x.broker;
        auto h = x.handle;
        auto o = x.owner(5);
        CHECK(b.disconnected(h,o,false,15000,10000)); // 5 s of silence preceded link failure
        CHECK(x.client.lost(o,15000,10000));
        CHECK(b.status(h,15000).deadline == 55000 && x.client.status().deadline == 55000);
        CHECK(!b.disconnected(h,o,false,16000));
        CHECK(b.poll(h,27000,false) == Action::none);
        CHECK(b.poll(h,28000,true) == Action::reconnect && x.replace(o,28010));
        CHECK(x.interactive(28100));
        o = x.owner(28100);
        const Number again = i == 2 ? 39000 : 38099+i;
        b.tick(again);
        CHECK(b.disconnected(h,o,false,again,i == 2 ? 38099 : again));
        CHECK(b.status(h,again).deadline == (i == 1 ? again+45000 : 55000));
        b.stop_all();
        CHECK(x.ui.clean());
    }
    // A ready session that recovered just before its limit may keep operating.
    Setup y;
    CHECK(y.start() && y.ask() && y.accept() && y.interactive(3));
    auto& b = y.broker;
    auto h = y.handle;
    auto o = y.owner(3);
    CHECK(b.disconnected(h,o,false,100) && y.client.lost(o,100));
    CHECK(b.poll(h,45000,true) == Action::reconnect && y.replace(o,45001));
    CHECK(y.interactive(45099));
    o = y.owner(45100);
    CHECK(b.publish(h,o,45100) && b.publish(h,o,55098));
    CHECK(b.disconnected(h,o,false,55098));
    CHECK(b.status(h,55098).cause == Cause::timeout && y.ui.clean());
    return true;
}

bool interrupted_proof() {
    for (unsigned i = 0; i < 6; ++i) {
        Setup x;
        if (i == 0) { x.entry.central = true; x.entry.session_until = 22000; }
        CHECK(x.start() && x.ask() && x.accept() && x.interactive(2));
        auto& b = x.broker;
        auto h = x.handle;
        auto o = x.owner(2);
        CHECK(b.disconnected(h,o,false,10000) && x.client.lost(o,10000));
        if (!i) CHECK(b.status(h,10000).deadline == 22000);
        CHECK(b.poll(h,21000,true) == Action::reconnect);
        Login proof;
        CHECK(auth(proof,x.resume_claim(o),21000));
        if (i == 1) CHECK(b.cancel(h));
        if (i == 2) ++x.ui.screen.display;
        if (i == 3) x.ui.notice = false;
        if (i == 4) b.stop_all();
        if (i == 5) {
            CHECK(b.poll(h,21001,false) == Action::none);
            CHECK(!b.resume(h,proof,21002)); // result from pre-offline attempt
            CHECK(b.poll(h,28000,false) == Action::none);
            CHECK(b.poll(h,28000,true) == Action::reconnect);
            CHECK(x.replace(o,28001) && x.interactive(28002));
            b.stop_all();
        } else {
            CHECK(!b.resume(h,proof,22000));
            CHECK(b.status(h,22000).state == State::ended);
            if (!i) CHECK(b.status(h,22000).cause == Cause::expired);
            if (i == 2) {
                CHECK(b.status(h,22000).cause == Cause::stale);
                --x.ui.screen.display;
            }
            CHECK(b.poll(h,28000,true) == Action::none && !x.recover(o,28001));
            CHECK(x.ui.opens == 1);
        }
        CHECK(x.ui.clean());
    }
    Setup x;
    CHECK(x.start() && x.ask() && x.accept() && x.interactive(2));
    auto& b = x.broker;
    auto h = x.handle;
    auto o = x.owner(2);
    CHECK(b.migrate(h,o,10) && b.poll(h,10,true) == Action::reconnect);
    Login late;
    CHECK(auth(late,x.resume_claim(o),10));
    CHECK(b.retry_failed(h,o,10,20) && !b.resume(h,late,21));
    CHECK(b.migrate(h,o,30) && b.poll(h,30,true) == Action::reconnect);
    CHECK(auth(late,x.resume_claim(o),31) && !b.resume(h,late,8030));
    CHECK(b.publish(h,o,8031) && x.ui.releases == 0 && x.ui.opens == 1);
    CHECK(b.disconnected(h,o,false,9000) && x.client.lost(o,9000));
    CHECK(b.poll(h,9000,true) == Action::reconnect);
    auto claim = x.resume_claim(o);
    claim.channel = fresh_channel();
    Login host_proof, client_proof;
    CHECK(auth(host_proof,claim,9000) && auth(client_proof,claim,9000));
    CHECK(b.resume(h,host_proof,9001) && x.client.resume(client_proof,9001));
    auto stale_admit = hop(b.admission(h,9001));
    CHECK(b.revoke(x.peer) && phase(x.client.revoke(hop(b.termination(h))),Phase::completed));
    CHECK(!x.client.receive(stale_admit) && x.client.status().cause == Cause::revoked);
    CHECK(x.ui.clean());
    return true;
}

bool view_only_recovery() {
    Setup x;
    // The host narrowed a control request to view only. The original requested
    // level is not usable as a reconnect grant, even on the same device.
    CHECK(x.start() && x.ask() && x.accept(2,Access::view));
    auto& b = x.broker;
    const auto h = x.handle;
    auto o = x.owner(2);
    CHECK(b.publish(h,o,3) && b.presented(h,o,3) && x.client.presented(o));
    CHECK(b.disconnected(h,o,false,10) && x.client.lost(o,10));
    CHECK(b.poll(h,100,true) == Action::reconnect);
    Login elevated;
    CHECK(auth(elevated,x.resume_claim(o),100) && !b.resume(h,elevated,100));
    CHECK(auth(elevated,x.resume_claim(o),100) && !x.client.resume(elevated,100));
    CHECK(x.replace(o,101));
    o = x.owner(101);
    CHECK(!b.input_ready(h,o,102) && b.publish(h,o,102) && b.presented(h,o,102));
    CHECK(x.client.presented(o) && x.client.status().state == State::viewing);
    CHECK(b.status(h,102).state == State::viewing && phase(x.send(x.key(o),103),Phase::rejected));
    b.stop_all();
    CHECK(!x.ui.keys && x.ui.clean());
    return true;
}

bool browser_tickets() {
    for (int i = 0; i < 8; ++i) {
        Setup x(Origin::web);
        x.entry.uses = 1;
        if (i == 1 || i == 2) x.entry.visit = Visit::pairing;
        if (i == 3) x.entry.visit = Visit::invitation;
        if (i == 4) x.entry.visit = Visit::limited_password;
        if (i == 5) x.entry.session_until = 3000;
        CHECK(x.start() && x.ask() && x.accept());
        auto& b = x.broker;
        auto h = x.handle;
        auto o = x.owner(2);
        RecoveryTicket ticket{}, other_ticket{};
        CHECK(!b.issue_ticket(h,o,2,ticket) && x.ready(3));
        if (i != 2) CHECK(b.issue_ticket(h,o,4,ticket) == (i != 3 && i != 4));
        if (i < 2 || i >= 5) CHECK(!b.issue_ticket(h,o,4,other_ticket));
        CHECK(b.disconnected(h,o,false,10) && !x.ui.streams);
        if (i >= 2 && i <= 4) {
            CHECK(b.status(h,11).state == State::ended && x.ui.clean());
            continue;
        }
        Number t = i == 5 ? 2999 : i == 6 ? 45009 : 11;
        CHECK(b.poll(h,t,true) == Action::reconnect);
        auto try_resume = [&](Number when, const RecoveryTicket* pass) {
            Login proof;
            return auth(proof,x.resume_claim(o),when) && b.resume(h,proof,when,pass);
        };
        if (i >= 5) {
            if (i == 7) CHECK(b.cancel(h));
            CHECK(!try_resume(t+1,&ticket) && x.ui.clean());
            continue;
        }
        CHECK(!try_resume(12,nullptr) && !try_resume(13,&other_ticket));
        auto swapped = x.resume_claim(o);
        ++swapped.visitor.instance;
        Login bad;
        CHECK(auth(bad,swapped,14) && !b.resume(h,bad,14,&ticket));
        CHECK(!x.ui.streams && try_resume(15,&ticket));
        auto next = x.owner(16);
        CHECK(next.session == o.session && next.generation == o.generation+1);
        CHECK(!b.publish(h,o,16) && x.ready(17) && x.ui.prompts == 1);
        CHECK(b.issue_ticket(h,next,18,other_ticket) && b.disconnected(h,next,false,19));
        CHECK(b.poll(h,20,true) == Action::reconnect);
        o = next;
        CHECK(!try_resume(21,&ticket) && !x.ui.streams);
        b.revoke(x.peer);
        CHECK(!try_resume(22,&other_ticket) && x.ui.clean());
    }
    return true;
}

bool portable_supervision() {
    Setup resident;
    CHECK(resident.start() && resident.ask() && resident.accept() && resident.ready(3));
    for (unsigned i = 0; i < 6; ++i) {
        Setup x(Origin::portable);
        auto& b = x.broker;
        x.entry.device = x.peer;
        x.entry.uses = 1;
        x.entry.visit = Visit::portable;
        CHECK(!b.issue(x.entry,0));
        x.entry.presence = 72;
        x.entry.session_until = 900001;
        CHECK(!b.issue(x.entry,0));
        x.entry.session_until = 900000;
        CHECK(x.start() && x.ask());
        const auto h = x.handle;
        if (i == 0) {
            b.unplug(72);
            CHECK(!b.decide(h,72,Access::control,2) && !x.ui.opens);
        } else {
            CHECK(x.accept() && x.ready(4));
            CHECK(!b.portable_present(x.credential,71,2000));
            CHECK(b.portable_present(x.credential,72,2000));
            auto o = x.owner(2001);
            if (i == 1) b.unplug(72);
            if (i == 2) CHECK(b.disconnected(h,o,false,3000));
            if (i == 3) CHECK(b.publish(h,o,7999));
            if (i >= 4) {
                const Number end = i == 4 ? 10000 : 900000;
                for (Number at = 4000; at < end; at += 2000)
                    CHECK(b.portable_present(x.credential,72,at));
                CHECK(b.publish(h,o,end-1));
                if (i == 4) b.unplug(72);
                CHECK(!b.portable_present(x.credential,72,end) && !b.publish(h,o,end));
                RecoveryTicket stale{};
                CHECK(!b.issue_ticket(h,o,end,stale) && x.ui.clean());
                continue;
            }
            CHECK(!b.portable_present(x.credential,72,8000) && !b.publish(h,o,8000));
        }
        CHECK(x.ui.clean() && b.status(h,8001).state == State::ended);
    }
    CHECK(resident.broker.publish(resident.handle,resident.owner(11000),11000));
    return true;
}

bool bounded() {
    Setup x;
    for (Number a = 1; a <= 4; ++a) {
        CHECK(x.start(a, a));
        if (a <= 3) {
            CHECK(x.ask(a));
            CHECK(phase(x.send(x.client.cancel(), a), Phase::completed));
        } else {
            CHECK(phase(x.send(x.join, a), Phase::rejected));
            CHECK(x.broker.status(x.handle, a).cause == Cause::busy && x.ui.prompts == 3);
        }
    }
    Setup y;
    auto& b = y.broker;
    CHECK(y.start() && y.ask() && y.accept() && y.ready(2));
    auto h = y.handle;
    auto o = y.owner(2);
    CHECK(b.disconnected(h, o, false, 10));
    Number t = 10;
    for (unsigned i = 0; i < 4; ++i) {
        CHECK(b.poll(h, t, true) == Action::reconnect);
        CHECK(!b.retry_failed(h, o, t-1, t+1) && b.retry_failed(h, o, t, t+2));
        CHECK(b.poll(h, t+10, true) == Action::none);
        t += (1000u << i) + 120;
    }
    CHECK(b.poll(h, t, true) == Action::none && b.status(h, t).cause == Cause::network);
    CHECK(y.ui.clean());
    Setup z;
    CHECK(z.start() && z.ask() && z.accept() && z.ready(2));
    CHECK(z.broker.disconnected(z.handle, z.owner(2), false, 10));
    CHECK(z.broker.poll(z.handle, 10, true) == Action::reconnect);
    CHECK(z.broker.poll(z.handle, 8011, true) == Action::none);
    CHECK(z.broker.poll(z.handle, 9120, true) == Action::reconnect);
    z.broker.stop_all();
    CHECK(z.ui.clean());
    Setup w;
    CHECK(w.start() && w.ask() && w.accept() && w.ready(2));
    auto first = w.owner(3);
    CHECK(w.broker.disconnected(w.handle, first, false, 4));
    CHECK(w.broker.poll(w.handle, 40000, true) == Action::reconnect && w.recover(first, 40001));
    auto replacement = w.owner(40002);
    CHECK(w.broker.disconnected(w.handle, replacement, false, 40003));
    CHECK(w.broker.status(w.handle, 40004).deadline == 45004);
    CHECK(w.broker.poll(w.handle, 45004, true) == Action::none && w.ui.clean());
    return true;
}
bool simultaneous() {
    Setup x;
    CHECK(x.start() && x.ask() && x.accept() && x.ready(2));
    auto peer = x.peer;
    peer.peer = second;
    Entry eligibility = x.entry;
    eligibility.device = peer;
    Number credential = x.broker.issue(eligibility, 3);
    Claim c{{peer,23}, host, 41, Visit::ordinary, Access::control, credential, 1};
    Login login;
    CHECK(credential && auth(login, c, 3));
    auto h = x.broker.login(login, 3);
    devices::Directory second_user({2, Origin::windows, second}, 99);
    Client client(second_user);
    devices::Target target{};
    CHECK(devices::parse(peer.service, "001234567", target) && auth(login, c, 3));
    auto join = client.begin(login, target, devices::Network::both, devices::Review::confirmed, 3, 1111);
    CHECK(phase(x.broker.receive(h, join, 3), Phase::received));
    CHECK(x.ui.cards == 1 && x.ui.streams == 1);
    CHECK(!x.broker.receive(x.handle, join, 3)[F::source]);
    CHECK(!x.broker.receive(h, x.broker.admission(x.handle, 3), 3)[F::source]);
    CHECK(x.broker.revoke(peer) && x.ui.cards == 0 && x.broker.active() == 1);
    CHECK(x.broker.publish(x.handle, x.owner(4), 4));
    x.broker.stop_all();
    CHECK(x.ui.clean() && !x.broker.active());
    return true;
}

bool reordered() {
    Setup x;
    CHECK(x.start() && x.ask());
    CHECK(x.broker.decide(x.handle, 72, Access::control, 1));
    auto delayed = hop(x.broker.admission(x.handle, 1));
    CHECK(x.broker.revoke(x.peer));
    auto revoked = hop(x.broker.termination(x.handle));
    CHECK(!x.client.revoke(revoked, 7)[F::source] && x.client.status().state == State::waiting);
    CHECK(phase(x.client.revoke(revoked, 1), Phase::completed));
    CHECK(!x.client.receive(delayed) && !x.client.commit_history(1112));
    CHECK(x.ui.clean() && !x.ui.published && !x.ui.keys);
    Setup y;
    CHECK(y.start() && y.ask());
    CHECK(!y.broker.decide(y.handle, 72, Access::none, 1));
    CHECK(y.client.receive(hop(y.broker.termination(y.handle))));
    CHECK(y.client.status().state == State::ended && y.ui.clean());
    return true;
}
} // namespace
int main() {
    if (!bytes(service.bytes,32) || !bytes(host.bytes,32) || !bytes(guest.bytes,32) ||
        !bytes(second.bytes,32) || !bytes(other.bytes,32)) return 2;
    if (!identity() || !b01(false,false) || !b01(true,false) || !b01(false,true) ||
        !b01(true,true) || !restrictions() || !timeouts() || !recovery() || !leases() ||
        !simultaneous() || !bounded() || !reordered() || !recovery_windows() || !interrupted_proof() ||
        !view_only_recovery() || !browser_tickets() || !portable_supervision()) return 1;
    puts("04B ok");
    return 0;
}
