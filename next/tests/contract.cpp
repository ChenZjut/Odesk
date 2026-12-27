#include "wire/delivery.hpp"
#include <stdio.h>
#include <string.h>

using namespace odesk::wire;
namespace {
constexpr uint64_t client = 9007199254740993ULL, host = UINT64_MAX;
constexpr Grant grant{100, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, supported[MINOR]};
constexpr Link rx{host, client, Role::web, MINOR, supported[MINOR]};
constexpr Link tx{client, host, Role::host, MINOR, supported[MINOR]};
constexpr uint8_t text[] = {0x41, 0, 0xe4, 0xb8, 0xad};
#define CHECK(test) do { if (!(test)) { fprintf(stderr, "%d: %s\n", __LINE__, #test); return false; } } while (0)

Frame example(Kind k, uint64_t q = 1) {
    Frame m{k, MINOR};
    m[F::source] = client;
    m[F::target] = host;
    const auto& spec = *rule(k);
    auto set = [&](F field, uint64_t value) { if (has(spec, field)) m[field] = value; };
    set(F::s, grant.session); set(F::g, grant.generation); set(F::p, grant.permission);
    set(F::a, grant.attempt); set(F::t, grant.task); set(F::q, q);
    set(F::d, grant.display); set(F::layout, grant.layout); set(F::stream, grant.stream);
    set(F::r, grant.route); set(F::content, grant.content); set(F::focus, grant.focus);
    set(F::binding, grant.binding); set(F::directory, 1); set(F::width, 1920); set(F::height, 1080);
    set(F::key, 65); set(F::down, 1); set(F::control, 1);
    set(F::writeQ, 1);
    if (spec.data != Data::none) { m.data = text; m.size = sizeof(text); }
    return m;
}

bool versions() {
    Link link;
    auto web = hello(Role::web, client, host);
    auto local = hello(Role::host, host, client);
    for (unsigned i = 0; i <= MINOR; ++i) {
        auto old = hello(Role::web, client, host, uint8_t(i));
        CHECK(negotiate(local, old, Role::web, link) == Error::ok && link.caps == supported[i]);
        CHECK(negotiate(old, local, Role::host, link) == Error::ok && link.minor == i);
    }
    CHECK(negotiate(local, web, Role::tool, link) == Error::wrongPeer && !link.local);
    auto remote = web;
    remote[F::major] = 2;
    CHECK(negotiate(local, remote, Role::web, link) == Error::upgradeLocal);
    remote[F::major] = 0;
    CHECK(negotiate(local, remote, Role::web, link) == Error::upgradePeer);
    remote = web; remote[F::optional] |= 1u << 31;
    CHECK(negotiate(local, remote, Role::web, link) == Error::ok && link.caps == supported[MINOR]);
    remote = web; remote[F::required] |= 1u << 31;
    CHECK(negotiate(local, remote, Role::web, link) == Error::localCapability);
    for (unsigned bit = 1; bit <= MANDATORY; bit *= 2) {
        remote = web; remote[F::required] &= ~bit;
        CHECK(negotiate(local, remote, Role::web, link) == Error::peerCapability && !link.local);
        CHECK(negotiate(remote, local, Role::host, link) == Error::localCapability);
    }
    remote = web; remote[F::optional] &= ~uint32_t(Cap::control);
    CHECK(negotiate(local, remote, Role::web, link) == Error::ok);
    CHECK(incoming(link, example(Kind::paste)) == Error::unsupported);
    CHECK(incoming(link, example(Kind::join)) == Error::unsupported);
    CHECK(incoming(link, example(Kind::admit)) == Error::wrongPeer);
    remote = web; remote[F::floor] = 1;
    local = hello(Role::host, host, client, 0);
    CHECK(negotiate(local, remote, Role::web, link) == Error::upgradeLocal);
    CHECK(negotiate(remote, local, Role::host, link) == Error::upgradePeer);
    return true;
}

bool delivery() {
    Inbox box(rx);
    auto key = example(Kind::key), up = example(Kind::key, 2);
    up[F::down] = 0;
    CHECK(box.receive(up, grant, 1).reason == Reason::gap);
    CHECK(box.receive(key, grant, 1).fresh);
    CHECK(!box.receive(key, grant, 2).fresh);
    auto bad = key;
    bad[F::down] = 0;
    CHECK(box.receive(bad, grant, 2).reason == Reason::conflict);
    CHECK(box.claim(bad, grant, 2).reason == Reason::conflict);
    CHECK(box.claim(key, grant, 2).fresh && !box.claim(key, grant, 2).fresh);
    CHECK(box.receive(up, grant, 3).reason == Reason::busy);
    auto file = example(Kind::fileBlock);
    CHECK(box.receive(file, grant, 4).fresh && box.claim(file, grant, 4).fresh);
    CHECK(box.receive(example(Kind::fileList), grant, 4).fresh);
    auto changed = file; changed.data = text + 1; --changed.size;
    CHECK(box.receive(changed, grant, 4).reason == Reason::conflict);
    CHECK(box.receive(example(Kind::fileBlock, 3), grant, 4).reason == Reason::gap);
    CHECK(box.finish(file, Phase::completed).phase == Phase::completed);
    CHECK(box.receive(example(Kind::fileCancel), grant, 5).fresh);
    CHECK(box.receive(example(Kind::fileBlock, 2), grant, 6).reason == Reason::stale);
    CHECK(box.finish(key, Phase::completed).phase == Phase::completed);
    CHECK(box.receive(key, grant, 6).phase == Phase::completed);
    CHECK(box.receive(up, grant, 7).fresh);
    auto g = grant;
    g.rights = MANDATORY;
    CHECK(box.claim(up, g, 8).reason == Reason::denied);
    CHECK(!box.claim(up, grant, 9).fresh);
    CHECK(!box.sample(example(Kind::move), g, 10));
    for (unsigned q = 2; q < 1000; ++q) CHECK(box.sample(example(Kind::move, q), grant, 10));
    CHECK(!box.sample(example(Kind::move, 998), grant, 10));
    g = grant; g.route++;
    CHECK(!box.sample(example(Kind::route), g, 10));
    CHECK(box.sample(example(Kind::route), grant, 10));
    auto video = example(Kind::video, 10);
    auto latest = example(Kind::video, 12);
    CHECK(box.receive(video, grant, 11).fresh && box.receive(latest, grant, 12).fresh);
    CHECK(box.claim(video, grant, 12).reason == Reason::stale);
    CHECK(box.claim(latest, grant, 12).fresh);
    CHECK(box.receive(example(Kind::video, 13), grant, 12).reason == Reason::busy);
    const F guards[] = {F::s, F::g, F::p, F::d, F::layout, F::stream};
    for (F f : guards) {
        bad = example(Kind::display);
        ++bad[f];
        CHECK(box.receive(bad, grant, 13).reason == Reason::stale);
    }
    auto screen = example(Kind::display);
    CHECK(box.receive(screen, grant, 100).reason == Reason::expired);
    CHECK(box.receive(screen, grant, 14).fresh);
    auto stop = example(Kind::stop);
    CHECK(box.receive(stop, grant, 15).fresh && box.claim(stop, grant, 16).fresh);
    CHECK(box.claim(screen, grant, 17).reason == Reason::stale);
    CHECK(!box.sample(example(Kind::move, 1000), grant, 17));
    return true;
}

bool effects() {
    Inbox box(rx);
    auto paste = example(Kind::paste), write = example(Kind::clipWrite);
    CHECK(box.receive(paste, grant, 0).reason == Reason::stale);
    CHECK(box.receive(write, grant, 0).fresh && box.claim(write, grant, 1).fresh);
    CHECK(box.receive(paste, grant, 1).reason == Reason::stale);
    CHECK(box.finish(write, Phase::completed).phase == Phase::completed);
    paste[F::writeQ] = 2;
    CHECK(box.receive(paste, grant, 2).reason == Reason::stale);
    paste[F::writeQ] = 1;
    CHECK(box.receive(paste, grant, 2).fresh);
    auto g = grant;
    g.focus++;
    CHECK(box.claim(paste, g, 3).reason == Reason::stale);
    paste[F::q]++;
    CHECK(box.receive(paste, grant, 4).fresh && box.claim(paste, grant, 4).fresh);
    box.recover();
    CHECK(box.receive(paste, grant, 5).phase == Phase::unknown);
    CHECK(!box.claim(paste, grant, 6).fresh);
    CHECK(box.receive(example(Kind::paste, 3), grant, 6).reason == Reason::busy);
    CHECK(box.finish(paste, Phase::completed).phase == Phase::completed);
    CHECK(box.finish(paste, Phase::cancelled).phase == Phase::completed);
    auto wake = example(Kind::wake), cancel = example(Kind::wakeCancel);
    CHECK(box.receive(wake, grant, 7).fresh && box.claim(wake, grant, 8).fresh);
    CHECK(box.receive(cancel, grant, 9).reason == Reason::conflict);
    box.recover();
    CHECK(box.receive(wake, grant, 10).phase == Phase::unknown);
    CHECK(box.receive(example(Kind::wake, 2), grant, 11).reason == Reason::conflict);
    g = grant;
    ++g.task; ++wake[F::t]; ++cancel[F::t];
    CHECK(box.receive(wake, g, 12).fresh && box.receive(cancel, g, 13).fresh);
    CHECK(box.claim(wake, g, 14).reason == Reason::stale);
    CHECK(box.claim(cancel, g, 15).fresh);
    auto join = example(Kind::join);
    CHECK(box.receive(example(Kind::cancel), grant, 16).fresh);
    CHECK(box.receive(join, grant, 17).reason == Reason::stale);
    return true;
}

bool capacity() {
    Inbox box(tx);
    auto g = grant;
    auto task = example(Kind::wake);
    task[F::source] = host; task[F::target] = client;
    for (unsigned i = 1; i <= 16; ++i) {
        g.task = task[F::t] = i;
        CHECK(box.receive(task, g, 0).fresh);
        CHECK(box.claim(task, g, 1).fresh);
        CHECK(box.finish(task, Phase::completed).phase == Phase::completed);
    }
    g.task = task[F::t] = 17;
    CHECK(box.receive(task, g, 2).reason == Reason::full);
    auto revoke = example(Kind::revoke);
    revoke[F::source] = host; revoke[F::target] = client;
    CHECK(box.receive(revoke, g, 3).fresh && box.claim(revoke, g, 4).fresh);
    auto stop = example(Kind::stop);
    stop[F::source] = host; stop[F::target] = client;
    CHECK(box.receive(stop, g, 4).fresh && box.claim(stop, g, 5).fresh);
    g.until = 200;
    CHECK(box.receive(task, g, 101).fresh);
    g.task = task[F::t] = 1;
    CHECK(box.receive(task, g, 102).reason == Reason::stale);
    return true;
}

bool rollover() {
    Inbox box(rx);
    auto g = grant;
    for (uint64_t n = 1; n <= 1024; ++n) {
        auto key = example(Kind::key, n);
        key[F::down] = n % 2;
        g.until = n + 12; // Synthetic retention window, independent of the session lifetime.
        CHECK(box.receive(key, g, n).fresh);
        CHECK(box.claim(key, g, n).fresh);
        CHECK(box.finish(key, Phase::completed).phase == Phase::completed);
        CHECK(!box.claim(key, g, n).fresh);
    }
    CHECK(box.receive(example(Kind::key), g, 1025).reason == Reason::stale);
    auto key = example(Kind::key, 1025);
    CHECK(box.receive(key, g, 1025).fresh);
    auto renewed = g;
    renewed.until += 100;
    CHECK(box.claim(key, renewed, g.until).reason == Reason::expired);
    CHECK(!box.receive(key, renewed, g.until).fresh);
    return true;
}

bool progress() {
    auto m = example(Kind::display);
    Ticket ticket{m};
    Ticket stale{m};
    stale.supersede();
    CHECK(!stale.apply(tx, receipt(m, Phase::completed)));
    CHECK(ticket.apply(tx, receipt(m, Phase::received)));
    auto r = receipt(m, Phase::completed);
    ++r[F::stream];
    CHECK(!ticket.apply(tx, r));
    CHECK(ticket.apply(tx, receipt(m, Phase::accepted)));
    CHECK(!ticket.apply(tx, receipt(m, Phase::received)));
    ticket.timeout();
    CHECK(ticket.phase == Phase::unknown && !ticket.apply(tx, receipt(m, Phase::accepted)));
    CHECK(ticket.apply(tx, receipt(m, Phase::completed)));
    CHECK(!ticket.apply(tx, receipt(m, Phase::rejected, Reason::denied)));
    Packet bytes;
    m[F::t] = 5;
    CHECK(encode(m, bytes) == Error::malformed && !bytes.size);
    return true;
}

void send(const Frame& m) {
    Packet p;
    if (encode(m, p) != Error::ok) { puts("invalid"); return; }
    for (size_t i = 0; i < p.size; ++i) printf("%02x", unsigned(p.bytes[i]));
    puts("");
}

int digit(char c) {
    if ('0' <= c && c <= '9') return c - '0';
    if ('a' <= c && c <= 'f') return c - 'a' + 10;
    return -1;
}

// Hex is only a test pipe. Each line must survive the actual binary decoder.
// --echo canonicalizes input, --host[0] runs one fixed authenticated Web peer.
int bridge(bool echo, uint8_t ceiling, Role expected = Role::web) {
    char line[MaxFrame * 2 + 4];
    Link link;
    const Frame local = hello(Role::host, host, client, ceiling);
    while (fgets(line, sizeof(line), stdin)) {
        Packet p;
        const size_t n = strcspn(line, "\r\n");
        if (n % 2 || n / 2 > MaxFrame) return 2;
        for (size_t i = 0; i < n; i += 2) {
            int a = digit(line[i]), b = digit(line[i+1]);
            if (a < 0 || b < 0) return 2;
            p.bytes[p.size++] = uint8_t(a * 16 + b);
        }
        Frame m;
        if (decode(p.bytes, p.size, m) != Error::ok) { puts("invalid"); continue; }
        if (echo) { send(m); continue; }
        if (m.kind == Kind::hello) {
            if (negotiate(local, m, expected, link) != Error::ok) puts("refused");
            else send(local);
        } else if (incoming(link, m) != Error::ok) puts("refused");
        else if (rule(m.kind)->policy == Policy::sample) send(m);
        else send(receipt(m, Phase::received));
    }
    return ferror(stdin) ? 1 : 0;
}
} // namespace

int main(int argc, char** argv) {
    if (argc == 2) {
        if (!strcmp(argv[1], "--echo")) return bridge(true, MINOR);
        if (!strcmp(argv[1], "--host")) return bridge(false, MINOR);
        if (!strcmp(argv[1], "--host0")) return bridge(false, 0);
        if (!strcmp(argv[1], "--desktop")) return bridge(false, MINOR, Role::desktop);
        if (!strcmp(argv[1], "--tool")) return bridge(false, MINOR, Role::tool);
        if (!strcmp(argv[1], "--vectors")) {
            for (const auto& spec : rules) {
                if (spec.kind == Kind::hello) send(hello(Role::tool, client, host));
                else if (spec.kind == Kind::receipt) send(receipt(example(Kind::key), Phase::completed));
                else send(example(spec.kind));
            }
            return 0;
        }
        return 2;
    }
    if (!versions() || !delivery() || !effects() || !capacity() || !rollover() || !progress()) return 1;
    printf("03B passed, Inbox=%u bytes\n", unsigned(sizeof(Inbox)));
    return 0;
}
