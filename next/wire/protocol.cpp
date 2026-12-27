#include "wire/protocol.hpp"
#include <string.h>

namespace odesk::wire {
const Rule* rule(Kind kind) {
    for (const auto& spec : rules) if (spec.kind == kind) return &spec;
    return nullptr;
}

bool has(const Rule& spec, F field) {
    for (unsigned i = 0; i < spec.count; ++i) if (spec.fields[i] == field) return true;
    return false;
}

namespace {
bool utf8(const uint8_t* data, size_t n) {
    for (size_t i = 0; i < n;) {
        const unsigned c = data[i++];
        if (c < 128) continue;
        if (c < 0xc2 || c > 0xf4) return false;
        const unsigned extra = c < 0xe0 ? 1 : c < 0xf0 ? 2 : 3;
        if (n - i < extra || (c == 0xe0 && data[i] < 0xa0) ||
            (c == 0xed && data[i] >= 0xa0) || (c == 0xf0 && data[i] < 0x90) ||
            (c == 0xf4 && data[i] >= 0x90)) return false;
        for (unsigned j = 0; j < extra; ++j) if ((data[i++] & 0xc0) != 0x80) return false;
    }
    return true;
}

bool correlated(F field) {
    for (auto f : correlation) if (f == field) return true;
    return false;
}

bool valid(const Frame& m, const Rule& spec) {
    if (m[F::source] == m[F::target]) return false;
    if (m.kind == Kind::hello)
        return !m.minor && m[F::floor] <= m[F::ceiling] && !(m[F::required] & m[F::optional]);
    if (m.minor > MINOR || !(supported[m.minor] & uint32_t(spec.cap))) return false;
    if (m.kind == Kind::receipt) {
        const auto* ref = rule(Kind(m[F::ref]));
        if (!ref || !(supported[m.minor] & uint32_t(ref->cap))) return false;
        const auto phase = Phase(m[F::phase]);
        const auto why = Reason(m[F::reason]);
        if (phase == Phase::unknown) return why == Reason::unverified;
        return (phase == Phase::rejected) == (why != Reason::ok);
    }
    return spec.data != Data::utf8 || utf8(m.data, m.size);
}

// One traversal defines both the reader and writer. Validate before committing output.
template<bool Reading>
struct Cursor {
    const uint8_t* input;
    uint8_t* output;
    size_t pos, end;
    uint64_t seen = 0;

