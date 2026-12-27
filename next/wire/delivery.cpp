#include "wire/delivery.hpp"
#include <string.h>

namespace odesk::wire {
namespace {
Result reject(Reason why) { return {Phase::rejected, why}; }

uint64_t object(const Frame& m) {
    if (m[F::t]) return m[F::t];
    if (m[F::a]) return m[F::a];
    return m[F::d];
}

bool stop(Kind k) { return k == Kind::stop || k == Kind::revoke; }
} // namespace

Inbox::Lane* Inbox::find(const Frame& m, bool create) {
    Lane* free = nullptr;
    const auto id = object(m);
    if (stop(m.kind)) {
        auto& lane = m.kind == Kind::stop ? stopLane : revokeLane;
        if (lane.kind == m.kind && lane.session == m[F::s]) return &lane;
        if (lane.high) return nullptr;
        free = &lane;
    } else {
        for (auto& lane : lanes) {
            if (lane.kind == m.kind && lane.session == m[F::s] && lane.object == id) return &lane;
            if (!lane.high && !free) free = &lane;
        }
    }
    if (!free || !create) return nullptr;
    *free = {m.kind, m[F::s], id, 0};
    return free;
}

Inbox::Entry* Inbox::lookup(const Frame& m, Lane* lane) {
    if (!lane) return nullptr;
    if (lane == &stopLane) return stopEntry.q == m[F::q] ? &stopEntry : nullptr;
    if (lane == &revokeLane) return revokeEntry.q == m[F::q] ? &revokeEntry : nullptr;
    for (auto& entry : entries)
        if (entry.lane == lane && entry.q == m[F::q]) return &entry;
    return nullptr;
}

bool Inbox::same(const Entry& entry, const Packet& packet) {
    return entry.request.size == packet.size &&
           memcmp(entry.request.bytes, packet.bytes, packet.size) == 0;
}

bool Inbox::stopped(const Frame& m) {
    if (m[F::s] && stopLane.high && stopLane.session == m[F::s]) return true;
    if (m[F::s] && revokeLane.high && revokeLane.session == m[F::s]) return true;
    Frame cancel = m;
    if (m.kind == Kind::join) cancel.kind = Kind::cancel;
    else if (m.kind == Kind::wake) cancel.kind = Kind::wakeCancel;
    else if (m.kind == Kind::fileBlock || m.kind == Kind::fileList) cancel.kind = Kind::fileCancel;
    else return false;
    auto* lane = find(cancel, false);
    return lane && lane->high;
}

Reason Inbox::check(const Frame& m, const Grant& g, uint64_t now) {
    if (incoming(link, m) != Error::ok) return Reason::unsupported;
    if (now >= g.until) return Reason::expired;
    if (m[F::a] && m[F::a] != g.attempt) return Reason::stale;
    if (m[F::s] && (m[F::s] != g.session || m[F::g] != g.generation || m[F::p] != g.permission))
        return Reason::stale;
    if (m[F::d] && (m[F::d] != g.display || m[F::layout] != g.layout || m[F::stream] != g.stream))
        return Reason::stale;
    if ((m[F::r] && m[F::r] != g.route) || (m[F::t] && m[F::t] != g.task) ||
        (m[F::binding] && m[F::binding] != g.binding) ||
        (m[F::focus] && (m[F::focus] != g.focus || m[F::content] != g.content)))
        return Reason::stale;
    if (m.kind == Kind::revoke && link.peer != Role::host) return Reason::denied;
    if (stop(m.kind) || m.kind == Kind::cancel) return Reason::ok;
    if (stopped(m)) return Reason::stale;
    const auto needed = uint32_t(rule(m.kind)->cap);
    if (!(g.rights & needed)) return Reason::denied;
    if ((m.kind == Kind::move || m.kind == Kind::paste) && !(g.rights & uint32_t(Cap::control)))
        return Reason::denied;
    if (m.kind == Kind::paste && !(g.rights & uint32_t(Cap::clipboard))) return Reason::denied;
    if (m.kind == Kind::wakeCancel) {
        Frame task = m;
        task.kind = Kind::wake;
        if (auto* lane = find(task, false)) {
            task[F::q] = lane->high;
            auto* job = lookup(task, lane);
            if (!job || job->state.phase == Phase::accepted || job->state.phase == Phase::unknown ||
                job->state.phase == Phase::completed) return Reason::conflict;
        }
    }
    if (m.kind == Kind::paste) {
        Frame write = m;
        write.kind = Kind::clipWrite;
        auto* lane = find(write, false);
        if (!lane || lane->high != m[F::writeQ]) return Reason::stale;
        write[F::q] = lane->high;
        auto* done = lookup(write, lane);
        Frame original;
        if (!done || done->state.phase != Phase::completed || now >= done->until ||
            decode(done->request.bytes, done->request.size, original) != Error::ok ||
            original[F::content] != m[F::content] || original[F::focus] != m[F::focus] ||
            original[F::g] != m[F::g] || original[F::p] != m[F::p]) return Reason::stale;
    }
    return Reason::ok;
}

Result Inbox::receive(const Frame& m, const Grant& grant, uint64_t now) {
    Packet packet;
    if (encode(m, packet) != Error::ok || incoming(link, m) != Error::ok) return reject(Reason::unsupported);
    const auto policy = rule(m.kind)->policy;
    if (policy == Policy::event || policy == Policy::sample) return reject(Reason::unsupported);
    auto* lane = find(m, false);
    if (auto* existing = lookup(m, lane)) {
        if (!same(*existing, packet)) return reject(Reason::conflict);
        if (now >= existing->until && existing->state.phase == Phase::received)
            existing->state = reject(Reason::expired);
        return existing->state;
    }
    const auto failure = check(m, grant, now);
    if (failure != Reason::ok) return reject(failure);
    const uint64_t high = lane ? lane->high : 0;
    if (m[F::q] <= high) return reject(Reason::stale);
    if ((policy == Policy::once || policy == Policy::terminal) && high) return reject(Reason::conflict);
    if (policy == Policy::ordered && m[F::q] != high + 1) return reject(Reason::gap);

    Entry* slot = m.kind == Kind::stop ? &stopEntry : m.kind == Kind::revoke ? &revokeEntry : nullptr;
    for (auto& entry : entries) {
        if (entry.lane && entry.state.phase == Phase::received && now >= entry.until)
            entry.state = reject(Reason::expired);
        if (policy == Policy::ordered && lane && entry.lane == lane && !terminal(entry.state.phase))
            return reject(Reason::busy);
        if (policy == Policy::latest && lane && entry.lane == lane &&
            (entry.state.phase == Phase::accepted || entry.state.phase == Phase::unknown))
            return reject(Reason::busy);
        if (!slot && (!entry.lane || (terminal(entry.state.phase) && now >= entry.until))) slot = &entry;
    }
    if (!slot || !(lane = find(m, true))) return reject(Reason::full);
    lane->high = m[F::q];
    slot->lane = lane;
    slot->q = m[F::q];
    slot->until = grant.until;
    slot->state = {Phase::received, Reason::ok};
    memcpy(slot->request.bytes, packet.bytes, packet.size);
    slot->request.size = packet.size;
    return {Phase::received, Reason::ok, true};
}

Result Inbox::claim(const Frame& m, const Grant& grant, uint64_t now) {
    auto* lane = find(m, false);
    auto* entry = lookup(m, lane);
    Packet packet;
    if (!entry || encode(m, packet) != Error::ok || !same(*entry, packet)) return reject(Reason::conflict);
    if (entry->state.phase != Phase::received) return entry->state;
    auto failure = check(m, grant, now);
    if (now >= entry->until) failure = Reason::expired;
    if (m[F::q] != lane->high) failure = Reason::stale;
    if (failure != Reason::ok) return entry->state = reject(failure);
    entry->state = {Phase::accepted, Reason::ok};
    return {Phase::accepted, Reason::ok, true};
}

Result Inbox::finish(const Frame& m, Phase phase, Reason why) {
    auto* entry = lookup(m, find(m, false));
    Packet packet;
    if (!entry || encode(m, packet) != Error::ok || !same(*entry, packet)) return reject(Reason::conflict);
    if (terminal(entry->state.phase)) return entry->state;
    if (!advances(entry->state.phase, phase) ||
        (entry->state.phase == Phase::received && phase != Phase::cancelled && phase != Phase::rejected) ||
        (phase != Phase::unknown && !terminal(phase)) ||
        encode(receipt(m, phase, why), packet) != Error::ok) return reject(Reason::conflict);
    return entry->state = {phase, why};
}

void Inbox::recover() {
    for (auto& entry : entries)
        if (entry.state.phase == Phase::accepted) entry.state = {Phase::unknown, Reason::unverified};
    if (stopEntry.state.phase == Phase::accepted) stopEntry.state = {Phase::unknown, Reason::unverified};
    if (revokeEntry.state.phase == Phase::accepted) revokeEntry.state = {Phase::unknown, Reason::unverified};
}

bool Inbox::sample(const Frame& m, const Grant& grant, uint64_t now) {
    Packet packet;
    if (encode(m, packet) != Error::ok || rule(m.kind)->policy != Policy::sample ||
        check(m, grant, now) != Reason::ok) return false;
    auto* lane = find(m, true);
    if (!lane || m[F::q] <= lane->high) return false;
    lane->high = m[F::q];
    return true;
}

bool Ticket::apply(const Link& link, const Frame& r) {
    Packet packet;
    if (!current || encode(r, packet) != Error::ok || incoming(link, r) != Error::ok || !matches(request, r) ||
        !advances(phase, Phase(r[F::phase]))) return false;
    phase = Phase(r[F::phase]);
    return true;
}
} // namespace odesk::wire
