#include "signaling/broker.hpp"

namespace odesk::signaling {
namespace {
using wire::F;
using wire::Kind;
using wire::Phase;
using wire::Reason;
Number after(Number now, Number delay) { return UINT64_MAX - now < delay ? UINT64_MAX : now + delay; }
Number earlier(Number a, Number b) { return a < b ? a : b; }
bool live(State state) { return state != State::idle && state != State::ended; }
bool admitted(State state) { return live(state) && state != State::joining && state != State::waiting; }
bool matches_ticket(const RecoveryTicket& x, const RecoveryTicket& y) {
    unsigned diff = 0;
    for (unsigned i = 0; i < sizeof(x.bytes); ++i) diff |= x.bytes[i] ^ y.bytes[i];
    return diff == 0;
}
bool valid(const wire::Link& link, const Frame& frame) {
    wire::Packet encoded;
    return wire::encode(frame, encoded) == wire::Error::ok && wire::incoming(link, frame) == wire::Error::ok;
}
Frame reject(const Frame& message, Reason why) {
    return wire::receipt(message, Phase::rejected, why);
}
Cause reason(devices::Status s) {
    switch (s) {
    case devices::Status::revoked: return Cause::revoked;
    case devices::Status::occupied: return Cause::busy;
    case devices::Status::full: return Cause::full;
    case devices::Status::stale: return Cause::stale;
    default: return Cause::denied;
    }
}
} // namespace

void Broker::emit(Step step, const Row& r, Cause cause) {
    if (observer) observer->observe(step, r.status.owner, cause, 0);
}

Broker::Row* Broker::lookup(Number handle) {
    if (handle) for (auto& r : rows) if (r.handle == handle) return &r;
    return nullptr;
}
bool Broker::advance(Number now) {
    if (now < clock) return false;
    clock = now;
    return true;
}
Broker::Row* Broker::current(Number handle, Number now) {
    if (!advance(now)) return nullptr;
    auto* r = lookup(handle);
    if (r) check(*r);
    return r;
}
Status Broker::status(Number handle, Number now) {
    auto* r = current(handle, now);
    return r ? r->status : Status{};
}
unsigned Broker::active() const {
    unsigned count = 0;
    for (const auto& r : rows) if (admitted(r.status.state)) ++count;
    return count;
}
void Broker::tick(Number now) {
    if (advance(now)) for (auto& r : rows) check(r);
}

Number Broker::issue(const Entry& entry, Number now) {
    const auto& d = entry.device;
    if (!advance(now) || !host_instance || !entry.uses || entry.join_until <= now ||
        entry.session_until <= now || !d.peer || !d.service.pin || d.service.realm > devices::Realm::lan ||
        d.direction != devices::Direction::incoming || d.actor > devices::Origin::portable ||
        entry.visit > Visit::limited_password || (entry.limit != Access::view && entry.limit != Access::control) ||
        (d.actor == devices::Origin::wall && entry.limit != Access::view) ||
        (d.actor == devices::Origin::portable && entry.visit != Visit::portable) ||
        ((entry.visit == Visit::portable) != (entry.presence != 0)) ||
        (entry.presence && (entry.uses != 1 || entry.session_until > after(now,900000))) ||
        (d.service.realm == devices::Realm::lan && (entry.central || d.actor == devices::Origin::web)) ||
        ((entry.visit == Visit::invitation || entry.visit == Visit::pairing) && entry.uses != 1) ||
        serial == UINT64_MAX) return 0;
    const auto* record = directory.find(d);
    if (record && record->revoked) return 0;
    tick(now);
    Row* free = nullptr;
    for (auto& r : rows) {
        if (!live(r.status.state) && (!r.entry.uses || now >= r.entry.join_until ||
                                      now >= r.entry.session_until)) {
            if (!free) free = &r;
        } else if (r.entry.device == d && r.entry.visit == entry.visit) return 0;
    }
    if (!free) return 0;
    *free = {};
    free->credential = ++serial;
    free->entry = entry;
    if (entry.presence) free->presence_until = after(now,6000);
    return free->credential;
}

// Trusted local supervision only. An expired instance cannot renew itself.
bool Broker::portable_present(Number credential, Number instance, Number now) {
    if (!instance || !advance(now)) return false;
    tick(now);
    for (auto& r : rows) {
        if (r.credential != credential || r.entry.presence != instance || now >= r.presence_until ||
            now >= r.entry.session_until || r.status.state == State::ended ||
            (!live(r.status.state) && (!r.entry.uses || now >= r.entry.join_until))) continue;
        r.presence_until = after(now,6000);
        return true;
    }
    return false;
}
void Broker::unplug(Number instance) {
    if (!instance) return;
    for (auto& r : rows) if (r.entry.presence == instance) {
        r.entry.uses = r.presence_until = 0;
        close(r,Cause::revoked);
    }
}

Number Broker::login(Login& proof, Number now) {
    Claim c{};
    wire::Link link{};
    if (!advance(now) || !proof.consume(now, c, link) || c.session ||
        c.host != directory.owner().installation || c.host_instance != host_instance ||
        serial == UINT64_MAX) return 0;
    tick(now);
    Row* found = nullptr;
    for (auto& r : rows) {
        if (r.credential == c.credential) found = &r;
        if (live(r.status.state) && r.entry.device == c.visitor.device) return 0;
    }
    if (!found) return 0;
    auto& r = *found;
    const auto entry = r.entry;
    const auto* record = directory.find(entry.device);
    if ((record && record->revoked) || entry.device != c.visitor.device || c.visit != entry.visit ||
        c.access > entry.limit || c.attempt <= r.high || !entry.uses ||
        now >= entry.join_until || now >= entry.session_until) return 0;
    const auto presence_until = r.presence_until;
    if (entry.presence && now >= presence_until) return 0;
    r = {};
    r.presence_until = presence_until;
    r.entry = entry;
    r.credential = c.credential;
    r.claim = c;
    r.media_channel = c.channel;
    r.last_proof = now;
    r.link = link;
    r.high = c.attempt;
    r.handle = ++serial;
    r.started = now;
    auto& s = r.status;
    s.state = State::joining;
    s.owner.attempt = c.attempt;
    s.online = true;
    s.deadline = earlier(entry.join_until, after(now, 20000));
    emit(Step::attempt, r);
    return r.handle;
}

bool Broker::allow_card(devices::Device source) {
    Rate* free = nullptr;
    for (auto& rate : limits) {
        if (clock >= rate.until) free = &rate;
        else if (rate.source == source) {
            if (rate.count >= 3) return false;
            ++rate.count;
            return true;
        }
    }
    if (!free) return false;
    *free = {source, after(clock, 10000), 1};
    return true;
}
void Broker::request(Row& r) {
    const auto surface = local.surface();
    if (!surface.desktop || !surface.display || !surface.can_stop || !surface.can_publish ||
        (r.claim.access == Access::control && !surface.can_input)) {
        close(r, Cause::denied);
        return;
    }
    r.desktop = surface.desktop;
    r.requested_display = surface.display;
    r.before_login = surface.before_login;
    devices::Request visit{r.claim.visitor, r.entry.visit, r.claim.access, r.handle,
                           r.entry.session_until, surface.before_login, surface.local_ui && surface.protected_prompt};
    auto response = directory.request(visit, clock, r.token);
    if (response == devices::Status::ok) { accept(r, r.claim.access); return; }
    if (response != devices::Status::needs_owner) { close(r, reason(response)); return; }
    if (!allow_card(r.entry.device)) { close(r, Cause::busy); return; }
    auto& s = r.status;
    s.state = State::waiting;
    s.hint = Hint::ask_owner;
    s.deadline = earlier(earlier(r.entry.join_until, r.entry.session_until), after(clock, 60000));
    r.prompted = local.prompt({r.handle, r.desktop, s.deadline, visit.from, visit.requested, visit.visit});
    if (!r.prompted) close(r, Cause::notice_failed);
}

bool Broker::decide(Number handle, Number desktop, Access choice, Number now) {
    auto* r = current(handle, now);
    if (!r || r->status.state != State::waiting || desktop != r->desktop || !r->prompted) return false;
    auto decision = directory.approve(r->token, choice, now);
    if (decision != devices::Status::ok) { close(*r, reason(decision)); return false; }
    accept(*r, choice);
    return admitted(r->status.state);
}

void Broker::lease(Row& r) {
    r.lease = r.entry.central ? earlier(r.entry.session_until, after(clock, 30000)) : r.entry.session_until;
    r.renew_at = r.entry.central ? after(clock, 10000) : UINT64_MAX;
}

void Broker::accept(Row& r, Access access) {
    const auto surface = local.surface();
    if (serial == UINT64_MAX || !r.entry.uses || !directory.permits(r.token, access, clock) ||
        !surface.can_stop || !surface.can_publish || surface.display != r.requested_display ||
        surface.desktop != r.desktop ||
        surface.before_login != r.before_login || (access == Access::control && !surface.can_input)) {
        close(r, Cause::denied);
        return;
    }
    if (r.prompted) { r.prompted = false; local.dismiss(r.handle); }
    auto& s = r.status;
    Owner owner{r.claim.attempt, ++serial, 1, 1, surface.display};
    if (!local.attach(owner, access)) { close(r, Cause::notice_failed); return; }
    r.attached = true;
    r.notice = owner;
    s.owner = owner;
    s.access = access;
    if (!local.attached(owner)) { close(r, Cause::notice_failed); return; }
    --r.entry.uses;
    lease(r);
    s.state = State::connecting;
    s.hint = Hint::quiet;
    s.deadline = earlier(after(clock, 20000), after(r.started, 100000));
    r.started = clock;
    emit(Step::admitted, r);
    r.opened = transport.open(owner);
    if (!r.opened) close(r, Cause::transport_failed);
}

void Broker::freeze(Row& r) {
    r.frame = r.input = r.sent = false;
    if (!r.opened) return;
    r.opened = false;
    local.release_inputs(r.status.owner);
    transport.close(r.status.owner);
}
void Broker::close(Row& r, Cause cause) {
    auto& s = r.status;
    if (!live(s.state)) return;
    r.ticket = {};
    r.ticket_live = false;
    if (r.entry.presence || r.entry.visit == Visit::pairing || r.entry.visit == Visit::invitation)
        r.entry.uses = 0;
    s.state = State::ended;
    s.access = Access::none;
    s.online = false;
    s.cause = cause;
    s.deadline = 0;
    s.hint = cause == Cause::timeout || cause == Cause::network || cause == Cause::transport_failed
        ? Hint::retry_manually : Hint::stopped;
    directory.retire(r.token);
    freeze(r);
    if (r.prompted) { r.prompted = false; local.dismiss(r.handle); }
    if (r.attached) { r.attached = false; local.detach(r.notice); }
    emit(Step::stopped, r, cause);
}
bool Broker::cancel(Number handle) {
    auto* r = lookup(handle);
    if (!r || !live(r->status.state)) return false;
    close(*r, Cause::cancelled);
    return true;
}
void Broker::stop_all() {
    for (auto& r : rows) {
        r.entry.uses = 0;
        close(r, Cause::local_stop);
    }
}
bool Broker::revoke(devices::Device key) {
    // Even if persisting a new tombstone fails, never leave a live stream behind.
    bool saved = directory.revoke(key);
    for (auto& r : rows) if (r.entry.device == key) {
        r.entry.uses = 0;
        close(r, Cause::revoked);
    }
    return saved;
}

void Broker::check(Row& r) {
    if (r.entry.presence && clock >= r.presence_until) {
        r.entry.uses = 0;
        close(r,Cause::expired);
        return;
    }
    auto& s = r.status;
    if (!live(s.state)) return;
    const auto* record = directory.find(r.entry.device);
    if (record && record->revoked) { close(r, Cause::revoked); return; }
    if (clock >= r.entry.session_until || (admitted(s.state) && clock >= r.lease)) {
        close(r, Cause::expired); return;
    }
    if (r.switch_end && clock >= r.switch_end) r.switch_end = r.proof_until = 0;
    if (!r.stable_at && r.recovery_end && clock >= r.recovery_end) { close(r, Cause::timeout); return; }
    if (s.deadline && clock >= s.deadline) {
        if (s.state == State::connecting && r.frame && !r.recovery_end) {
            s.state = State::viewing; // no input until an explicit control retry
            s.access = Access::view;
            s.deadline = 0;
            s.hint = Hint::retry_manually;
        } else { close(r, Cause::timeout); return; }
    }
    if (s.state == State::joining) {
        if (clock - r.started >= 5000) s.hint = Hint::waiting;
        return;
    }
    const auto surface = local.surface();
    if (surface.desktop != r.desktop || surface.before_login != r.before_login ||
        !surface.can_stop || !surface.can_publish ||
        (s.access == Access::control && !surface.can_input)) { close(r, Cause::denied); return; }
    if (s.state == State::waiting) {
        if (surface.display != r.requested_display) { close(r, Cause::stale); return; }
        if (!surface.local_ui || !surface.protected_prompt || !directory.pending(r.token, clock))
            close(r, Cause::denied);
        return;
    }
    if (!directory.permits(r.token, s.access, clock)) { close(r, Cause::revoked); return; }
    if (surface.display != s.owner.display) { close(r, Cause::stale); return; }
    if (!r.attached || !local.attached(r.notice))
        close(r, Cause::notice_failed);
}

void Broker::progress(Row& r) {
    auto& s = r.status;
    if (!r.frame || (s.access == Access::control && !r.input)) return;
    s.state = s.access == Access::view ? State::viewing : State::ready;
    s.hint = Hint::quiet;
    s.deadline = 0;
    if (r.recovery_end) r.stable_at = after(clock, 10000);
    if (!r.success) { r.success = true; local.record_success(s.owner); }
}
bool Broker::publish(Number handle, Owner owner, Number now) {
    auto* r = current(handle, now);
    if (!r || !r->opened || r->status.owner != owner || !admitted(r->status.state)) return false;
    if (!local.publish(owner)) return false;
    r->sent = true;
    return true;
}
bool Broker::presented(Number handle, Owner owner, Number now) {
    auto* r = current(handle, now);
    if (!r || !r->sent || r->frame || r->status.owner != owner || r->status.state != State::connecting)
        return false;
    r->frame = true;
    emit(Step::presented, *r);
    progress(*r);
    return true;
}
bool Broker::input_ready(Number handle, Owner owner, Number now) {
    auto* r = current(handle, now);
    if (!r || !r->opened || r->input || r->status.owner != owner ||
        r->status.access != Access::control || r->status.state != State::connecting) return false;
    r->input = true;
    emit(Step::input_ready, *r);
    progress(*r);
    return true;
}

Frame Broker::join(Row& r, const Frame& m) {
    if (m[F::a] != r.high || m[F::control] != unsigned(r.claim.access == Access::control) ||
        (r.join_q && r.join_q != m[F::q])) return reject(m, Reason::conflict);
    if (r.status.state == State::joining) {
        r.join_q = m[F::q];
        request(r);
    }
    if (admitted(r.status.state)) return wire::receipt(m, Phase::completed);
    if (r.status.state == State::waiting) return wire::receipt(m, Phase::received);
    if (r.status.cause == Cause::cancelled) return wire::receipt(m, Phase::cancelled);
    switch (r.status.cause) {
    case Cause::expired: case Cause::timeout: return reject(m, Reason::expired);
    case Cause::busy: case Cause::full: return reject(m, Reason::busy);
    default: return reject(m, Reason::denied);
    }
}
Frame Broker::key(Row& r, const Frame& m) {
    // Only retain the last ordered acknowledgement. Old operations never run again.
    auto q = m[F::q];
    if (q < r.last_q || (q == r.last_q && r.first_key_after_loss)) return reject(m, Reason::stale);
    if (q == r.last_q) {
        if (m[F::key] != r.last_key || m[F::down] != r.last_down) return reject(m, Reason::conflict);
    } else {
        // The controller retires all unacknowledged keys on channel replacement.
        // Only the first fresh Q may skip the lost suffix of the previous G.
        if (!r.first_key_after_loss && q != r.last_q+1) return reject(m, Reason::gap);
        r.first_key_after_loss = false;
        r.last_q = q;
        r.last_key = uint16_t(m[F::key]);
        r.last_down = m[F::down] != 0;
        r.executed = r.opened && r.status.state == State::ready && r.status.access == Access::control &&
            local.key(r.status.owner, r.last_key, r.last_down);
    }
    return r.executed ? wire::receipt(m, Phase::completed) : reject(m, Reason::denied);
}
Frame Broker::receive(Number handle, const Frame& m, Number now) {
    auto* r = current(handle, now);
    if (!r || !valid(r->link, m)) return {};
    const auto& s = r->status;
    if (m.kind == Kind::receipt && s.state == State::ended && s.cause == Cause::revoked &&
        m[F::phase] == unsigned(Phase::completed) && wire::matches(termination(handle), m)) {
        r->revoke_confirmed = true;
        return {};
    }
    if (m.kind == Kind::cancel) {
        if (m[F::a] != r->high) return reject(m, Reason::stale);
        close(*r, Cause::cancelled);
        return wire::receipt(m, Phase::completed);
    }
    if (m.kind == Kind::join) return join(*r, m);
    if (m.kind != Kind::stop && m.kind != Kind::key) return {};
    if (!s.owner.session || m[F::s] != s.owner.session || m[F::g] != s.owner.generation ||
        m[F::p] != s.owner.permission) return reject(m, Reason::stale);
    if (m.kind == Kind::stop) {
        close(*r, Cause::remote_close);
        return wire::receipt(m, Phase::completed);
    }
    if (!r->opened) return reject(m, Reason::denied);
    return key(*r, m);
}
Frame Broker::termination(Number handle) const {
    if (!handle) return {};
    for (const auto& r : rows) {
        const auto& s = r.status;
        if (r.handle != handle || s.state != State::ended || r.revoke_confirmed) continue;
        const auto& owner = s.owner;
        if (!owner.session) {
            if (!r.join_q) return {};
            Frame join{Kind::join, r.link.minor};
            join[F::source] = r.link.remote; join[F::target] = r.link.local;
            join[F::a] = owner.attempt; join[F::q] = r.join_q;
            if (s.cause == Cause::cancelled) return wire::receipt(join, Phase::cancelled);
            return reject(join, s.cause == Cause::timeout ? Reason::expired : Reason::denied);
        }
        Frame m{s.cause == Cause::revoked ? Kind::revoke : Kind::closed, r.link.minor};
        m[F::source] = r.link.local; m[F::target] = r.link.remote;
        m[F::s] = owner.session; m[F::g] = owner.generation; m[F::p] = owner.permission;
        if (m.kind == Kind::revoke) m[F::q] = 1;
        else {
            m[F::a] = owner.attempt; m[F::d] = owner.display;
            m[F::layout] = m[F::stream] = 1;
        }
        return m;
    }
    return {};
}
Frame Broker::admission(Number handle, Number now) {
    auto* r = current(handle, now);
    if (!r || !r->opened || !admitted(r->status.state)) return {};
    auto owner = r->status.owner;
    Frame m{Kind::admit, r->link.minor};
    m[F::source] = r->link.local; m[F::target] = r->link.remote;
    m[F::a] = owner.attempt; m[F::s] = owner.session;
    m[F::g] = owner.generation; m[F::p] = owner.permission;
    m[F::d] = owner.display; m[F::layout] = m[F::stream] = 1;
    m[F::control] = r->status.access == Access::control;
    return m;
}

bool Broker::issue_ticket(Number handle, Owner owner, Number now, RecoveryTicket& out) {
    out = {};
    auto* r = current(handle,now);
    if (!r || r->entry.device.actor != devices::Origin::web || r->status.owner != owner ||
        (r->entry.visit != Visit::ordinary && r->entry.visit != Visit::pairing) ||
        (r->status.state != State::viewing && r->status.state != State::ready) ||
        !r->status.online || r->ticket_live || !nonce(out.bytes)) return false;
    r->ticket = out;
    r->ticket_live = true;
    return true;
}

// A ready session may outlive its old recovery deadline. Charge an outage from
// its first evidence, not when a later transport callback confirmed it.
void Broker::end_stability(Row& r, Number first_loss) {
    if (r.stable_at && first_loss >= r.stable_at) {
        r.retries = 0;
        r.recovery_end = 0;
    }
    r.stable_at = 0;
}

bool Broker::disconnected(Number handle, Owner owner, bool signaling_only, Number now,
                          Number first_loss) {
    auto* r = current(handle, now);
    if (!r || owner != r->status.owner || !live(r->status.state)) return false;
    auto& s = r->status;
    if (signaling_only && r->entry.device.service.realm == devices::Realm::lan) return false;
    if (!admitted(s.state)) { close(*r, Cause::network); return true; }
    if (signaling_only) {
        if (!s.online) return false;
        s.online = false;
        r->switch_end = r->proof_until = 0;
        r->signal_lost = now;
        r->signal_at = after(now, 1000);
        r->signal_tries = 0;
        return true;
    }
    if (s.state == State::recovering) return false;
    // Pairing never doubles as a reconnect credential. A tab needs a separately
    // issued ticket and must still sign a fresh challenge on the replacement link.
    if (r->entry.device.actor == devices::Origin::web ? !r->ticket_live :
        r->entry.visit != Visit::ordinary) { close(*r, Cause::network); return true; }
    if (first_loss == UINT64_MAX) first_loss = now;
    if (first_loss > now) return false;
    end_stability(*r, first_loss);
    if (r->retries >= 4) { close(*r, Cause::network); return true; }
    const Number limit = after(first_loss, 45000);
    r->recovery_end = r->recovery_end ? earlier(r->recovery_end, limit) : limit;
    if (now >= r->recovery_end) { close(*r, Cause::timeout); return true; }
    s.state = State::recovering;
    r->switch_end = r->proof_until = 0;
    s.online = false;
    s.deadline = earlier(r->recovery_end, r->lease);
    s.hint = Hint::waiting;
    r->lost = now;
    r->retry_at = now;
    freeze(*r);
    emit(Step::network_lost, *r, Cause::network);
    return true;
}

bool Broker::migrate(Number handle, Owner owner, Number now) {
    auto* r = current(handle,now);
    if (!r || r->status.owner != owner || !r->status.online ||
        (r->status.state != State::ready && r->status.state != State::viewing) ||
        !devices::desktop(r->entry.device.actor) || r->entry.visit != Visit::ordinary ||
        r->entry.device.service.realm == devices::Realm::lan ||
        r->switch_end || r->proof_until > now) return false;
    r->lost = now;
    r->switch_end = earlier(after(now,8000),r->lease);
    r->proof_until = 0;
    return true;
}

bool Broker::resume(Number handle, Login& proof, Number now, const RecoveryTicket* ticket) {
    auto* r = current(handle, now);
    Claim c{};
    wire::Link next{};
    if (!proof.consume(now, c, next) || !r || !admitted(r->status.state)) return false;
    auto& s = r->status;
    auto& o = s.owner;
    const auto& old = r->claim;
    const bool replace = s.state == State::recovering || r->switch_end;
    const bool web_replace = replace && r->entry.device.actor == devices::Origin::web;
    if (web_replace ? (!ticket || !r->ticket_live || !matches_ticket(*ticket,r->ticket)) :
                      ticket != nullptr) return false;
    if (c.host != old.host || c.host_instance != old.host_instance ||
        c.channel == old.channel || c.channel == r->media_channel ||
        c.visitor.device != old.visitor.device || c.visitor.instance != old.visitor.instance ||
        c.visit != old.visit || c.credential != r->credential || c.access != s.access ||
        c.attempt != o.attempt || c.session != o.session || c.generation != o.generation ||
        c.permission != o.permission || next.minor != r->link.minor || next.caps != r->link.caps ||
        proof.began < (replace ? r->lost : r->signal_lost) || proof.began < r->last_proof ||
        now >= r->proof_until || proof.began < r->proof_due) return false;
    r->switch_end = r->proof_until = 0;
    r->claim = c;
    r->last_proof = now;
    s.online = true;
    lease(*r);
    emit(Step::signaling_ready, *r);
    if (!replace) return true;
    r->ticket_live = false;
    r->ticket = {};
    if (o.generation == UINT32_MAX) { close(*r, Cause::expired); return false; }
    freeze(*r);
    ++o.generation;
    r->media_channel = c.channel;
    r->first_key_after_loss = true;
    s.state = State::connecting;
    end_stability(*r, now);
    s.deadline = after(now,20000);
    if (r->recovery_end) s.deadline = earlier(s.deadline,r->recovery_end);
    r->started = now;
    r->checked = false;
    r->opened = transport.open(o);
    if (!r->opened) { close(*r, Cause::transport_failed); return false; }
    emit(Step::resumed, *r);
    return true;
}
bool Broker::retry_failed(Number handle, Owner o, Number started, Number now) {
    auto* r = current(handle, now);
    if (!r || o != r->status.owner ||
        !r->proof_until || started != r->proof_due) return false;
    if (r->switch_end) {
        r->switch_end = r->proof_until = 0;
        return true;
    }
    if (r->status.state != State::recovering) return false;
    const Number ended = earlier(now, r->proof_until);
    r->proof_until = 0;
    if (r->retries >= 4) close(*r, Cause::network);
    else {
        const auto delay = Number(1000) << (r->retries - 1);
        const Number jitter = (r->claim.channel.bytes[r->retries] + r->handle) % 101;
        r->retry_at = after(ended, delay + jitter);
    }
    return true;
}
Action Broker::poll(Number handle, Number now, bool available) {
    auto* r = current(handle, now);
    if (!r || !live(r->status.state)) return Action::none;
    const auto& s = r->status;
    if (s.state == State::joining && now - r->started >= 10000 && !r->queried) {
        r->queried = true;
        return Action::query;
    }
    if (!admitted(s.state)) return Action::none;
    auto prove = [&](Action action, Number limit) {
        r->proof_due = now;
        r->proof_until = earlier(limit, r->lease);
        return action;
    };
    if (r->switch_end) {
        if (!available) r->switch_end = r->proof_until = 0;
        else if (!r->proof_until) return prove(Action::reconnect,r->switch_end);
        return Action::none;
    }
    if (s.state == State::recovering) {
        if (r->proof_until && (!available || now >= r->proof_until))
            retry_failed(handle, s.owner, r->proof_due, now);
        if (!live(s.state)) return Action::none;
        if (!available || now < r->retry_at) return Action::none;
        if (r->retries >= 4) { close(*r, Cause::network); return Action::none; }
        ++r->retries;
        r->retry_at = after(now, 8000);
        return prove(Action::reconnect, earlier(r->retry_at, r->recovery_end));
    }
    if (!s.online && available && now >= r->signal_at) {
        const unsigned n = ++r->signal_tries;
        const Number jitter = r->claim.channel.bytes[n % 32] % 101;
        r->signal_at = after(now, n < 4 ? (Number(1000) << n) + jitter : 30000 - jitter);
        return prove(Action::relogin, r->signal_at);
    }
    if (s.online && available && now >= r->renew_at) {
        r->renew_at = after(now, 10000);
        return prove(Action::renew, r->renew_at);
    }
    if (s.state == State::connecting && !r->checked && now - r->started >= 5000) {
        r->checked = true;
        return r->frame ? Action::check_input : Action::request_frame;
    }
    return Action::none;
}
} // namespace odesk::signaling
