#include "devices/directory.hpp"
#include <string.h>

namespace odesk::devices {
namespace {
// Versioned, field-wise little endian. The checksum detects accidental corruption only.
// Authenticity and the trusted committed generation come from the local storage adapter.
template<bool Reading> struct Stream {
    FILE* file;
    uint32_t sum = 2166136261u;
    bool ok = true;

    uint8_t octet(uint8_t value, bool cover = true) {
        if (!ok) return 0;
        int v = Reading ? fgetc(file) : fputc(value, file);
        if (v == EOF) { ok = false; return 0; }
        if (cover) sum = (sum ^ uint8_t(v)) * 16777619u;
        return uint8_t(v);
    }
    template<class T> void number(T& value) {
        Number raw = Number(value), decoded = 0;
        for (unsigned i = 0; i < sizeof(T); ++i)
            decoded |= Number(octet(uint8_t(raw >> (8*i)))) << (8*i);
        if constexpr (Reading) {
            value = T(decoded);
            if (Number(value) != decoded) ok = false;
        }
    }
    template<size_t N> void text(char (&value)[N]) {
        uint16_t n = Reading ? 0 : uint16_t(strlen(value));
        number(n);
        if (n >= N) { ok = false; return; }
        for (unsigned i = 0; i < n; ++i) {
            value[i] = char(octet(uint8_t(value[i])));
            if (!value[i]) ok = false;
        }
    }
    void key(Fingerprint& fp) {
        for (auto& b : fp.bytes) b = octet(b);
    }
    void service(Service& s) { number(s.realm); key(s.pin); }
    void header(Profile& owner, Number& serial, Number& devices, Number& policies) {
        uint32_t magic = 0x0144444f; // ODD v1
        number(magic);
        if (magic != 0x0144444f) ok = false;
        number(owner.user); number(owner.app); key(owner.installation);
        number(serial); number(devices); number(policies);
    }
    void policy(Policy& p) {
        service(p.service); number(p.trusted_only); number(p.always_ask); number(p.revision);
    }
    void entry(Entry& e) {
        service(e.key.service); key(e.key.peer); number(e.key.actor); number(e.key.direction);
        number(e.verified_at); number(e.revision); number(e.pinned);
        if (e.verified_at) {
            e.target.service = e.key.service;
            text(e.target.host); number(e.target.port);
        }
        number(e.trusted); number(e.revoked); number(e.unattended); number(e.login);
        auto& c = e.credential;
        number(c.revision); number(c.vault_ref); number(c.state);
        number(e.intent.picture); number(e.intent.view_only); number(e.intent.reconnect);
        number(e.history.seen); text(e.history.alias); text(e.history.group); number(e.history.cleared);
    }
    bool finish() {
        for (unsigned i = 0; i < 4; ++i) {
            auto b = uint8_t(sum >> (8*i));
            if (octet(b, false) != b) ok = false;
        }
        if constexpr (Reading) return ok && fgetc(file) == EOF && !ferror(file);
        return ok && fflush(file) == 0 && !ferror(file);
    }
};
} // namespace

bool Directory::valid() const {
    if (!boot || !profile.user || !profile.installation || profile.app > Origin::portable ||
        !serial || serial == UINT64_MAX || count > capacity ||
        policy_count > sizeof(policies)/sizeof(*policies)) return false;
    for (size_t i = 0; i < policy_count; ++i) {
        auto p = policies[i];
        if (!desktop(profile.app) || !p.service.pin || p.service.realm > Realm::lan ||
            !p.revision || p.revision > serial) return false;
        for (size_t j = 0; j < i; ++j) if (policies[j].service == p.service) return false;
    }
    for (size_t i = 0; i < count; ++i) {
        const auto& e = entries[i];
        const auto& c = e.credential;
        if (!durable(e.key) || index(e.key) != i || !e.revision || e.revision > serial ||
            e.unattended > Access::control || e.intent.picture > Picture::speed ||
            c.state > Secret::rejected || c.revision > serial ||
            (c.state == Secret::absent) != (c.vault_ref == 0) ||
            (c.vault_ref && (!c.revision || !desktop(profile.app)))) return false;
        if (e.verified_at) {
            if (e.target.service != e.key.service || !canonical(e.target)) return false;
        } else if (!e.revoked || e.pinned || e.history.seen) return false;
        if (e.key.direction == Direction::incoming) {
            if (c.vault_ref || (e.trusted && e.revoked) || (e.login && e.unattended == Access::none) ||
                (e.unattended != Access::none && (!e.trusted || !desktop(e.key.actor) ||
                                                  rules(e.key.service).always_ask))) return false;
        } else if (e.trusted || e.revoked || e.unattended != Access::none || e.login) return false;
        for (size_t j = 0; j < i; ++j) {
            const auto& other = entries[j];
            if (e.pinned && other.pinned && e.target == other.target &&
                e.key.actor == other.key.actor && e.key.direction == other.key.direction) return false;
        }
    }
    return true;
}

bool Directory::save(FILE* file) const {
    if (!file || !valid()) return false;
    Stream<false> stream{file};
    Profile owner = profile;
    Number version = serial, n = count, m = policy_count;
    stream.header(owner, version, n, m);
    for (size_t i = 0; i < count; ++i) { auto item = entries[i]; stream.entry(item); }
    for (size_t i = 0; i < policy_count; ++i) { auto p = policies[i]; stream.policy(p); }
    return stream.finish();
}

bool Directory::decode(FILE* file, Number expected) {
    Stream<true> stream{file};
    Profile owner{};
    Number n = 0, m = 0;
    stream.header(owner, serial, n, m);
    if (!stream.ok || serial != expected || owner != profile || n > capacity ||
        m > sizeof(policies)/sizeof(*policies)) return false;
    count = size_t(n);
    policy_count = size_t(m);
    for (size_t i = 0; i < count; ++i) stream.entry(entries[i]);
    for (size_t i = 0; i < policy_count; ++i) stream.policy(policies[i]);
    return stream.finish() && valid();
}

bool Directory::restore(FILE* file, Number expected) {
    if (!file || !expected || serial != 1 || count || policy_count) return false;
    Directory staged(profile, boot);
    if (!staged.decode(file, expected)) return false;
    *this = staged;
    return true;
}
} // namespace odesk::devices
