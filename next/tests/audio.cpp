#include "session/audio.hpp"
#include "adapters/audio/codec.hpp"
#include <math.h>
#include <stdio.h>

using namespace odesk;
using namespace odesk::audio;

#define CHECK(x) do { if (!(x)) { fprintf(stderr,"12A failed at %d: %s\n",__LINE__,#x); return 1; } } while (0)

int main() {
    Owner o{1,2,3,4,5};
    Gate gate;
    Choices c;
    c.share=true; c.input=33;
    CHECK(!gate.enter(o,false,c) && !c.share);
    CHECK(gate.enter(o,true,c));
    gate.offer(3);
    Header msg{2,3,4,0,9,1,receive};
    uint8_t bytes[256];
    msg.write(bytes);
    Header read;
    CHECK(!read.read(bytes,51,o) && !read.read(bytes,53,o));
    CHECK(read.read(bytes,52,o) && gate.accept(read,100));
    CHECK(gate.allowed(101)==send && !gate.accept(read,110) && !gate.allowed(1100));
    msg.flags=3; msg.seq++;
    CHECK(gate.accept(msg,1200) && gate.allowed(1201)==3);
    Header audioFrame{2,3,4,33,gate.token,45,4,msg.token};
    audioFrame.write(bytes);
    CHECK(read.read(bytes,53,o) && gate.media(read,1202));
    ++read.origin;
    CHECK(!gate.media(read,1202));
    auto token=gate.token;
    gate.offer(receive);
    CHECK(gate.token!=token && gate.allowed(1202)==receive && !gate.media(audioFrame,1202));
    c.share=true;
    gate.pause();
    CHECK(!gate.allowed(1203) && c.share);
    ++o.generation;
    CHECK(!read.read(bytes,52,o));
    CHECK(gate.enter(o,true,c) && c.share && c.input_ok(true,33) && !gate.allowed(1204));
    CHECK(!c.input_ok(true,34) && !c.share && !c.live && c.fault==Fault::changed);
    CHECK(!c.input_ok(true,33)); // plugging the old microphone back is not consent
    c.share=true;
    CHECK(!c.input_ok(false,33) && c.fault==Fault::permission);
    c.share=true;
    CHECK(!c.processing_ok(false) && !c.share && c.fault==Fault::echo);
    c.share=true;
    ++o.permission;
    CHECK(!gate.enter(o,true,c) && !c.share);
    c.share=true;
    ++o.session;
    CHECK(!gate.enter(o,true,c) && !c.share);
    for (unsigned lanes=1;lanes<=4;lanes*=2) {
        const auto gross=1760000/lanes;
        const auto b=Budget::plan(gross,true);
        const auto cost=b.reserve(true,true);
        CHECK(cost==b.reserve(false,true)+b.reserve(true,false));
        CHECK(!b.reserve(false,false) && gross-cost>=240000);
        CHECK((gross-cost+cost)*lanes<=2200000);
        printf("12A lanes=%u per_stream=%u reserved=%u video=%u\n",lanes,gross,cost,gross-cost);
    }
    CHECK(!Budget::plan(239999,true).reserve(true,true));
    CHECK(Budget::plan(1760000,false).system<Budget::plan(1760000,true).system);

    float v[8]={1,1,1,1,1,1,1,1},dst[2];
    unsigned layouts[]={1,2,6,8};
    for (unsigned channels:layouts) {
        mix(v,channels,dst);
        CHECK(dst[0]>.99f && dst[0]<=1 && dst[1]==dst[0]);
    }
    float lfe[6]={0,0,0,1,0,0};
    mix(lfe,6,dst); CHECK(!dst[0] && !dst[1]);
    v[0]=NAN; v[1]=-4; mix(v,2,dst);
    CHECK(!dst[0] && dst[1]==-1);
    Block in,out;
    in.channels=2;
    for (unsigned i=0;i<samples;++i)
        in.pcm[2*i]=in.pcm[2*i+1]=.5f*sinf(.08f*i);
    Encoder enc;
    Playout q;
    Packet a{1,10000},b{2,10020},d{3,10040};
    CHECK(enc.encode(in,false,48000,a) && enc.encode(in,false,48000,b) && enc.encode(in,false,48000,d));
    CHECK(q.push(a,100) && q.push(d,120) && q.push(b,125) && !q.push(b,126));
    CHECK(!q.pop(139,out,2));
    CHECK(!q.pop(140,out,2,9900,140)); // audio ahead, hold for picture
    CHECK(q.pop(160,out,2,10000,160) && !q.lost);
    q.clear();
    CHECK(q.push(a,100) && q.push(b,120) && q.push(d,140));
    CHECK(q.pop(140,out,2,10140,140) && q.dropped>=3);
    q.clear();
    CHECK(q.push(a,100) && q.push(d,140));
    CHECK(q.pop(140,out,1) && q.pop(160,out,1) && q.lost==1);
    CHECK(!q.push(b,165) && q.pop(180,out,1));
    CHECK(!q.pop(550,out,1));
    q.clear();
    Packet invalid{};
    CHECK(!q.push(invalid,0));
    invalid=a; invalid.size=161;
    CHECK(!q.push(invalid,10));
    unsigned high=0,good=0;
    for (unsigned i=0;i<600;++i) {
        const unsigned ms=2000+i*20;
        const bool weak=i>=100 && i<250;
        const unsigned rate=i<100 || i>=250 ? 48000:16000;
        Packet p{i+1,ms};
        CHECK(enc.encode(in,false,rate,p) && p.size<=rate/400);
        CHECK(enc.channels==(weak?1u:2u));
        if (!weak || i%10) CHECK(q.push(p,ms+(weak && (i%2)?16:0)));
        if (q.delay()>high) high=q.delay();
        if (q.pop(ms+17,out,2)) {
            ++good;
            for (auto sample:out.pcm) CHECK(sample>=-1 && sample<=1);
        }
    }
    CHECK(high>40 && high<=100 && q.delay()==40 && good>=570);
    printf("12A playout=%u max_delay=%u recovered=%u concealed=%u\n",good,high,q.delay(),q.lost);
    for (unsigned i=0;i<20;++i) {
        enc.clear(); q.clear();
        CHECK(enc.encode(in,true,12000,a) && a.size<=30 && q.push(a,100));
        CHECK(q.pop(140,out,1));
        q.clear();
        CHECK(!q.pop(180,out,1));
    }
    return 0;
}
