#pragma once
#include "session/audio.hpp"
#include "adapters/audio/codec.hpp"
#include "adapters/channel/channel.hpp"

namespace odesk::audio {
class Duplex {
    channel::Channel& io;
    Choices& c;
    bool host,web;
    Device device;
    Encoder encoder;
    Playout queue;
    Gate g;
    uint64_t advertise=0,tick=0,rtp=0;
    uint32_t serial=0,seq=0;
    unsigned running=0;
    void stop() {
        device.close();
        encoder.clear(); queue.clear();
        c.live=c.available=false;
        running=0;
        io.audio_budget(0);
    }
public:
    unsigned sent=0,received=0,played=0,peak=0,last_played=0;
    Duplex(channel::Channel& channel,Choices& choices,bool source,bool browser)
        : io(channel),c(choices),host(source),web(browser) {}
    ~Duplex() { pause(); }
    bool established(Owner o) const { return g.active && g.owner==o; }
    void pause() { g.pause(); stop(); advertise=tick=0; }
    void step(Owner o,bool permitted,bool suspended,uint64_t now,uint64_t video,uint64_t at) {
        if (!c.allow) return;
        if (suspended) { pause(); return; }
        if (g.active && o!=g.owner) pause();
        if (!g.enter(o,permitted,c)) { stop(); return; }
        const unsigned gross=io.gross_limit();
        auto budget=Budget::plan(gross,!web);
        if (!budget.system) { pause(); return; }
        uint8_t wire[256];
        Header h{o.session,o.generation,o.permission};
        unsigned offer=host ? (c.allow&3) : ((c.playing?receive:0u)|(c.share?send:0u));
        offer&=c.allow;
        if (web) offer=c.playing ? (offer&send) : 0;
        unsigned mute=host && now<g.deadline ? (c.allow&quiet) : 0;
        if (host && (offer&receive)) {
            // Only advertise microphone reception after the dedicated cable
            // opens. Never route it to a default speaker.
            if (!(device.configure(true,(running&send)|receive|mute,c,now)&receive))
                offer&=~receive;
        }
        if (offer!=g.offered) { g.offer(offer); advertise=0; queue.clear(); }
        if (!web && now>=advertise && (host || g.peer)) {
            h.token=g.token; h.flags=offer; h.seq=++serial;
            h.write(wire);
            advertise=now+(io.write_audio(wire,Header::size)?300:50);
        }
        for (unsigned i=0;!web && i<12;++i) {
            const int n=io.read_audio(wire,sizeof(wire));
            if (n<=0) break;
            Header in;
            if (!in.read(wire,unsigned(n),o)) continue;
            if (in.flags!=4) {
                const auto old=g.peer;
                if (g.accept(in,now) && old!=g.peer) { encoder.clear(); queue.clear(); advertise=0; }
            } else if (g.media(in,now)) {
                Packet packet{in.seq,in.stamp,unsigned(n)-Header::size};
                memcpy(packet.data,wire+Header::size,packet.size);
                received+=queue.push(packet,now);
            }
        }
        auto want=web ? offer : g.allowed(now);
        c.available=!host && now<g.deadline && (g.wants&receive);
        // If consent expires, shut down the microphone before the next read.
        mute=host && now<g.deadline ? (c.allow&quiet) : 0;
        const auto open=want|mute|(host ? (c.allow&receive) : 0u);
        auto live=device.configure(host,open,c,now)&want;
        if (!(live&send) && (running&send)) encoder.clear();
        if (!(live&receive) && (running&receive)) queue.clear();
        running=live;
        c.live=live&send;
        if (host) c.available=live&receive;
        if (host && c.channels==1) budget=Budget::plan(gross,false);
        const auto reserve=budget.reserve(live&(host?send:receive),live&(host?receive:send));
        io.audio_budget(reserve);
        if (reserve>peak) peak=reserve;
        Block b;
        if ((live&receive) && queue.pop(now,b,host?1:2,video,at) && device.render(b)) {
            ++played; last_played=unsigned(o.generation);
        }
        if (!(live&send) || now<tick || !device.capture(b)) return;
        tick=now>=tick+15 ? now+20 : tick+20;
        Packet p{++seq,now};
        if (!encoder.encode(b,!host,host?budget.system:budget.mic,p)) return;
#ifdef ODESK_WEB_RTC
        if (web) {
            if (!rtp || now>rtp+80) rtp=now;
            else rtp+=20;
            sent+=io.send_opus(p.data,p.size,rtp);
            return;
        }
#endif
        h.seq=p.seq; h.stamp=now; h.flags=4; h.token=g.peer; h.origin=g.token;
        h.write(wire);
        memcpy(wire+Header::size,p.data,p.size);
        sent+=io.write_audio(wire,Header::size+p.size);
    }
};
} // namespace odesk::audio
