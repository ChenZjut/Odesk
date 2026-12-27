#include "signaling/login.hpp"
#include <string.h>

namespace odesk::signaling {
namespace {
wire::Role role(devices::Origin origin) {
    if (origin == devices::Origin::web) return wire::Role::web;
    if (origin == devices::Origin::cli || origin == devices::Origin::mcp) return wire::Role::tool;
    return wire::Role::desktop;
}
} // namespace

bool Login::begin(const Claim& c, const Frame& host, const Frame& peer, Number now, Challenge& out) {
    using wire::F;
    stage = Stage::empty;
    out = {};
    const auto& d = c.visitor.device;
    if (!d.service.pin || !d.peer || !c.host || !c.channel || !c.credential || !c.attempt ||
        c.host == d.peer || d.service.pin == c.host || d.service.pin == d.peer ||
        d.direction != devices::Direction::incoming || d.service.realm > devices::Realm::lan ||
        (d.service.realm == devices::Realm::lan && d.actor == devices::Origin::web) ||
        d.actor > devices::Origin::portable || c.visit > Visit::limited_password ||
        (c.access != Access::control && c.access != Access::view) ||
        (c.session ? !c.generation || !c.permission : c.generation || c.permission) ||
        host[F::role] != unsigned(wire::Role::host) || host[F::source] != c.host_instance ||
        peer[F::source] != c.visitor.instance ||
        wire::negotiate(host, peer, role(d.actor), link) != wire::Error::ok ||
        (c.access == Access::control && !(link.caps & uint32_t(wire::Cap::control)))) return false;
    uint8_t random[32];
    if (!nonce(random)) return false;
    auto append = [&](const void* src, size_t n) {
        memcpy(out.bytes + out.length, src, n);
        out.length += n;
    };
    auto number = [&](Number value, unsigned width) {
        for (unsigned i = width; i; --i) out.bytes[out.length++] = uint8_t(value >> (8*(i-1)));
    };
    // Canonical public transcript. Domain tag, nonce, identities, scope, negotiated capabilities.
    append("OD-LOGIN-1", 10);
    append(random, 32);
    append(c.channel.bytes, 32);
    append(d.service.pin.bytes, 32);
    append(c.host.bytes, 32);
    append(d.peer.bytes, 32);
    number(unsigned(d.service.realm), 1); number(unsigned(d.actor), 1);
    number(unsigned(c.visit), 1); number(unsigned(c.access), 1);
    number(c.host_instance, 8); number(c.visitor.instance, 8);
    number(c.credential, 8); number(c.attempt, 8); number(c.session, 8);
    number(c.generation, 4); number(c.permission, 4);
    number(wire::MAJOR, 1); number(link.minor, 1); number(link.caps, 4);
    expected = c;
    challenge = out;
    began = now;
    stage = Stage::issued;
    return true;
}

bool Login::finish(const Proofs& p, Number now) {
    const auto previous = stage;
    stage = Stage::empty; // consume even on failure
    if (previous != Stage::issued || now < began || now - began >= 20000) return false;
    const auto& d = expected.visitor.device;
    auto matches = [&](const Fingerprint& pin, const Signature& signature) {
        return verify(pin.bytes, signature, challenge.bytes, challenge.length);
    };
    if ((d.service.realm != devices::Realm::lan && !matches(d.service.pin, p.service)) ||
        !matches(expected.host, p.host) || !matches(d.peer, p.client)) return false;
    checked = now;
    stage = Stage::authenticated;
    return true;
}

bool Login::consume(Number now, Claim& c, wire::Link& negotiated) {
    auto previous = stage;
    stage = Stage::empty;
    if (previous != Stage::authenticated || now < checked || now - began >= 20000) return false;
    c = expected;
    negotiated = link;
    return true;
}
} // namespace odesk::signaling
