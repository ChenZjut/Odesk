#pragma once
#include "ports/audio.hpp"
#include "ports/ports.hpp"
#include <string.h>

namespace odesk::audio {
struct Budget {
    unsigned system=0,mic=0;
    static Budget plan(unsigned gross,bool stereo) {
        if (gross<240000) return {};
        if (gross<480000) return {16000,12000};
        if (gross<960000) return {24000,16000};
        return {stereo ? 48000u : 24000u,20000};
    }
    unsigned reserve(bool forward,bool back) const {
        // 50 packets/s. Include the envelope, SCTP/DTLS, UDP and relay
        // accounting even where the supervisor already retained headroom.
        return (forward && system ? system+72000 : 0)+(back && mic ? mic+72000 : 0);
    }
};
// Stream 6 is unordered. A new receive grant fences old, already in-flight
// media even when a local user rapidly mutes and unmutes in one session.
struct Header {
    static constexpr unsigned size=52;
    uint64_t session=0,generation=0,permission=0,stamp=0;
    uint32_t token=0,seq=0;
    unsigned flags=0;
    uint32_t origin=0;
    void write(uint8_t* b) const {
        auto put=[&](unsigned off,uint64_t v,unsigned count) {
            while (count) { b[off+--count]=uint8_t(v); v>>=8; }
        };
        memcpy(b,"ODA1",4); put(4,flags,4);
        put(8,session,8); put(16,generation,8); put(24,permission,8);
        put(32,stamp,8); put(40,token,4); put(44,seq,4); put(48,origin,4);
    }
    bool read(const uint8_t* b,unsigned n,Owner o) {
        if (n<size || n>size+160 || memcmp(b,"ODA1",4)) return false;
        auto get=[&](unsigned off,unsigned count) {
            uint64_t v=0; while (count--) v=v*256+b[off++]; return v;
        };
        flags=unsigned(get(4,4)); session=get(8,8); generation=get(16,8); permission=get(24,8);
        stamp=get(32,8); token=uint32_t(get(40,4)); seq=uint32_t(get(44,4)); origin=uint32_t(get(48,4));
        return session && session==o.session && generation==o.generation &&
            permission==o.permission && token && seq && (n==size ? flags<=3 && !stamp && !origin : flags==4 && stamp && origin);
    }
};
struct Gate {
    Owner owner{};
    uint64_t deadline=0;
    uint32_t token=1,peer=0,last=0;
    unsigned offered=0,wants=0;
    bool active=false;
    void pause() {
        if (active) ++token;
        active=false; peer=offered=wants=0; deadline=0;
    }
    bool enter(Owner o,bool permitted,Choices& c) {
        if (!o.session || !o.permission || !o.generation || !permitted ||
            (owner.session && (o.attempt!=owner.attempt || o.session!=owner.session || o.permission!=owner.permission))) {
            c.share=false;
            pause(); owner=o;
            return false;
        }
        if (o!=owner) { pause(); owner=o; last=0; }
        return active=true;
    }
    void offer(unsigned flags) {
        if (flags!=offered) { ++token; offered=flags; }
    }
    bool accept(Header h,uint64_t now) {
        if (!active || h.seq<=last || h.flags>3) return false;
        last=h.seq; wants=h.flags; peer=h.token; deadline=now+1000;
        return true;
    }
    bool media(Header h,uint64_t now) const {
        return (allowed(now)&receive) && h.token==token && h.origin==peer;
    }
    unsigned allowed(uint64_t now) const {
        if (!active || now>=deadline) return 0;
        return offered & ((wants&1)*2+(wants>>1));
    }
};
} // namespace odesk::audio
