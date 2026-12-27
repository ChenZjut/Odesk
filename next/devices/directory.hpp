#pragma once

#include "devices/target.hpp"
#include <stdio.h>

namespace odesk::devices {
using Number = uint64_t;

// One serialized owner per signed-in user, controller application and local installation.
struct Profile {
    Number user;
    Origin app;
    Fingerprint installation;
    bool operator==(const Profile&) const = default;
};
struct Device {
    Service service;
    Fingerprint peer;
    Origin actor;
    Direction direction;
    bool operator==(const Device&) const = default;
};
// Supplied by the authenticated connection adapter, never by discovery, a UI or an importer.
struct Verified {
    Device device;
    Number instance;
};
enum class Status {
    ok, invalid, blocked, service_changed, verify_first, identity_changed, address_changed,
    occupied, full, temporary, revoked, untrusted, needs_owner, unavailable, denied, stale
};
enum class Review { automatic, confirmed };
enum class Visit { ordinary, invitation, pairing, portable, limited_password };
enum class Access : uint8_t { none, view, control };
enum class Picture : uint8_t { inherit, balanced, quality, speed };
enum class Secret : uint8_t { absent, usable, rejected };
struct Intent {
    Picture picture = Picture::inherit;
    bool view_only = false;
    bool reconnect = false;
};
struct History {
    Number seen = 0;
    char alias[97]{}, group[97]{};
    bool cleared = false;
};
struct Credential {
    Number revision = 0, vault_ref = 0;
    Secret state = Secret::absent;
};
struct Entry {
    Device key{};
    Target target{};
    Number verified_at = 0, revision = 0;
    bool pinned = false, trusted = false, revoked = false;
    Access unattended = Access::none;
    bool login = false;
    Credential credential{};
    Intent intent{};
    History history{};
};
struct Binding {
    Device key{};
    Profile profile{};
    Number boot = 0, instance = 0, serial = 0;
    bool operator==(const Binding&) const = default;
};
struct Attempt {
    Binding binding;
    Number number, revision, vault_ref;
};
struct Policy {
    Service service;
    bool trusted_only, always_ask;
    Number revision = 0;
};
struct Request {
    Verified from;
    Visit visit;
    Access requested;
    Number attempt, until;
    bool before_login = false;
    bool local_ui = true;
};
struct Permission {
    Profile owner;
    Number boot, serial;
    bool operator==(const Permission&) const = default;
};

// Only public metadata and opaque vault handles are durable. No plaintext or raw session tickets.
class Directory {
public:
    static constexpr size_t capacity = 96;
    Directory(Profile owner, Number process) : profile(owner), boot(process) {}
    const Entry* find(Device) const;
    Profile owner() const { return profile; }
    Number version() const { return serial; }
    // History uses UTC seconds. Pass a separate monotonic tick to retire expired approvals.
    Status bind(const Target&, Verified, Network, Visit, Review, Number now, Binding&, Number tick = 0);
    bool current(const Binding&) const;
    bool release(const Binding&);
    // Commit only after a successful session. Web keeps opt-in IDs separately.
    bool record(const Binding&, Number when);
    bool import_history(const Binding&, Number when, const char* alias, const char* group, Picture);
    bool label(Device, const char* alias, const char* group);
    bool clear_history(Device);
    size_t recent(Service, Direction, const Entry** out, size_t limit) const;
    bool prefer(const Binding&, Intent);

    bool remember(const Binding&, Number vault_ref);
    bool forget(Device);
    bool start_password(const Binding&, Number attempt, Attempt&);
    bool reject(const Attempt&);
    bool allow_rejoin(const Binding&, bool old_session_gone, bool host_permits, Number now, Number deadline);

    bool policy(Policy);
    bool trust(const Binding&, Fingerprint locally_compared);
    bool exception(const Binding&, Access, bool before_login);
    bool revoke(Device);
    Status request(const Request&, Number now, Permission&);
    Status approve(Permission, Access, Number now);
    bool stop(Permission);
    bool pending(Permission, Number now) const;
    // For a serialized session registry retaining its own terminal attempt watermark.
    bool retire(Permission);
    bool permits(const Permission&, Access, Number now) const;

    // Restore only a trusted local checkpoint for this profile, with its independently held
    // last committed version. An old backup is allowed to contribute withdrawals only.
    bool save(FILE*) const;
    bool restore(FILE*, Number committed_version);
    bool merge_revocations(const Directory& backup);
private:
    struct Live {
        Number instance = 0, serial = 0, password_attempt = 0;
        bool retried = false;
        bool history_done = false;
    };
    struct Decision {
        Request request{};
        Number version = 0, policy_revision = 0, serial = 0;
        Access granted = Access::none;
        bool stopped = false;
    };
    Decision decisions[32]{};
    const Decision* decision(Permission, Number now) const;
    Profile profile;
    Number boot, serial = 1;
    Entry entries[capacity]{};
    Live live[capacity]{};
    Policy policies[16]{};
    size_t count = 0, policy_count = 0;
    size_t index(Device) const;
    Policy rules(Service) const;
    bool valid() const;
    bool durable(const Device&) const;
    void withdraw(size_t);
    bool decode(FILE*, Number);
};
} // namespace odesk::devices
