#pragma once
#include "ports/media_format.hpp"

namespace odesk::video {
struct Caps {
    unsigned formats = 1, hardware = 0, required = automatic;
    Limits limit{1920,1080,30};
    bool valid() const {
        return formats && formats<=7 && !(hardware&~formats) && required<=av1 && limit.valid();
    }
    bool allows(unsigned f, Limits size) const {
        return f>=avc && f<=av1 && (!required || required==f) && (formats&bit(f)) &&
               (f==avc || limit.covers(size));
    }
};
// One direction, local only. The same card need not support both directions.
// Each bit represents a successful trial. Removing it is permanent for this session.
struct Paths {
    Caps caps{};
    unsigned backends[4]{};
    void remove(unsigned f, unsigned b) {
        if (!b || f<avc || f>av1 || b>software) return;
        const auto mask = backends[f] &= ~(1u<<b);
        if (!(mask & ~(1u<<software))) caps.hardware &= ~bit(f);
        if (!mask && f!=avc) caps.formats &= ~bit(f);
    }
    unsigned first(unsigned f) const {
        for (unsigned b=1;b<=software;++b) if (backends[f] & (1u<<b)) return b;
        return built_in;
    }
};
struct Choice { unsigned format = 0, encoder = 0; };
inline Choice choose(const Paths& tx, const Caps& rx, Limits size, bool relay,
                     unsigned failed = 0, unsigned current = 0) {
    if (!tx.caps.valid() || !rx.valid() || !size.valid()) return {};
    const unsigned manual = tx.caps.required ? tx.caps.required : rx.required;
    if (manual && rx.required && manual!=rx.required) return {};
    // Prefer a working same-format route. Use newer codecs automatically only
    // with verified hardware at BOTH ends. Never start software AV1 on a relay.
    const unsigned order[] = {current,relay ? av1 : hevc,relay ? hevc : av1,avc};
    for (auto f : order) {
        if (!f || !tx.caps.allows(f,size) || !rx.allows(f,size) || (failed&bit(f))) continue;
        const unsigned b = tx.caps.limit.covers(size) ? tx.first(f) : 0;
        if (f!=avc && (!b || (!manual && !(tx.caps.hardware&rx.hardware&bit(f))))) continue;
        if (relay && b==software) continue;
        return {f,b};
    }
    return {};
}
// The selected format must pass both directional trials at the actual size.
// A software AVC fallback, or a surviving software decoder after repair,
// cannot inherit the old hardware's high-refresh capability.
inline bool fast_pair(const Paths& tx,const Caps& rx,Limits size,unsigned failed,unsigned current) {
    if (size.fps!=120 || tx.caps.limit.fps<120 || rx.limit.fps<120 ||
        !tx.caps.limit.covers(size) || !rx.limit.covers(size)) return false;
    auto c=choose(tx,rx,size,false,failed,current);
    return c.format && c.encoder && c.encoder!=software &&
           (tx.caps.hardware&rx.hardware&bit(c.format));
}
} // namespace odesk::video
