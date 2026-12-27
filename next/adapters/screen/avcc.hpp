#pragma once
#include "adapters/screen/codec.hpp"

namespace odesk::screen {
// Convert a complete Annex B access unit. Parameter sets are borrowed from
// the original packet only until the format description has been created.
struct Avcc {
    const uint8_t* sps = nullptr;
    const uint8_t* pps = nullptr;
    size_t sps_size = 0, pps_size = 0, size = 0;
    static unsigned start(const uint8_t* p, unsigned n) {
        if (n < 3 || p[0] || p[1]) return 0;
        if (p[2] == 1) return 3;
        return n >= 4 && !p[2] && p[3] == 1 ? 4 : 0;
    }
    bool parse(const Unit& unit, uint8_t* out, size_t capacity) {
        *this = {};
        if (!out || !unit.bytes || !unit.size || unit.size > max_bytes) return false;
        bool idr = false, slice = false;
        unsigned count = 0;
        for (unsigned i = 0; i < unit.size;) {
            unsigned prefix = start(unit.bytes+i,unit.size-i);
            if (!prefix || ++count > 1024) return false;
            i += prefix;
            const auto* p = unit.bytes+i;
            unsigned n = 0;
            while (i < unit.size && !start(unit.bytes+i,unit.size-i)) { ++i; ++n; }
            if (!n || (*p & 0x80)) return false;
            const unsigned type = *p & 31;
            if (type == 7 || type == 8) {
                if (!unit.key || n > 65535 || n < 2 || slice || idr) return false;
                if (type == 7) {
                    if (sps) return false;
                    sps = p; sps_size = n;
                } else {
                    if (pps) return false;
                    pps = p; pps_size = n;
                }
                continue;
            }
            if (type == 9 || type == 12) continue;
            if (type == 1) slice = true;
            else if (type == 5) idr = true;
            else if (type != 6) return false;
            if (n < 2 || size+n+4 > capacity) return false;
            for (int shift = 24; shift >= 0; shift -= 8) out[size++] = uint8_t(n>>shift);
            for (unsigned j = 0; j < n; ++j) out[size++] = p[j];
        }
        return unit.key ? idr && !slice && sps && pps : slice && !idr;
    }
};
} // namespace odesk::screen
