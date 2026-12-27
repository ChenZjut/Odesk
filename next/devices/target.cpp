#include "devices/target.hpp"
#include <string.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#endif

namespace odesk::devices {
namespace {
bool digit(char c) { return c >= '0' && c <= '9'; }
char lower(char c) { return c >= 'A' && c <= 'Z' ? char(c + 32) : c; }
int nibble(char c) {
    c = lower(c);
    if (digit(c)) return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

// Do not delegate leading zeroes or shortened addresses to a platform resolver.
// Only four unambiguous decimal octets need no further normalization.
bool decimal_ipv4(const char* p) {
    for (int part = 0; part < 4; ++part) {
        if (!digit(*p) || (*p == '0' && digit(p[1]))) return false;
        unsigned value = 0;
        while (digit(*p)) {
            value = value * 10 + unsigned(*p++ - '0');
            if (value > 255) return false;
        }
        if (part < 3 && *p++ != '.') return false;
    }
    return !*p;
}

bool normalize(char* host, bool ipv6) {
    if (ipv6) {
        const auto* suffix = strrchr(host, ':');
        if (!suffix || strstr(host, ":::") || host[strspn(host, "0123456789abcdefABCDEF:.")] ||
            (strchr(host, '.') && !decimal_ipv4(suffix+1))) return false;
        uint8_t addr[16]{};
        return inet_pton(AF_INET6, host, addr) == 1 &&
               inet_ntop(AF_INET6, addr, host, 254) != nullptr;
    }
    if (!host[strspn(host, "0123456789.")]) return decimal_ipv4(host);
    // Reject ambiguous shortened or octal IPv4 and numeric resolver aliases.
    size_t size = strlen(host);
    if (size && host[size-1] == '.') host[--size] = 0;
    if (!size || size > 253) return false;
    bool name = false;
    size_t length = 0;
    for (size_t i = 0; i < size; ++i) {
        const char c = host[i] = lower(host[i]);
        if (c == '.') {
            if (!length || host[i-1] == '-') return false;
            length = 0;
            continue;
        }
        if (!length && c == '-') return false;
        if (c >= 'a' && c <= 'z') name = true;
        else if (!digit(c) && c != '-') return false;
        if (++length > 63) return false;
    }
    // A numeric-looking last component can still be interpreted as an IPv4 number.
    const char* last = host + size - length;
    return name && length && host[size-1] != '-' &&
           strspn(last, "0123456789") != length &&
           !(length > 2 && last[0] == '0' && last[1] == 'x' &&
             strspn(last + 2, "0123456789abcdef") == length - 2);
}

bool parse_body(const char* input, Target& out, uint16_t fallback) {
    if (!input || !out.service.pin || out.service.realm > Realm::lan) return false;
    while (*input == ' ') ++input;
    size_t n = strlen(input);
    while (n && input[n-1] == ' ') --n;
    if (!n || n > 260) return false;
    if (out.service.realm != Realm::lan) {
        if (n != 9 && n != 11) return false;
        for (size_t i = 0, j = 0; i < n; ++i) {
            if (n == 11 && (i == 3 || i == 7)) {
                if (input[i] != ' ') return false;
            } else {
                if (!digit(input[i])) return false;
                out.host[j++] = input[i];
            }
        }
        return true;
    }
    const char* end = input + n;
    const char* split = nullptr;
    bool ipv6 = false;
    if (*input == '[') {
        ++input;
        const char* close = strchr(input, ']');
        if (!close || close >= end) return false;
        ipv6 = true;
        if (close + 1 != end) split = close + 1;
        n = size_t(close - input);
    } else if (const char* colon = strchr(input, ':')) {
        ipv6 = strchr(colon + 1, ':') != nullptr;
        if (!ipv6) { split = colon; n = size_t(colon - input); }
    }
    if (!n || n >= sizeof(out.host)) return false;
    memcpy(out.host, input, n);
    if (!normalize(out.host, ipv6)) return false;
    unsigned port = fallback;
    if (split) {
        if (*split++ != ':' || end - split > 5) return false;
        port = 0;
        while (split < end) {
            if (!digit(*split)) return false;
            port = port * 10 + unsigned(*split++ - '0');
        }
    }
    if (!port || port > 65535) return false;
    out.port = uint16_t(port);
    // Erase trailing bytes from the original representation after normalization.
    const size_t length = strlen(out.host);
    memset(out.host + length, 0, sizeof(out.host) - length);
    return true;
}
} // namespace

bool fingerprint(const char* hex, Fingerprint& out) {
    out = {};
    Fingerprint value{};
    if (!hex || strlen(hex) != 64) return false;
    for (unsigned i = 0; i < 32; ++i) {
        int a = nibble(hex[i*2]), b = nibble(hex[i*2+1]);
        if (a < 0 || b < 0) return false;
        value.bytes[i] = uint8_t(a * 16 + b);
    }
    out = value;
    return bool(out);
}

bool parse(Service service, const char* input, Target& out, uint16_t fallback) {
    Target candidate{service};
    bool ok = parse_body(input, candidate, fallback);
    out = ok ? candidate : Target{};
    return ok;
}

bool canonical(const Target& t) {
    Target checked{};
    return !t.host[sizeof(t.host)-1] && parse(t.service, t.host, checked, t.port) && checked == t;
}

bool desktop(Origin app) {
    return app == Origin::windows || app == Origin::mac || app == Origin::linux;
}

Route route(const Target& t, Origin app, Network policy, bool force_relay) {
    if (!canonical(t) || app > Origin::portable || policy > Network::ip_only) return Route::blocked;
    if (t.service.realm == Realm::lan)
        return policy == Network::id_only || app == Origin::web ? Route::blocked : Route::direct_only;
    if (policy == Network::ip_only) return Route::blocked;
    return force_relay ? Route::relay_only : Route::automatic;
}
} // namespace odesk::devices
