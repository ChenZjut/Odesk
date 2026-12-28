#include "session/formats.hpp"
#include <stdio.h>
using namespace odesk::video;

#define CHECK(x) do { if (!(x)) { fprintf(stderr,"09A failed line %d\n",__LINE__); return 1; } } while (0)
int main() {
    constexpr Limits full{1920,1080,30};
    Paths tx{};
    Caps rx{};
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
    puts("09A directional format matrix, strict choice, pixel rate, driver isolation and relay passed");
}
