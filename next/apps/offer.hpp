#pragma once

#include "wire/protocol.hpp"
#include <stdio.h>
#include <string.h>

namespace odesk {
inline bool instance(const char* s, uint64_t& value) {
    value = 0;
    for (; *s; ++s) {
        if (*s < '0' || *s > '9') return false;
        const unsigned digit = unsigned(*s - '0');
        if (value > (UINT64_MAX - digit) / 10) return false;
        value = value * 10 + digit;
    }
    return value != 0;
}

// Offline protocol probe. The transport must supply authenticated instance IDs.
inline int offer(wire::Role role, int argc, char** argv) {
    uint64_t source, target;
    wire::Packet bytes;
    if (argc != 4 || strcmp(argv[1], "--hello") != 0 || !instance(argv[2], source) ||
        !instance(argv[3], target) ||
        wire::encode(wire::hello(role, source, target), bytes) != wire::Error::ok) {
        fprintf(stderr, "usage: --hello SOURCE_INSTANCE TARGET_INSTANCE\n");
        return 2;
    }
    for (size_t i = 0; i < bytes.size; ++i) printf("%02x", unsigned(bytes.bytes[i]));
    puts("");
    return 0;
}
} // namespace odesk
