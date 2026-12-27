#pragma once

#include "wire/protocol.hpp"

namespace odesk::wire {
// Supplied by the authenticated session/host, never inferred from the request.
// 'until' is an exclusive local monotonic deadline in milliseconds.
struct Grant {
    uint64_t until, attempt, session, display, task, focus, content, binding;
    uint32_t generation, permission, layout, stream, route, rights;
};

struct Result {
    Phase phase;
    Reason reason;
    bool fresh = false;
};

// One serialized owner per authenticated direction. Objects and counters do not
// transfer between identities. A fresh connection must not forget active claims.
class Inbox {
public:
    explicit Inbox(Link channel) : link(channel) {}
    Result receive(const Frame&, const Grant&, uint64_t now);
    // Only a fresh accepted result from this call authorizes one invocation.
    Result claim(const Frame&, const Grant&, uint64_t now);
    Result finish(const Frame&, Phase result, Reason why = Reason::ok);
    // Simulate recovery with the retained ledger. If the ledger was lost,
    // invalidate the old link instead of instantiating an empty one for it.
    void recover();
    bool sample(const Frame&, const Grant&, uint64_t now);

private:
    struct Lane {
        Kind kind{};
        uint64_t session = 0, object = 0, high = 0;
    };
    struct Entry {
        Lane* lane = nullptr;
        uint64_t q = 0, until = 0;
        Result state{};
        Packet request{};
    };
    // Bounded 03B reference implementation. Reserve separate stop capacity.
    Lane lanes[48]{}, stopLane{}, revokeLane{};
    Entry entries[16]{}, stopEntry{}, revokeEntry{};
    const Link link;
    Lane* find(const Frame&, bool create);
    Entry* lookup(const Frame&, Lane*);
    Reason check(const Frame&, const Grant&, uint64_t now);
    bool stopped(const Frame&);
    static bool same(const Entry&, const Packet&);
public:
    Inbox(const Inbox&) = delete;
    Inbox& operator=(const Inbox&) = delete;
};

// The caller owns the current intent per object. No retransmit on timeout.
struct Ticket {
    Frame request;
    Phase phase{};
    bool current = true;
    bool apply(const Link&, const Frame& response);
    void supersede() { current = false; }
    void timeout() { if (!terminal(phase)) phase = Phase::unknown; }
};
} // namespace odesk::wire
