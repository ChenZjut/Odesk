#pragma once

#include "wire/schema.hpp"
#include <stddef.h>

namespace odesk::wire {
constexpr size_t Header = 7;
constexpr size_t MaxFrame = MAX_PAYLOAD + 256;
using F = Field;

struct Frame {
    Kind kind{};
    uint8_t minor = 0;
    uint64_t values[static_cast<unsigned>(F::count)]{};
    // Views are borrowed until the caller releases the input packet.
    const uint8_t* data = nullptr;
    size_t size = 0;
    uint64_t& operator[](F f) { return values[static_cast<unsigned>(f)]; }
    uint64_t operator[](F f) const { return values[static_cast<unsigned>(f)]; }
};
struct Packet {
    uint8_t bytes[MaxFrame];
    size_t size = 0;
};

enum class Error {
    ok, malformed, legacy, unknownKind, requiredField, upgradeLocal, upgradePeer,
    localCapability, peerCapability, wrongPeer, wrongVersion, unsupported
};
struct Link {
    uint64_t local = 0, remote = 0;
    Role peer{};
    uint8_t minor = 0;
    uint32_t caps = 0;
};

const Rule* rule(Kind kind);
bool has(const Rule& spec, F f);
Error encode(const Frame&, Packet&);
Error decode(const uint8_t*, size_t, Frame&);
Frame hello(Role role, uint64_t source, uint64_t target, uint8_t ceiling = MINOR);
Error negotiate(const Frame& local, const Frame& remote, Role expected, Link&);
Error incoming(const Link&, const Frame&);
Frame receipt(const Frame&, Phase, Reason = Reason::ok);
bool matches(const Frame& request, const Frame& reply);
bool terminal(Phase);
bool advances(Phase from, Phase to);
} // namespace odesk::wire
