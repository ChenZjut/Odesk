#include "tests/connection04.hpp"
#include "devices/legacy.hpp"
#include "tests/probe.hpp"
#include <string.h>

using namespace odesk;
using namespace odesk::devices;
namespace {
#define CHECK(t) do { if (!(t)) { fprintf(stderr, "04A failed at line %d\n", __LINE__); return false; } } while (0)
constexpr Fingerprint pin(uint8_t byte) { return {{byte}}; }
constexpr Profile user{42, Origin::windows, pin(9)};
constexpr Service cloud{Realm::builtin, pin(1)}, site{Realm::hosted, pin(1)},
                  other{Realm::hosted, pin(2)}, lan{Realm::lan, pin(1)};
constexpr Number now = 2000000000;

Device source(Service s, uint8_t peer = 3, Direction direction = Direction::outgoing) {
    return {s, pin(peer), Origin::windows, direction};
}
Device visitor(Service s) { return source(s, 3, Direction::incoming); }
Target address(Service s, const char* value = "001234567") {
    Target result{};
    parse(s, value, result);
    return result;
}
Status bind(Directory& d, Target target, Device dev, Binding& out, Review mode = Review::confirmed,
            Number instance = 10, Visit visit = Visit::ordinary) {
    return d.bind(target, {dev, instance}, Network::both, visit, mode, now, out);
}
bool targets() {
    Target t{};
    CHECK(parse(site, " 001 234 567 ", t) && t == address(site));
    const char* bad_ids[] = {"", "12345678", "1234567890", "123 456789", "abc123456",
                             "1.2.3.4", "123-456-789", "123456789@000000"};
    for (auto id : bad_ids) CHECK(!parse(site, id, t) && !canonical(t));
    CHECK(!parse({Realm::hosted, {}}, "123456789", t));
    CHECK(parse(lan, "OFFICE.Local.", t) && t == address(lan, "office.local:52888"));
    CHECK(parse(lan, "[2001:db8:0:0::a]:65535", t) && t.port == 65535);
    CHECK(address(lan, "::1") == address(lan, "[0:0:0:0:0:0:0:1]:52888"));
    CHECK(parse(lan, "192.0.2.1:1", t) && t.port == 1);
    CHECK(canonical(address(lan, "0.10.100.255")));
    CHECK(canonical(address(lan, "[::ffff:192.0.2.1]:52888")));
    CHECK(route(t, Origin::linux, Network::both, true) == Route::direct_only);
    CHECK(route(t, Origin::web, Network::both) == Route::blocked);
    CHECK(route(t, Origin::windows, Network::id_only) == Route::blocked);
    CHECK(route(address(site), Origin::web, Network::ip_only) == Route::blocked);
    CHECK(route(address(site), Origin::mac, Network::both, true) == Route::relay_only);
    const char* bad_hosts[] = {"", "123456789", "host:0", "host:", "a:65536", "bad@host",
        "host:-9", "a/xx", "[::1", "[::1]x", "[]:443", ":::3", "[example]:55", "bad..local",
        "999.2.3.4", "192.168.000.001", "0x7f000001", "127.1", " x y", "-host", "a\nb",
        "01.2.3.4", "1.02.3.4", "1.2.03.4", "1.2.3.04", "1.2.3.4.", "1.2.3.256",
        "1..2.3", "1.2.3.4.5", "[::ffff:192.0.002.1]", "[192.0.2.1]"};
    for (size_t i = 0; i < sizeof(bad_hosts)/sizeof(*bad_hosts); ++i) {
        if (parse(lan, bad_hosts[i], t) || canonical(t)) {
            fprintf(stderr, "04A invalid address case %u accepted\n", unsigned(i));
            return false;
        }
    }
    Fingerprint key{};
    CHECK(!fingerprint("short", key));
    CHECK(fingerprint("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", key));
    return true;
}

bool isolation() {
    Directory d(user, 33);
    Binding a{}, b{}, c{}, l{}, next{};
    const auto target = address(site);
    CHECK(bind(d, target, source(site), next, Review::automatic) == Status::verify_first);
    CHECK(bind(d, target, source(other), next) == Status::service_changed);
    CHECK(bind(d, target, source(site), a) == Status::ok);
    CHECK(bind(d, target, source(site), next, Review::confirmed, 72) == Status::occupied);
    CHECK(bind(d, target, source(site, 7), next) == Status::occupied);
    CHECK(d.current(a));
    CHECK(bind(d, address(other), source(other), b) == Status::ok);
    CHECK(bind(d, address(cloud), source(cloud), c) == Status::ok);
    const auto ip = address(lan, "work.local");
    CHECK(bind(d, ip, source(lan), l) == Status::ok);
    const Binding bindings[] = {a,b,c,l};
    for (auto& binding : bindings) {
        CHECK(d.record(binding, now));
        CHECK(d.label(binding.key, "Studio", "Office"));
    }
    CHECK(d.prefer(a, {Picture::speed, true, true}) && d.remember(a, 101));
    CHECK(!d.prefer(l, {Picture::quality, false, true}));
    CHECK(d.find(b.key)->intent.picture == Picture::inherit);
    CHECK(!d.find(l.key)->credential.vault_ref && !d.find(c.key)->credential.vault_ref);
    const Entry* list[3];
    CHECK(d.recent(site, Direction::outgoing, list, 3) == 1 && list[0]->key == a.key);
    CHECK(d.recent(site, Direction::incoming, list, 3) == 0);
    CHECK(d.clear_history(a.key) && !d.record(a, now+1));
    CHECK(d.find(a.key)->credential.vault_ref == 101 && d.find(a.key)->intent.view_only);
    CHECK(d.release(a));
    CHECK(d.bind(target, {source(site, 8), 10}, Network::both, Visit::ordinary,
                 Review::confirmed, now-1, next) == Status::stale && d.find(a.key)->pinned);
    CHECK(bind(d, target, source(site, 8), next, Review::automatic) == Status::identity_changed);
    CHECK(bind(d, target, a.key, next, Review::automatic) == Status::identity_changed);
    CHECK(bind(d, target, source(site, 8), next) == Status::ok);
    CHECK(!d.find(next.key)->credential.vault_ref && !d.find(next.key)->intent.view_only);
    CHECK(!d.current(a) && !d.remember(a, 400));
    CHECK(d.release(l));
    CHECK(bind(d, address(lan,"work.local:5555"), l.key, next, Review::automatic) == Status::address_changed);
    CHECK(bind(d, ip, source(lan, 8), next, Review::automatic) == Status::identity_changed);
    CHECK(d.current(b) && d.current(c));
    auto wrong = user;
    ++wrong.user;
    Directory switched(wrong, 33);
    CHECK(!switched.current(b) && !switched.find(b.key));
    auto foreign = b.key;
    foreign.actor = Origin::cli;
    CHECK(bind(d, address(other), foreign, next) == Status::invalid);
    return true;
}

bool credentials() {
    Directory d(user, 44);
    Binding b{};
    CHECK(bind(d, address(site), source(site), b) == Status::ok);
    Attempt old{}, current{}, unused{};
    CHECK(!d.start_password(b, 1, old));
    CHECK(d.remember(b, 200) && d.start_password(b, 1, old));
    CHECK(!d.start_password(b, 1, unused));
    CHECK(d.remember(b, 201) && !d.reject(old));
    CHECK(d.start_password(b, 2, current) && current.vault_ref == 201);
    CHECK(d.reject(current) && !d.start_password(b, 3, unused));
    CHECK(d.release(b));
    CHECK(bind(d, address(site), source(site), b, Review::automatic) == Status::ok);
    CHECK(!d.start_password(b, 4, unused));
    CHECK(d.remember(b, 202) && !d.reject(current));
    CHECK(!d.allow_rejoin(b, true, true, 11, 12));
    CHECK(d.prefer(b, {Picture::balanced, false, true}));
    CHECK(!d.allow_rejoin(b, false, true, 10, 12) && !d.allow_rejoin(b, true, false, 10, 12));
    CHECK(!d.allow_rejoin(b, true, true, 12, 12));
    CHECK(d.allow_rejoin(b, true, true, 11, 12) && !d.allow_rejoin(b, true, true, 11, 12));
    CHECK(d.record(b, now) && d.forget(b.key));
    CHECK(!d.start_password(b, 5, unused) && d.find(b.key)->history.seen == now);
    return true;
}

Request visit(Device who, Number attempt = 1) {
    return {{who, 10}, Visit::ordinary, Access::control, attempt, 500};
}
bool permissions() {
    Directory d(user, 55);
    Binding host{}, second{}, unused{};
    Permission p{}, q{}, other_call{};
    auto key = visitor(site);
    auto rq = visit(key);
    CHECK(d.policy({site, true, false}));
    CHECK(d.request(rq, 0, p) == Status::untrusted);
    CHECK(bind(d, address(site), key, unused, Review::confirmed, 10, Visit::invitation) == Status::temporary);
    CHECK(!d.find(key) && !d.trust(unused, key.peer));
    CHECK(bind(d, address(site), key, host) == Status::ok);
    CHECK(!d.trust(host, pin(4)) && d.trust(host, key.peer));
    CHECK(d.record(host, now) && d.clear_history(key) && d.find(key)->trusted);
    CHECK(d.request(rq, 0, p) == Status::needs_owner && !d.permits(p, Access::view, 0));
    CHECK(d.request(rq, 1, q) == Status::needs_owner && p == q);
    CHECK(d.approve(q, Access::view, 1) == Status::ok);
    CHECK(d.permits(p, Access::view, 2));
    CHECK(!d.permits(p, Access::control, 2) && d.stop(q));
    CHECK(!d.permits(p, Access::view, 3) && d.request(rq, 4, q) == Status::stale);
    CHECK(d.exception(host, Access::control, false));
    rq.attempt++; rq.before_login = true;
    CHECK(d.request(rq, 5, p) == Status::unavailable);
    CHECK(d.exception(host, Access::control, true));
    CHECK(d.request(rq, 6, p) == Status::ok && d.permits(p, Access::control, 6));
    rq.attempt++; rq.before_login = false; rq.visit = Visit::invitation;
    CHECK(d.request(rq, 7, q) == Status::needs_owner);
    CHECK(d.policy({site, true, true}) && d.approve(q, Access::view, 8) == Status::stale);
    CHECK(d.permits(p, Access::control, 9));
    CHECK(d.policy({site, true, false}) && d.find(key)->unattended == Access::none);
    CHECK(bind(d, address(other), visitor(other), second) == Status::ok);
    CHECK(d.request(visit(second.key), 10, other_call) == Status::needs_owner);
    CHECK(d.approve(other_call, Access::view, 11) == Status::ok);
    CHECK(d.revoke(key) && !d.current(host) && !d.permits(p, Access::control, 12));
    CHECK(d.permits(other_call, Access::view, 12));
    CHECK(d.request(visit(key, 10), 13, q) == Status::revoked);
    CHECK(bind(d, address(site), key, unused, Review::automatic) == Status::revoked);
    CHECK(!d.trust(host, key.peer));
    auto web = visitor(cloud);
    web.actor = Origin::web;
    CHECK(bind(d, address(cloud), web, unused) == Status::temporary);
    auto request = visit(web);
    request.visit = Visit::pairing; request.requested = Access::view;
    CHECK(d.request(request, 14, p) == Status::needs_owner);
    CHECK(d.approve(p, Access::control, 15) == Status::denied);
    CHECK(!d.find(web) && !d.permits(p, Access::view, 16));
    auto wall = visitor(cloud);
    wall.actor = Origin::wall;
    CHECK(d.request(visit(wall), 17, p) == Status::denied);
    auto preview = visit(wall);
    preview.requested = Access::view;
    CHECK(d.request(preview, 18, p) == Status::needs_owner);
    CHECK(d.approve(p, Access::view, 19) == Status::ok && !d.permits(p, Access::control, 20));
    auto cli = visitor(site);
    cli.actor = Origin::cli;
    CHECK(d.request(visit(cli), 21, p) == Status::untrusted);
    return true;
}

bool ownership_and_limits() {
    Directory d(user, 56);
    Binding b{};
    Permission p{}, extra{};
    auto key = visitor(site);
    CHECK(bind(d, address(site), key, b) == Status::ok && d.trust(b, key.peer));
    CHECK(d.request(visit(key), 1, p) == Status::needs_owner && d.release(b));
    CHECK(bind(d, address(site), key, b, Review::confirmed, 11) == Status::occupied);
    CHECK(d.approve(p, Access::view, 2) == Status::ok);
    CHECK(bind(d, address(site), source(site, 7, Direction::incoming), b) == Status::occupied);
    for (unsigned i = 2; i <= 32; ++i)
        CHECK(d.request(visit(key, i), i, extra) == Status::needs_owner);
    CHECK(d.request(visit(key, 33), 33, extra) == Status::full);
    CHECK(d.permits(p, Access::view, 499) && !d.permits(p, Access::view, 500));
    CHECK(d.bind(address(site), {key, 11}, Network::both, Visit::ordinary,
                 Review::automatic, now+1, b, 500) == Status::ok);
    auto next = visit(key, 34);
    next.from.instance = 11;
    next.until = 504;
    CHECK(d.request(next, 501, extra) == Status::needs_owner && !d.stop(p));
    CHECK(d.revoke(key) && d.approve(extra, Access::view, 502) == Status::stale);
    for (unsigned i = 1; i < Directory::capacity; ++i) {
        char id[10];
        snprintf(id, sizeof(id), "%09u", i);
        CHECK(bind(d, address(site, id), source(site, uint8_t(i+10)), b) == Status::ok);
        CHECK(d.record(b, now+i) && d.release(b));
    }
    CHECK(bind(d, address(other), source(other), b) == Status::full);
    CHECK(d.find(key)->revoked);
    const Entry* list[2]{};
    CHECK(d.recent(site, Direction::outgoing, list, 2) == 2);
    CHECK(list[0]->history.seen == now+Directory::capacity-1);
    CHECK(list[1]->history.seen == now+Directory::capacity-2);
    return true;
}

bool checkpoint(FILE* file) {
    Directory first(user, 60);
    Binding incoming{}, out{};
    CHECK(bind(first, address(site), visitor(site), incoming) == Status::ok);
    CHECK(first.trust(incoming, incoming.key.peer) && first.exception(incoming, Access::view, false));
    CHECK(first.policy({site, true, false}));
    CHECK(bind(first, address(site), source(site), out) == Status::ok);
    CHECK(first.record(out, now) && first.label(out.key, "work", "dev") && first.remember(out, 9123));
    Attempt attempt{};
    CHECK(first.start_password(out, 1, attempt) && first.reject(attempt));
    const auto saved = first.version();
    CHECK(first.save(file));
    rewind(file);
    Directory restored(user, 61);
    CHECK(restored.restore(file, first.version()) && !restored.current(incoming));
    CHECK(restored.find(incoming.key)->trusted && !strcmp(restored.find(out.key)->history.alias, "work"));
    CHECK(restored.find(out.key)->credential.vault_ref == 9123);
    CHECK(restored.find(out.key)->credential.state == Secret::rejected);
    Binding again{};
    CHECK(bind(restored, address(site), out.key, again, Review::automatic) == Status::ok);
    CHECK(!restored.start_password(again, 2, attempt));
    Permission p{};
    auto rq = visit(incoming.key);
    rq.requested = Access::view;
    CHECK(restored.request(rq, 4, p) == Status::ok);
    CHECK(restored.revoke(incoming.key) && !restored.permits(p, Access::view, 5));
    CHECK(restored.merge_revocations(first) && restored.find(incoming.key)->revoked);
    CHECK(first.merge_revocations(restored) && !first.current(incoming));
    CHECK(first.find(incoming.key)->revoked && first.find(out.key)->history.seen == now);
    Directory stale(user, 62);
    rewind(file);
    CHECK(!stale.restore(file, restored.version()) && !stale.find(out.key));
    auto next = user; next.app = Origin::linux;
    Directory wrong(next, 63);
    rewind(file);
    CHECK(!wrong.restore(file, saved));
    rewind(file);
    CHECK(fputc('X', file) != EOF);
    rewind(file);
    CHECK(!stale.restore(file, saved));
    return true;
}

bool connection() {
    Directory d(user, 1);
    constexpr Owner a{1, 1, 1, 1, 1};
    test::Probe probe(a);
    Connection c(d, probe, probe);
    auto t = address(lan, "[::1]:52888");
    Verified proof{source(lan), 8};
    CHECK(c.begin(1, t, proof, Network::id_only, Review::confirmed, now) == Status::blocked);
    CHECK(c.begin(1, t, proof, Network::ip_only, Review::confirmed, now, true) == Status::ok);
    CHECK(c.selected_route() == Route::direct_only && !c.view().may_reuse_trust);
    CHECK(c.admit(a) && c.presented(a, now));
    CHECK(!d.find(proof.device)->history.seen);
    CHECK(c.input_ready(a, now+1) && c.view().can_control());
    CHECK(d.find(proof.device)->history.seen == now+1);
    CHECK(c.closed(a) && !c.presented(a, now+2));
    probe.complete(a);
    auto id = address(site);
    Verified remote{source(site), 55};
    CHECK(c.begin(1, id, remote, Network::both, Review::confirmed, now) == Status::stale);
    CHECK(!d.find(remote.device));
    CHECK(c.begin(2, id, remote, Network::id_only, Review::confirmed, now, true) == Status::ok);
    CHECK(c.selected_route() == Route::relay_only);
    constexpr Owner second{2, 2, 1, 1, 1};
    probe.expected = second;
    CHECK(!c.admit(a) && c.admit(second) && c.input_ready(second, now+2));
    CHECK(!c.presented(a, now+2) && !d.find(remote.device)->history.seen);
    CHECK(c.presented(second, now+3) && d.find(remote.device)->history.seen == now+3);
    CHECK(d.prefer(c.target(), {Picture::quality, true, false}));
    CHECK(c.closed(second));
    probe.complete(second);
    CHECK(c.begin(3, id, remote, Network::both, Review::automatic, now+4) == Status::denied);
    CHECK(!c.view().can_control() && probe.opens == 2);
    CHECK(probe.clean());
    return true;
}

bool migration() {
    Directory d(user, 91);
    Binding b{}, l{}, visitor_binding{};
    CHECK(bind(d, address(site), source(site), b) == Status::ok);
    CHECK(bind(d, address(site), visitor(site), visitor_binding) == Status::ok);
    CHECK(bind(d, address(lan, "[::1]:5533"), source(lan), l) == Status::ok);
    Fingerprint old{};
    CHECK(fingerprint("45e2ce426df5c18cb6fe8676cc8bf85e3792af2f16d085e025bb913e29376695", old));
    CHECK(begin_legacy(stdin));
    unsigned history = 0, reviews = 0, applied = 0;
    Candidate item{};
    for (;;) {
        auto status = read_legacy(stdin, item);
        Mapping expected{user, item.port ? lan : site, old};
        if (status == Read::end) break;
        CHECK(status != Read::invalid);
        if (status == Read::review_only) {
            ++reviews;
            CHECK(!adopt(d, b, item, expected, Review::confirmed));
            CHECK(!adopt(d, visitor_binding, item, expected, Review::confirmed));
            continue;
        }
        ++history;
        const Binding& target = item.direction == Direction::incoming ? visitor_binding : item.port ? l : b;
        CHECK(!adopt(d, target, item, {user, other, old}, Review::confirmed));
        CHECK(!adopt(d, target, item, {user, target.key.service, pin(6)}, Review::confirmed));
        CHECK(!adopt(d, target, item, expected, Review::automatic));
        if (adopt(d, target, item, expected, Review::confirmed)) {
            ++applied;
            CHECK(!adopt(d, target, item, expected, Review::confirmed));
            const auto* e = d.find(target.key);
            CHECK(!e->trusted && e->credential.state == Secret::absent && e->history.seen);
            if (item.direction == Direction::incoming) {
                CHECK(!strcmp(e->history.alias, "Visitor") && e->intent.picture == Picture::inherit);
            } else if (!item.port) {
                CHECK(item.rejected && e->intent.picture == Picture::quality &&
                      !strcmp(e->history.alias, "Studio") && !strcmp(e->history.group, "Lab"));
                CHECK(d.clear_history(target.key) && !adopt(d, target, item, expected, Review::confirmed));
            }
        }
    }
    CHECK(history == 4 && reviews == 3 && applied == 3);
    return true;
}
} // namespace

int main(int argc, char** argv) {
    if (argc == 2 && !strcmp(argv[1], "--migration")) return migration() ? 0 : 1;
    if (argc != 2 || !targets() || !isolation() || !credentials() || !permissions() ||
        !ownership_and_limits() || !connection()) return 1;
    FILE* image = fopen(argv[1], "w+bx");
    if (!image) return 2;
    const bool ok = checkpoint(image);
    fclose(image);
    if (!ok) return 1;
    puts("04A native passed");
    return 0;
}
