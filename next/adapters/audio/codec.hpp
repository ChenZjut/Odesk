#pragma once
#include "adapters/audio/device.hpp"
#include <opus.h>
#include <string.h>

namespace odesk::audio {
struct Packet {
    uint32_t seq=0;
    uint64_t stamp=0;
    unsigned size=0;
    uint8_t data[160]{};
};
struct Encoder {
    OpusEncoder* enc=nullptr;
    unsigned channels=0;
    Encoder()=default;
    Encoder(const Encoder&)=delete;
    ~Encoder() { clear(); }
    void clear() { if (enc) opus_encoder_destroy(enc); enc=nullptr; }
    bool encode(const Block& in,bool mic,unsigned bps,Packet& p) {
        if (!bps || bps>64000 || !in.channels || in.channels>2) return false;
        unsigned n=mic || bps<32000 ? 1 : in.channels;
        if (enc && n!=channels) clear();
        if (!enc) {
            int error=0;
            channels=n;
            enc=opus_encoder_create(48000,int(n),mic?OPUS_APPLICATION_VOIP:OPUS_APPLICATION_AUDIO,&error);
            if (!enc) return false;
            opus_encoder_ctl(enc,OPUS_SET_COMPLEXITY(4));
            opus_encoder_ctl(enc,OPUS_SET_VBR(0));
            opus_encoder_ctl(enc,OPUS_SET_INBAND_FEC(1));
            opus_encoder_ctl(enc,OPUS_SET_PACKET_LOSS_PERC(8));
        }
        if (opus_encoder_ctl(enc,OPUS_SET_BITRATE(int(bps)))) return false;
        float mono[samples];
        auto src=in.pcm;
        if (n!=in.channels) {
            for (unsigned i=0;i<samples;++i) mono[i]=(src[i*2]+src[i*2+1])*.5f;
            src=mono;
        }
        int bytes=opus_encode_float(enc,src,samples,p.data,int(bps/400));
        if (bytes<=0) return false;
        p.size=unsigned(bytes);
        return true;
    }
};

// Sender timestamps and local arrival times have unrelated epochs. Compare
// intervals only, and follow the last actually presented video, not decode.
class Playout {
    OpusDecoder* dec=nullptr;
    Packet slots[12]{};
    uint32_t next=0, high=0, watermark=0;
    uint64_t due=0, last=0, stamp=0, adjusted=0;
    unsigned late=0, missing=0, depth=40, channels=0;
    void reset() {
        for (auto& s:slots) s.seq=0;
        next=high=0;
        last=stamp=due=adjusted=0;
        missing=late=0; depth=40;
        if (dec) opus_decoder_ctl(dec,OPUS_RESET_STATE);
    }
public:
    unsigned lost=0, dropped=0, played=0;
    Playout()=default;
    Playout(const Playout&)=delete;
    ~Playout() { clear(); }
    void clear() { if (dec) opus_decoder_destroy(dec); dec=nullptr; watermark=0; reset(); }
    unsigned delay() const { return depth; }
    bool push(const Packet& p,uint64_t now) {
        if (!p.seq || !p.stamp || !p.size || p.size>sizeof(p.data) ||
            opus_packet_get_nb_samples(p.data,int(p.size),48000)!=int(samples)) return false;
        if (p.seq<=watermark || p.seq<next || (high && p.seq<=high && slots[p.seq%12].seq==p.seq)) {
            ++dropped; return false;
        }
        if (next && (p.seq-next>=12 || now>last+250)) reset();
        if (!next) { next=p.seq; due=now+depth; adjusted=now; }
        if (p.seq>high) {
            if (high && p.stamp>stamp && now>=last) {
                auto a=now-last,b=p.stamp-stamp;
                auto jitter=a>b?a-b:b-a;
                if (jitter>14 && ++late>=2 && depth<100) {
                    due+=20; depth+=20; late=0; adjusted=now;
                } else if (now>=adjusted+2000) {
                    if (depth>40 && due>=20) { depth-=20; due-=20; }
                    late=0; adjusted=now;
                }
            }
            high=p.seq; last=now; stamp=p.stamp;
        }
        slots[p.seq%12]=p;
        return true;
    }
    bool pop(uint64_t now,Block& out,unsigned n,uint64_t video=0,uint64_t at=0) {
        if (!next || now<due || (n!=1 && n!=2)) return false;
        if (now>last+240 || now>due+200) { reset(); return false; }
        const bool sync=video && at && now>=at && now-at<250;
        const auto target=sync ? video+(now-at) : 0;
        while (next<high) {
            auto& s=slots[next%12];
            if (now<=due+35 && !(sync && s.seq==next && s.stamp+90<target)) break;
            s.seq=0; watermark=next++; ++dropped;
            if (due+20<=now) due+=20;
        }
        auto& s=slots[next%12];
        if (sync && s.seq==next && s.stamp>target+45 && now<due+60) return false;
        if (s.seq!=next && high<next && now<due+12) return false;
        if (!dec || channels!=n) {
            if (dec) opus_decoder_destroy(dec);
            int error=0;
            dec=opus_decoder_create(48000,int(n),&error);
            channels=n;
            if (!dec) return false;
        }
        auto* packet=&s;
        bool gap=s.seq!=next;
        if (gap) {
            ++lost;
            if (++missing>3) { reset(); return false; }
            auto& future=slots[(next+1)%12];
            packet=future.seq==next+1?&future:nullptr;
        } else missing=0;
        const int count=opus_decode_float(dec,packet?packet->data:nullptr,
            packet?int(packet->size):0,out.pcm,samples,gap && packet);
        if (!gap) s.seq=0;
        watermark=next++;
        due=now>due+20 ? now+20 : due+20;
        if (count!=int(samples)) return false;
        out.channels=n;
        for (unsigned i=0;i<n*samples;++i) out.pcm[i]=clip(out.pcm[i]);
        ++played;
        return true;
    }
};
} // namespace odesk::audio
