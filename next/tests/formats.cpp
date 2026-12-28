#include "session/formats.hpp"
#include "ports/texture.hpp"
#include <stdio.h>
using namespace odesk::video;

#define CHECK(x) do { if (!(x)) { fprintf(stderr,"09A failed line %d\n",__LINE__); return 1; } } while (0)
int main() {
    TexturePlan path{};
    TextureRef surface{123,4,5,0x10de};
    CHECK(surface.supports(nvenc) && !surface.supports(qsv) && !surface.supports(amf));
    surface.vendor=0x8086;
    CHECK(surface.supports(qsv) && !surface.supports(nvenc));
    surface.vendor=0x1002;
    CHECK(surface.supports(amf) && !surface.supports(qsv));
    surface.handle=0;
    CHECK(!surface.supports(amf));
    CHECK(path.try_native(amf,1920,1080) && !path.try_native(amf,640,359));
    CHECK(!path.try_native(software,1920,1080));
    path.reject();
    CHECK(!path.try_native(amf,1920,1080)); // older card without usable sharing
    path={};
    for (unsigned n=0;n<10;++n) {
        CHECK(path.lost(false));
        path.published();
    }
    CHECK(path.try_native(amf,1920,1080) && path.device_losses==0);
    for (unsigned n=0;n<3;++n) {
        CHECK(path.lost(true));
        path.published();
    }
    CHECK(!path.try_native(qsv,1280,720) && !path.retries);
    for (unsigned n=0;n<8;++n) CHECK(path.lost(true));
    CHECK(!path.lost(true));
    puts("09B adapter, odd layout, legacy fallback, reset and retry limits passed");
    constexpr Limits full{1920,1080,30};
    Paths tx{};
    Caps rx{};
    constexpr unsigned gpu_backends[]={nvenc,amf,qsv};
    for (auto backend : gpu_backends) {
        Paths driver{};
        driver.caps={3,3,automatic,full};
        driver.backends[hevc]=driver.backends[avc]=1u<<backend;
        Caps peer{3,3,automatic,full};
        CHECK(choose(driver,peer,full,false).encoder==backend);
        driver.remove(hevc,backend);
        CHECK(choose(driver,peer,full,false).format==avc);
        driver.remove(avc,backend);
        CHECK(choose(driver,peer,full,false).encoder==built_in);
    }
    CHECK(choose(tx,rx,full,true).format==avc);
    CHECK(!choose(tx,rx,{4096,4096,30},false).format);
    CHECK(!choose(tx,rx,{1919,1080,30},false).format);
    CHECK(!choose(tx,rx,{1920,1080,61},false).format);
    // All directional intersections, including a peer which can only decode.
    for (unsigned send=1;send<=7;++send) for (unsigned receive=1;receive<=7;++receive)
        for (unsigned required=0;required<=av1;++required) {
            tx.caps={send,send,automatic,full};
            rx={receive,receive,required,full};
            for (unsigned f=1;f<=3;++f) tx.backends[f]=(send&bit(f)) ? 2 : 0;
            const auto best=choose(tx,rx,full,true);
            const unsigned common=send&receive;
            const auto expected=required ? ((common&bit(required)) ? required : 0) :
                (common&4) ? av1 : (common&2) ? hevc : (common&1) ? avc : automatic;
            CHECK(best.format==expected);
        }
    tx.caps={7,7,automatic,full};
    rx={7,7,automatic,full};
    CHECK(choose(tx,rx,full,false).format==hevc);
    CHECK(choose(tx,rx,full,true).format==av1);
    CHECK(choose(tx,rx,full,true,0,hevc).format==hevc);
    CHECK(choose(tx,rx,full,true,6).format==avc);
    CHECK(choose(tx,rx,{1920,1080,60},true).encoder==built_in);
    CHECK(choose(tx,rx,{1280,720,60},true).format==av1);
    CHECK(choose(tx,rx,{2048,720,30},true).format==avc);
    rx.hardware=1;
    CHECK(choose(tx,rx,full,true).format==avc);
    rx.required=hevc;
    tx.caps.required=av1;
    CHECK(!choose(tx,rx,full,false).format);
    tx.caps.required=automatic;
    tx.backends[hevc]|=1u<<amf;
    tx.remove(hevc,nvenc);
    CHECK(choose(tx,rx,full,true).encoder==amf);
    tx.remove(hevc,amf);
    CHECK(!choose(tx,rx,full,true).format);
    rx.required=automatic;
    CHECK(choose(tx,rx,full,true).format==avc);
    tx.remove(avc,nvenc);
    CHECK(choose(tx,rx,full,true).encoder==built_in);
    tx.backends[av1]=1u<<software;
    tx.caps.hardware=0;
    rx.required=av1;
    CHECK(!choose(tx,rx,full,true).format);
    CHECK(choose(tx,rx,full,false).encoder==software);
    rx.formats=8;
    CHECK(!rx.valid());
    rx={1,2,automatic,full};
    CHECK(!rx.valid());
    Limits high{1920,1080,120};
    for (unsigned f=avc;f<=av1;++f) {
        Paths both{};
        both.caps={bit(f),bit(f),f,high};
        both.backends[f]=1u<<nvenc;
        Caps sink=both.caps;
        CHECK(fast_pair(both,sink,high,0,0));
        CHECK(!fast_pair(both,sink,high,bit(f),0));
        CHECK(!fast_pair(both,sink,{2560,1440,120},0,0));
        sink.limit.fps=60;
        CHECK(!fast_pair(both,sink,high,0,0));
        sink.limit=high;
        sink.hardware=0;
        CHECK(!fast_pair(both,sink,high,0,0));
        both.remove(f,nvenc);
        CHECK(!fast_pair(both,both.caps,high,0,0));
    }
    puts("09A directional format matrix, strict choice, pixel rate, driver isolation and relay passed");
}
