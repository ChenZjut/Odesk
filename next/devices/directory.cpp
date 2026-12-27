#include "devices/directory.hpp"
#include <string.h>

namespace odesk::devices {
namespace {
bool service_ok(Service s) { return s.realm <= Realm::lan && s.pin; }
bool profile_ok(Profile p) { return p.user && p.app <= Origin::portable && p.installation; }
bool incoming(Device d) { return d.direction == Direction::incoming; }
bool same_scope(Device a, Device b) {
    return a.service == b.service && a.actor == b.actor && a.direction == b.direction;
}
bool valid_label(const char* label) {
    if (!label || strlen(label) > 96) return false;
    for (; *label; ++label)
        if (static_cast<unsigned char>(*label) < 32 || *label == 127) return false;
    return true;
}
bool valid_access(Access a) { return a == Access::view || a == Access::control; }
} // namespace

bool Directory::durable(const Device& d) const {
    if (!boot || !profile_ok(profile) || !service_ok(d.service) || !d.peer ||
        d.peer == profile.installation || d.actor > Origin::portable ||
        d.direction > Direction::incoming || d.actor == Origin::portable ||
        profile.app == Origin::portable) return false;
    if (incoming(d)) return desktop(profile.app) && d.actor != Origin::web;
    return d.actor == profile.app && d.actor != Origin::web;
}

size_t Directory::index(Device key) const {
    for (size_t i = 0; i < count; ++i) if (entries[i].key == key) return i;
    return capacity;
}
const Entry* Directory::find(Device key) const {
    size_t i = index(key);
    return i == capacity ? nullptr : &entries[i];
}

Status Directory::bind(const Target& target, Verified proof, Network network, Visit visit,
                       Review review, Number now, Binding& result, Number tick) {
    result = {};
    const auto& key = proof.device;
    if (!now || !proof.instance || !canonical(target) || !key.peer || !key.service.pin ||
        (review != Review::automatic && review != Review::confirmed)) return Status::invalid;
    if (target.service != key.service) return Status::service_changed;
    if (route(target, key.actor, network) == Route::blocked) return Status::blocked;
    if (visit != Visit::ordinary || key.actor == Origin::portable || profile.app == Origin::portable ||
        key.actor == Origin::web) return Status::temporary;
    if (!durable(key) || serial == UINT64_MAX) return Status::invalid;

    auto pos = index(key);
    size_t occupant = capacity;
    for (size_t i = 0; i < count; ++i) {
        auto& other = entries[i];
        if (i == pos || !other.pinned || !same_scope(other.key, key) || other.target != target) continue;
        if (live[i].instance) return Status::occupied;
        occupant = i;
        break;
    }
    if (pos != capacity && live[pos].instance) return Status::occupied;
    if ((pos != capacity && now < entries[pos].verified_at) ||
        (occupant != capacity && now < entries[occupant].verified_at)) return Status::stale;
    // Releasing a lookup handle does not stop a pending or approved visit.
    if (incoming(key)) {
        for (const auto& d : decisions) {
            const auto& owner = d.request.from;
            if ((owner.device == key && owner.instance != proof.instance) ||
                (occupant != capacity && owner.device == entries[occupant].key)) {
                if (decision({profile, boot, d.serial}, tick)) return Status::occupied;
            }
        }
    }
    // A changed assertion must not overwrite the old device, even on a confirmed reassignment.
    // Detach the locator. The previous owner can only be rebound by explicit verification.
    if (occupant != capacity) {
        entries[occupant].pinned = false;
        entries[occupant].revision = ++serial;
        if (review != Review::confirmed) return Status::identity_changed;
    }
    const bool fresh = pos == capacity;
    if (fresh && count == capacity) return Status::full;
    if (fresh && review != Review::confirmed) return Status::verify_first;
    if (serial == UINT64_MAX) return Status::full;
    if (fresh) pos = count++;
    auto& entry = entries[pos];
    if (!fresh && review != Review::confirmed) {
        if (!entry.pinned) return Status::identity_changed;
        if (entry.target != target) return Status::address_changed;
        if (entry.revoked) return Status::revoked;
    }
    entry.key = key;
    entry.target = target;
    entry.verified_at = now;
    entry.pinned = true;
    if (fresh || !entry.revision) entry.revision = serial + 1;
    live[pos] = {proof.instance, ++serial};
    result = {key, profile, boot, proof.instance, serial};
    return Status::ok;
}

bool Directory::current(const Binding& b) const {
    if (!b.serial || b.profile != profile || b.boot != boot) return false;
    auto i = index(b.key);
    return i != capacity && b.instance && live[i].instance == b.instance &&
           live[i].serial == b.serial && entries[i].pinned;
}
bool Directory::release(const Binding& b) {
    if (!current(b)) return false;
    live[index(b.key)] = {};
    return true;
}

bool Directory::record(const Binding& b, Number when) {
    if (!current(b) || !when || serial == UINT64_MAX) return false;
    const auto i = index(b.key);
    if (live[i].history_done) return false;
    auto& entry = entries[i];
    if (entry.revoked || when < entry.verified_at || when <= entry.history.seen) return false;
    entry.history.seen = when;
    entry.history.cleared = false;
    live[i].history_done = true;
    ++serial;
    return true;
}
bool Directory::label(Device key, const char* alias, const char* group) {
    const auto i = index(key);
    if (!desktop(profile.app) || i == capacity || !entries[i].history.seen ||
        !valid_label(alias) || !valid_label(group) || serial == UINT64_MAX) return false;
    History updated{entries[i].history.seen};
    memcpy(updated.alias, alias, strlen(alias));
    memcpy(updated.group, group, strlen(group));
    entries[i].history = updated;
    ++serial;
    return true;
}
bool Directory::clear_history(Device key) {
    auto i = index(key);
    if (i == capacity || serial == UINT64_MAX) return false;
    entries[i].history = {};
    entries[i].history.cleared = true;
    live[i].history_done = true;
    ++serial;
    return true;
}
bool Directory::import_history(const Binding& b, Number when, const char* alias, const char* group,
                               Picture picture) {
    if (!current(b) || !desktop(profile.app) || !when || !valid_label(alias) || !valid_label(group) ||
        serial == UINT64_MAX) return false;
    auto& e = entries[index(b.key)];
    if (e.history.cleared || e.history.seen || e.revoked || when > e.verified_at ||
        picture > Picture::speed) return false;
    History updated{when};
    memcpy(updated.alias, alias, strlen(alias));
    memcpy(updated.group, group, strlen(group));
    e.history = updated;
    if (!incoming(b.key) && b.key.service.realm != Realm::lan && e.intent.picture == Picture::inherit)
        e.intent.picture = picture;
    ++serial;
    return true;
}
size_t Directory::recent(Service scope, Direction direction, const Entry** out, size_t limit) const {
    if (!out || !limit) return 0;
    size_t n = 0;
    for (size_t i = 0; i < count; ++i) {
        const auto& e = entries[i];
        if (!e.history.seen || e.key.service != scope || e.key.direction != direction) continue;
        size_t j = n;
        while (j && out[j-1]->history.seen < e.history.seen) {
            if (j < limit) out[j] = out[j-1];
            --j;
        }
        if (j < limit) out[j] = &e;
        if (n < limit) ++n;
    }
    return n;
}
bool Directory::prefer(const Binding& b, Intent intent) {
    if (!current(b) || incoming(b.key) || !desktop(profile.app) || intent.picture > Picture::speed ||
        serial == UINT64_MAX || (intent.reconnect && b.key.service.realm == Realm::lan)) return false;
    entries[index(b.key)].intent = intent;
    ++serial;
    return true;
}
bool Directory::remember(const Binding& b, Number ref) {
    if (!current(b) || !ref || !desktop(profile.app) || incoming(b.key) || serial == UINT64_MAX)
        return false;
    auto i = index(b.key);
    entries[i].credential = {++serial, ref, Secret::usable};
    live[i].password_attempt = 0;
    return true;
}
bool Directory::forget(Device key) {
    const auto i = index(key);
    if (i == capacity || incoming(key) || serial == UINT64_MAX) return false;
    entries[i].credential = {++serial, 0, Secret::absent};
    live[i].password_attempt = 0;
    return true;
}
bool Directory::start_password(const Binding& b, Number attempt, Attempt& token) {
    token = {};
    if (!attempt || !current(b)) return false;
    auto i = index(b.key);
    const auto& c = entries[i].credential;
    if (c.state != Secret::usable || attempt <= live[i].password_attempt) return false;
    live[i].password_attempt = attempt;
    token = {b, attempt, c.revision, c.vault_ref};
    return true;
}
bool Directory::reject(const Attempt& token) {
    if (!current(token.binding) || serial == UINT64_MAX) return false;
    auto i = index(token.binding.key);
    auto& c = entries[i].credential;
    if (c.state != Secret::usable || c.revision != token.revision || token.vault_ref != c.vault_ref ||
        !token.number || live[i].password_attempt != token.number) return false;
    c.state = Secret::rejected;
    c.revision = ++serial;
    return true;
}
bool Directory::allow_rejoin(const Binding& b, bool gone, bool host_permits, Number now, Number deadline) {
    if (!current(b) || !gone || !host_permits || now >= deadline || b.key.service.realm == Realm::lan)
        return false;
    auto i = index(b.key);
    const auto& e = entries[i];
    if (live[i].retried || !e.intent.reconnect || e.credential.state != Secret::usable) return false;
    live[i].retried = true;
    return true;
}

Policy Directory::rules(Service service) const {
    for (size_t i = 0; i < policy_count; ++i) if (policies[i].service == service) return policies[i];
    return {service, false, false};
}
bool Directory::policy(Policy next) {
    if (!service_ok(next.service) || !desktop(profile.app) || serial == UINT64_MAX) return false;
    auto old = rules(next.service);
    if (old.always_ask == next.always_ask && old.trusted_only == next.trusted_only) return true;
    size_t i = 0;
    while (i < policy_count && policies[i].service != next.service) ++i;
    if (i == sizeof(policies)/sizeof(*policies)) return false;
    if (i == policy_count) ++policy_count;
    next.revision = ++serial;
    policies[i] = next;
    if (next.always_ask) {
        for (size_t j = 0; j < count; ++j) {
            if (entries[j].key.service != next.service) continue;
            entries[j].unattended = Access::none;
            entries[j].login = false;
        }
    }
    return true;
}
bool Directory::trust(const Binding& b, Fingerprint compared) {
    if (!current(b) || !incoming(b.key) || compared != b.key.peer || serial == UINT64_MAX) return false;
    auto& e = entries[index(b.key)];
    e.trusted = true;
    e.revoked = false;
    e.revision = ++serial;
    return true;
}
bool Directory::exception(const Binding& b, Access limit, bool login) {
    if (!current(b) || !incoming(b.key) || limit > Access::control || serial == UINT64_MAX ||
        (limit == Access::none && login) || rules(b.key.service).always_ask) return false;
    auto& e = entries[index(b.key)];
    if (!e.trusted || !desktop(b.key.actor)) return false;
    e.unattended = limit;
    e.login = login;
    e.revision = ++serial;
    return true;
}
void Directory::withdraw(size_t i) {
    auto& e = entries[i];
    e.revoked = true;
    e.trusted = e.login = false;
    e.unattended = Access::none;
    e.revision = ++serial;
    live[i] = {};
}
bool Directory::revoke(Device key) {
    if (!durable(key) || !incoming(key) || serial == UINT64_MAX) return false;
    auto i = index(key);
    if (i == capacity) {
        if (count == capacity) return false;
        i = count++;
        entries[i].key = key;
    }
    withdraw(i);
    return true;
}

const Directory::Decision* Directory::decision(Permission token, Number now) const {
    if (!token.serial || token.owner != profile || token.boot != boot) return nullptr;
    for (const auto& d : decisions) {
        if (d.serial != token.serial || now >= d.request.until || d.stopped) continue;
        const auto& key = d.request.from.device;
        const auto* e = find(key);
        if (d.version != (e ? e->revision : 0) || (e && e->revoked)) return nullptr;
        if (d.granted == Access::none && rules(key.service).revision != d.policy_revision) return nullptr;
        return &d;
    }
    return nullptr;
}
Status Directory::request(const Request& rq, Number now, Permission& token) {
    token = {};
    const auto& key = rq.from.device;
    if (!profile_ok(profile) || !desktop(profile.app) || !boot || !service_ok(key.service) ||
        !incoming(key) || !key.peer || key.peer == profile.installation || key.actor > Origin::portable ||
        !rq.from.instance || !rq.attempt || !valid_access(rq.requested) || rq.visit > Visit::limited_password ||
        (key.actor == Origin::web && key.service.realm == Realm::lan)) return Status::invalid;
    if (now >= rq.until) return Status::stale;
    if (key.actor == Origin::wall && rq.requested != Access::view) return Status::denied;
    const auto* e = find(key);
    auto policy = rules(key.service);
    if (e && e->revoked) return Status::revoked;
    const bool trusted = e && e->trusted && e->pinned;
    if (policy.trusted_only && !trusted) return Status::untrusted;
    if (e && live[index(key)].instance && live[index(key)].instance != rq.from.instance)
        return Status::occupied;
    const bool automatic = trusted && !policy.always_ask && rq.visit == Visit::ordinary &&
        e->unattended >= rq.requested && (!rq.before_login || e->login);
    if (!automatic && (rq.before_login || !rq.local_ui)) return Status::unavailable;
    Decision* slot = nullptr;
    for (auto& d : decisions) {
        if (!d.serial || now >= d.request.until) { slot = &d; continue; }
        if (d.request.from.device != key) continue;
        if (d.stopped || !decision({profile, boot, d.serial}, now)) {
            if (d.request.from.instance == rq.from.instance && d.request.attempt == rq.attempt)
                return Status::stale;
            continue;
        }
        if (d.request.from.instance != rq.from.instance) return Status::occupied;
        if (d.request.attempt != rq.attempt) continue;
        if (d.request.visit != rq.visit || d.request.requested != rq.requested ||
            d.request.before_login != rq.before_login || d.request.until != rq.until) return Status::stale;
        token = {profile, boot, d.serial};
        return d.granted == Access::none ? Status::needs_owner : Status::ok;
    }
    if (!slot || serial == UINT64_MAX) return Status::full;
    *slot = {rq, e ? e->revision : 0, policy.revision, ++serial, automatic ? rq.requested : Access::none};
    token = {profile, boot, serial};
    return automatic ? Status::ok : Status::needs_owner;
}

Status Directory::approve(Permission token, Access choice, Number now) {
    auto* d = decision(token, now);
    if (!d || d->granted != Access::none) return Status::stale;
    if (!valid_access(choice) || choice > d->request.requested) {
        stop(token);
        return Status::denied;
    }
    decisions[d - decisions].granted = choice;
    return Status::ok;
}
bool Directory::permits(const Permission& token, Access action, Number now) const {
    auto* d = decision(token, now);
    return d && valid_access(action) && d->granted >= action;
}
bool Directory::pending(Permission token, Number now) const {
    auto* d = decision(token, now);
    return d && d->granted == Access::none;
}
bool Directory::retire(Permission token) {
    if (!stop(token)) return false;
    for (auto& d : decisions) {
        if (d.serial == token.serial) { d = {}; return true; }
    }
    return false;
}
bool Directory::stop(Permission token) {
    if (!token.serial || token.owner != profile || token.boot != boot) return false;
    for (auto& d : decisions) {
        if (d.serial != token.serial || d.stopped) continue;
        d.stopped = true;
        return true;
    }
    return false;
}

bool Directory::merge_revocations(const Directory& backup) {
    if (profile != backup.profile || !backup.valid()) return false;
    size_t additions = 0;
    for (size_t i = 0; i < backup.count; ++i)
        if (backup.entries[i].revoked && !find(backup.entries[i].key)) ++additions;
    if (count + additions > capacity || UINT64_MAX - serial < backup.count) return false;
    for (size_t i = 0; i < backup.count; ++i)
        if (backup.entries[i].revoked && !revoke(backup.entries[i].key)) return false;
    return true;
}
} // namespace odesk::devices