    bool scalar(unsigned width, uint64_t& value) {
        if (width > end - pos) return false;
        if constexpr (Reading) {
            value = 0;
            for (unsigned i = 0; i < width; ++i) value = (value << 8) | input[pos++];
        } else {
            for (unsigned i = width; i; --i) output[pos++] = uint8_t(value >> (8 * (i - 1)));
        }
        return true;
    }
    bool field(Frame& m, F key) {
        if constexpr (!Reading) seen |= uint64_t(1) << unsigned(key);
        const auto& limit = limits[unsigned(key)];
        auto& v = m[key];
        return scalar(limit.width, v) && v >= limit.low && v <= limit.high;
    }
    Error body(Frame& m) {
        const Rule* spec = rule(m.kind);
        if (!spec) return Error::unknownKind;
        for (unsigned i = 0; i < spec->count; ++i)
            if (!field(m, spec->fields[i])) return Error::malformed;
        if (m.kind == Kind::receipt) {
            const Rule* request = rule(Kind(m[F::ref]));
            if (!request || request->policy == Policy::event || request->policy == Policy::sample)
                return Error::malformed;
            for (unsigned i = 0; i < request->count; ++i) {
                F key = request->fields[i];
                if (correlated(key) && !field(m, key)) return Error::malformed;
            }
        }
        if constexpr (!Reading) {
            for (unsigned i = 0; i < unsigned(F::count); ++i)
                if (m.values[i] && !(seen & (uint64_t(1) << i))) return Error::malformed;
        }
        if (spec->data != Data::none) {
            uint64_t length = m.size;
            if (!scalar(2, length) || !length || length > MAX_PAYLOAD || length > end - pos)
                return Error::malformed;
            if constexpr (Reading) {
                m.size = size_t(length);
                m.data = input + pos;
            } else {
                if (!m.data) return Error::malformed;
                memcpy(output + pos, m.data, m.size);
            }
            pos += size_t(length);
        } else if (m.size) return Error::malformed;
        if (!valid(m, *spec)) return Error::malformed;
        // Extensions are display-only. Strict order prevents ambiguity.
        if constexpr (Reading) {
            uint64_t last = 0;
            while (pos < end) {
                uint64_t tag, length;
                if (!scalar(1, tag) || !scalar(2, length) || tag <= last || length > end - pos)
                    return Error::malformed;
                if (tag & 128) return Error::requiredField;
                last = tag;
                pos += size_t(length);
            }
        }
        return Error::ok;
    }
};
} // namespace

Error encode(const Frame& source, Packet& out) {
    out.size = 0;
    Frame frame = source;
    Cursor<false> writer{nullptr, out.bytes, Header, MaxFrame};
    auto err = writer.body(frame);
    if (err != Error::ok) return err;
    auto* p = out.bytes;
    p[0] = 'O'; p[1] = 'D'; p[2] = MAJOR;
    p[3] = frame.minor; p[4] = uint8_t(frame.kind);
    const auto length = writer.pos - Header;
    p[5] = uint8_t(length >> 8); p[6] = uint8_t(length);
    out.size = writer.pos;
    return Error::ok;
}

Error decode(const uint8_t* p, size_t size, Frame& out) {
    out = {};
    if (!p || !size || size > MaxFrame) return Error::malformed;
    if (p[0] == '{') return Error::legacy;
    if (size < Header || p[0] != 'O' || p[1] != 'D' ||
        size - Header != size_t(p[5] * 256 + p[6])) return Error::malformed;
    if (p[2] != MAJOR) return p[2] < MAJOR ? Error::upgradePeer : Error::upgradeLocal;
    Frame frame{Kind(p[4]), p[3]};
    Cursor<true> reader{p, nullptr, Header, size};
    auto err = reader.body(frame);
    if (err == Error::ok) out = frame;
    return err;
}

Frame hello(Role role, uint64_t source, uint64_t target, uint8_t ceiling) {
    Frame m{Kind::hello};
    m[F::source] = source; m[F::target] = target;
    m[F::role] = unsigned(role); m[F::major] = MAJOR; m[F::ceiling] = ceiling;
    m[F::required] = MANDATORY;
    m[F::optional] = supported[ceiling > MINOR ? MINOR : ceiling] & ~MANDATORY;
    return m;
}

Error negotiate(const Frame& local, const Frame& remote, Role expected, Link& link) {
    link = {};
    Packet check;
    if (local.kind != Kind::hello || remote.kind != Kind::hello ||
        encode(local, check) != Error::ok || encode(remote, check) != Error::ok ||
        local[F::major] != MAJOR || local[F::ceiling] > MINOR) return Error::malformed;
    if (local[F::source] != remote[F::target] || local[F::target] != remote[F::source] ||
        remote[F::role] != unsigned(expected)) return Error::wrongPeer;
    if (remote[F::major] != MAJOR) return remote[F::major] < MAJOR ? Error::upgradePeer : Error::upgradeLocal;
    if (remote[F::ceiling] < local[F::floor]) return Error::upgradePeer;
    if (remote[F::floor] > local[F::ceiling]) return Error::upgradeLocal;
    uint8_t minor = uint8_t(local[F::ceiling] < remote[F::ceiling] ? local[F::ceiling] : remote[F::ceiling]);
    const auto offered = uint32_t(local[F::required] | local[F::optional]);
    if (MANDATORY & ~offered) return Error::localCapability;
    uint32_t caps = supported[minor] & offered & uint32_t(remote[F::required] | remote[F::optional]);
    if (!(caps & uint32_t(Cap::control))) caps &= ~(uint32_t(Cap::motion) | uint32_t(Cap::paste));
    if (!(caps & uint32_t(Cap::clipboard))) caps &= ~uint32_t(Cap::paste);
    if ((MANDATORY | local[F::required]) & ~caps) return Error::peerCapability;
    if (remote[F::required] & ~caps) return Error::localCapability;
    link = {local[F::source], local[F::target], expected, minor, caps};
    return Error::ok;
}

Error incoming(const Link& link, const Frame& msg) {
    if (!link.local || msg[F::source] != link.remote || msg[F::target] != link.local) return Error::wrongPeer;
    if (msg.kind == Kind::hello || msg.minor != link.minor) return Error::wrongVersion;
    for (auto k : hostOnly) if (msg.kind == k && link.peer != Role::host) return Error::wrongPeer;
    if (msg[F::control] && !(link.caps & uint32_t(Cap::control))) return Error::unsupported;
    const Rule* spec = rule(msg.kind == Kind::receipt ? Kind(msg[F::ref]) : msg.kind);
    if (!spec || !(link.caps & uint32_t(spec->cap))) return Error::unsupported;
    return Error::ok;
}

Frame receipt(const Frame& request, Phase phase, Reason why) {
    Frame result{Kind::receipt, request.minor};
    result[F::source] = request[F::target];
    result[F::target] = request[F::source];
    result[F::ref] = unsigned(request.kind);
    result[F::phase] = unsigned(phase);
    result[F::reason] = unsigned(why);
    for (auto key : correlation) result[key] = request[key];
    return result;
}

bool matches(const Frame& request, const Frame& reply) {
    if (reply.kind != Kind::receipt || reply.minor != request.minor ||
        reply[F::ref] != unsigned(request.kind) || reply[F::source] != request[F::target] ||
        reply[F::target] != request[F::source]) return false;
    for (auto key : correlation) if (request[key] != reply[key]) return false;
    return true;
}

bool terminal(Phase phase) {
    return phase == Phase::completed || phase == Phase::rejected || phase == Phase::cancelled;
}

bool advances(Phase from, Phase to) {
    if (terminal(from) || !unsigned(to) || unsigned(to) > unsigned(Phase::unknown)) return false;
    if (terminal(to)) return true;
    return from != Phase::unknown && unsigned(to) > unsigned(from);
}
} // namespace odesk::wire
