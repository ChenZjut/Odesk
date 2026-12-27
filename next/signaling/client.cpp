#include "signaling/client.hpp"

namespace odesk::signaling {
using wire::F;
using wire::Kind;
using wire::Phase;
Frame Client::begin(Login& proof, const devices::Target& target, devices::Network network,
                    devices::Review review, Number now, Number utc) {
    if (view.state != State::idle && view.state != State::ended) return {};
    Claim c{};
    wire::Link host{};
    if (!proof.consume(now, c, host) || c.session || c.attempt <= view.owner.attempt ||
        c.visitor.device.actor != directory.owner().app ||
        c.visitor.device.peer != directory.owner().installation) return {};
    devices::Device remote{c.visitor.device.service, c.host, c.visitor.device.actor,
                           devices::Direction::outgoing};
    const auto* known = directory.find(remote);
    if (c.access == Access::control && ((known && known->intent.view_only) ||
        remote.actor == devices::Origin::wall)) return {};
    auto bound = directory.bind(target, {remote, c.host_instance}, network, c.visit, review, utc, binding, now);
    if (bound != devices::Status::ok && bound != devices::Status::temporary) return {};
    claim = c;
    link = {host.remote, host.local, wire::Role::host, host.minor, host.caps};
    Frame m{Kind::join, link.minor};
    m[F::source] = link.local; m[F::target] = link.remote;
    m[F::a] = c.attempt; m[F::q] = 1; m[F::control] = c.access == Access::control;
    join = {m};
    withdrawn = 0;
    view = {};
    view.owner.attempt = c.attempt;
    view.online = true;
    view.state = State::joining;
    return m;
}
bool Client::commit_history(Number utc) {
    return (view.state == State::viewing || view.state == State::ready) && directory.record(binding, utc);
}
void Client::ended(Cause cause) {
    join.supersede();
    directory.release(binding);
    binding = {};
    view.state = State::ended;
    view.cause = cause;
    view.hint = Hint::stopped;
    view.access = Access::none;
    view.deadline = 0;
    view.online = frame = input = replacement = false;
}
Frame Client::cancel() {
    if (view.state == State::idle || view.state == State::ended) return {};
    Frame m{Kind::cancel, link.minor};
    m[F::source] = link.local; m[F::target] = link.remote;
    m[F::a] = view.owner.attempt; m[F::q] = 1;
    ended(Cause::cancelled);
    return m;
}
Frame Client::revoke(const Frame& m, Number authenticated_attempt) {
    wire::Packet bytes;
    if (m.kind != Kind::revoke || wire::encode(m, bytes) != wire::Error::ok ||
        wire::incoming(link, m) != wire::Error::ok) return {};
    if (view.state == State::joining || view.state == State::waiting) {
        // The signed-in channel is scoped to this A. No access was ever enabled.
        if (authenticated_attempt != view.owner.attempt) return {};
        withdrawn = m[F::s];
        ended(Cause::revoked);
    }
    if (withdrawn != m[F::s] && (!view.owner.session || view.owner.session != m[F::s] ||
        view.owner.permission != m[F::p])) return {};
    if (view.state != State::ended) ended(Cause::revoked);
    return wire::receipt(m, Phase::completed);
}
bool Client::receive(const Frame& m) {
    wire::Packet packet;
    if (view.state == State::idle || view.state == State::ended ||
        wire::encode(m, packet) != wire::Error::ok || wire::incoming(link, m) != wire::Error::ok)
        return false;
    auto& o = view.owner;
    if (m.kind == Kind::receipt) {
        if (o.session || !join.apply(link, m)) return false;
        if (join.phase == Phase::rejected) ended(Cause::denied);
        else if (join.phase == Phase::cancelled) ended(Cause::cancelled);
        else if (join.phase == Phase::received) {
            view.state = State::waiting;
            view.hint = Hint::ask_owner;
        }
        return true;
    }
    if (m.kind == Kind::revoke) return revoke(m).kind == Kind::receipt;
    if (m[F::a] != o.attempt || m[F::layout] != 1 || m[F::stream] != 1) return false;
    Owner next{m[F::a], m[F::s], m[F::g], m[F::p], m[F::d]};
    if (m.kind == Kind::admit) {
        if (m[F::control] > join.request[F::control]) return false;
        if (binding.serial && !directory.current(binding)) { ended(Cause::stale); return false; }
        if (view.state == State::recovering) {
            if (!replacement || next.session != o.session || next.generation != o.generation+1 ||
                next.permission != o.permission || next.display != o.display ||
                (view.access == Access::view && m[F::control])) return false;
        } else if (o.session || next.generation != 1) return false;
        replacement = false;
        view.deadline = 0;
        o = next;
        view.access = m[F::control] ? Access::control : Access::view;
        view.state = State::connecting;
        view.hint = Hint::quiet;
        view.online = true;
        return true;
    }
    if (!o.session || o != next) return false;
    if (m.kind == Kind::closed) { ended(Cause::remote_close); return true; }
    if (m.kind != Kind::inputReady || view.state != State::connecting ||
        view.access != Access::control || input) return false;
    input = true;
    progress();
    return true;
}
bool Client::lost(Owner owner, Number now, Number first_loss) {
    if (!owner.session || owner != view.owner || view.state == State::ended ||
        view.state == State::recovering) return false;
    if (first_loss == UINT64_MAX) first_loss = now;
    if (first_loss > now) return false;
    if (claim.visit != devices::Visit::ordinary &&
        !(claim.visit == devices::Visit::pairing && claim.visitor.device.actor == devices::Origin::web)) {
        ended(Cause::network);
        return true;
    }
    lost_at = now;
    view.deadline = first_loss > UINT64_MAX-45000 ? UINT64_MAX : first_loss+45000;
    if (now >= view.deadline) { ended(Cause::timeout); return true; }
    view.state = State::recovering;
    view.hint = Hint::waiting;
    view.online = input = frame = replacement = false;
    return true;
}
bool Client::resume(Login& proof, Number now) {
    Claim c{};
    wire::Link next{};
    const bool verified = proof.consume(now,c,next);
    if (view.state != State::recovering || replacement) return false;
    if (now >= view.deadline) { ended(Cause::timeout); return false; }
    if (binding.serial && !directory.current(binding)) { ended(Cause::stale); return false; }
    const auto& o = view.owner;
    if (!verified || proof.began < lost_at || c.channel == claim.channel ||
        c.visitor.device != claim.visitor.device || c.visitor.instance != claim.visitor.instance ||
        c.host != claim.host || c.host_instance != claim.host_instance || c.visit != claim.visit ||
        c.credential != claim.credential || c.access != view.access || c.attempt != o.attempt ||
        c.session != o.session || c.generation != o.generation || c.generation == UINT32_MAX ||
        c.permission != o.permission || next.minor != link.minor || next.caps != link.caps) return false;
    claim = c;
    replacement = true;
    return true;
}
bool Client::presented(Owner owner) {
    if (view.state != State::connecting || owner != view.owner || frame) return false;
    frame = true;
    progress();
    return true;
}
void Client::progress() {
    if (!frame) return;
    if (view.access == Access::view) view.state = State::viewing;
    else if (input) view.state = State::ready;
}
} // namespace odesk::signaling
