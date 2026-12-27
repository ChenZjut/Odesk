#pragma once
#include <stdint.h>
#include <stddef.h>

namespace odesk::devices {
enum class Realm : uint8_t { builtin, hosted, lan };
enum class Origin : uint8_t { windows, mac, linux, web, cli, mcp, wall, portable };
enum class Direction : uint8_t { outgoing, incoming };
enum class Network : uint8_t { both, id_only, ip_only };
enum class Route : uint8_t { blocked, direct_only, automatic, relay_only };

struct Fingerprint {
    uint8_t bytes[32]{};
    bool operator==(const Fingerprint&) const = default;
    explicit operator bool() const { return *this != Fingerprint{}; }
};
bool fingerprint(const char* hex, Fingerprint& out);

// The installation or LAN authority is pinned outside DNS and never inferred
// from an address. For LAN the pin identifies the independent local domain.
struct Service {
    Realm realm;
    Fingerprint pin;
    bool operator==(const Service&) const = default;
};
struct Target {
    Service service;
    char host[254]{};  // normalized ID, ASCII DNS name or IP literal without brackets
    uint16_t port = 0;
    bool operator==(const Target&) const = default;
};
bool parse(Service service, const char* input, Target& out, uint16_t default_port = 52888);
bool canonical(const Target&);
Route route(const Target&, Origin, Network, bool force_relay = false);
bool desktop(Origin);
} // namespace odesk::devices
