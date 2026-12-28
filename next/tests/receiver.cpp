#include "adapters/screen/mac_keys.hpp"
#include "adapters/screen/avcc.hpp"
#include "session/screen_wait.hpp"
#include "session/presentation.hpp"
#include "adapters/channel/pacing.hpp"
#include <stdio.h>
using namespace odesk::screen;
#define CHECK(...) do { if (!(__VA_ARGS__)) { fprintf(stderr,"05B failed line %d\n",__LINE__); return 1; } } while (0)

int main() {
    constexpr unsigned scales[]={96,120,144,192,288,96};
    for (const unsigned dpi : scales) {
        // One physical-pixel coordinate space, even on an odd client size.
        const auto fit=Viewport::fit(801*dpi/96,603*dpi/96,1920,1080);
        Point mapped{};
        CHECK(fit.top>0 && !fit.map(fit.left,fit.top-1,mapped));
        CHECK(fit.map(fit.left,fit.top,mapped) && mapped==Point{0,0});
        CHECK(fit.map(fit.left+fit.width-1,fit.top+fit.height-1,mapped) &&
              mapped==Point{65535,65535});
        CHECK(!fit.map(fit.left+fit.width,fit.top,mapped));
    }
    SurfaceKey key{1,1,11,1,1280,720,60};
    Presentation clock;
    CHECK(clock.bind(key,0) && clock.ready(0) && !clock.measured);
    clock.expect(0);
    clock.queued(2);
    clock.decoded(0,2,4);
    clock.presented(4,5);
    CHECK(!clock.ready(20) && clock.ready(21));
    clock.decoded(11,19,23); // decode success alone is not presentation
    CHECK(clock.tick(1000) && clock.last.presented==1 && clock.last.decoded==2);
    CHECK(clock.last.depth==2 && clock.last.queue_ms==8 && clock.last.decode_ms==4);
    CHECK(clock.tick(6000) && !clock.last.presented && !clock.longest);
    clock.expect(6000);
    CHECK(clock.tick(7000) && clock.last.freeze_ms==1000);
    clock.presented(7100,7110);
    CHECK(clock.longest==1110 && !clock.ready(7111));
    key.width=1920; key.height=1080; ++key.epoch;
    CHECK(clock.bind(key,7111) && !clock.measured && !clock.last.decoded && clock.ready(7111));
    CHECK(!clock.bind(key,7112));
    key.hz=144;
    CHECK(clock.bind(key,7113));
    clock.presented(7113,7114);
    CHECK(!clock.ready(7119) && clock.ready(7120));
    ++key.monitor;
    CHECK(clock.bind(key,7119) && clock.ready(7119));
    clock.hide(7120);
    CHECK(!clock.ready(20000) && !clock.tick(20000) && clock.longest==1110);
    CHECK(clock.bind(key,20001) && !clock.measured && clock.ready(20001));
    ++key.display;
    CHECK(clock.bind(key,20002));
    ++key.generation;
    CHECK(clock.bind(key,20003) && Presentation::rate(0)==60 && Presentation::rate(599)==60);
    for (unsigned hz=24;hz<=144;hz+=24) {
        Presentation paced;
        key.hz=hz;
        paced.bind(key,0);
        for (unsigned t=0;t<10000;++t) if (paced.ready(t)) paced.presented(t,t);
        CHECK(paced.total_presented==hz*10);
    }
    puts("09C refresh, layout, display isolation, idle, suspension and freeze clocks passed");
    odesk::channel::ScreenPacer budget;
    CHECK(!budget.reset(true,0,0) && !budget.reset(false,2200000,0) && !budget.reset(true,2200001,0));
    CHECK(budget.reset(true,2200000,0) && budget.allow(0,8192) && !budget.allow(0,1));
    CHECK(budget.video_limit(0) == 1760000);
    for (unsigned ms=1; ms<=1000; ++ms) CHECK(budget.allow(ms,220) && !budget.allow(ms,1));
    CHECK(budget.allow(60000,8192) && !budget.allow(60000,1));
    CHECK(budget.reset(true,1100000,60000) && budget.allow(60000,8192));
    CHECK(!budget.allow(60001,111) && budget.allow(60001,110));
    CHECK(budget.reset(false,0,60001) && budget.allow(60001,8192) && budget.allow(60001,8192));
    {
        using odesk::channel::VideoLease;
        VideoLease grant;
        CHECK(!grant.parse("0 1 10000 1") && !grant.parse("1 0 10000 1"));
        CHECK(!grant.parse("1 2 10000 -1") && !grant.parse("1 2 10000 2200001"));
        CHECK(!grant.parse("1 2 10000 0 extra") && !grant.parse("1 2  0"));
        CHECK(!grant.parse("4294967296 2 10000 0") && !grant.parse("1 9007199254740992 10000 1"));
        CHECK(grant.parse("1 42 1700000015000 800000"));
        constexpr uint64_t wall = 1700000000000ull;
        CHECK(!budget.reset(true,1,0,0));
        CHECK(budget.reset(true,1,0) && budget.leased_generation() == 1);
        CHECK(!budget.allow(0,1) && !budget.video_limit(1000));
        CHECK(!budget.apply({2,999,wall+15000,100000},1000,wall+1000));
        CHECK(budget.apply(grant,1000,wall+1000));
        CHECK(budget.video_limit(1000) == 800000 && !budget.allow(1000,1));
        CHECK(budget.allow(1010,1000) && !budget.allow(1010,1));
        CHECK(!budget.apply(grant,1010,wall+1010) && !budget.allow(1010,1));
        // Renewal accrues at the old rate, without creating extra credit.
        CHECK(budget.apply({1,43,wall+16020,1600000},1020,wall+1020));
        CHECK(!budget.allow(1020,1001) && budget.allow(1020,1000));
        CHECK(budget.allow(1021,200) && !budget.allow(1021,1));
        CHECK(budget.apply({1,44,wall+17000,400000},2000,wall+2000));
        CHECK(!budget.allow(2000,1) && budget.allow(2001,50));
        CHECK(!budget.apply(grant,2001,wall+2001)); // a stale revision cannot restore the high rate
        CHECK(budget.apply({1,45,wall+17001,0},2001,wall+2001));
        CHECK(!budget.video_limit(2010) && !budget.allow(2010,1));
        // The pipe consumed all but one millisecond; the deadline is exclusive.
        CHECK(budget.apply({1,46,wall+2101,400000},2100,wall+2100));
        CHECK(!budget.allow(2100,1) && !budget.allow(2101,1));
        CHECK(budget.apply({1,47,wall+90000,800000},3000,wall+3000));
        CHECK(budget.allow(17999,8192) && !budget.allow(18000,1));
        CHECK(budget.apply({1,48,wall+19000,800000},18000,wall+18000));
        CHECK(!budget.allow(18000,1) && budget.allow(18001,100));
        CHECK(budget.apply({1,49,wall+18002,800000},18002,wall+18002));
        CHECK(!budget.allow(18003,1)); // late grant supersedes the older still-live one
        CHECK(budget.reset(false,0,19000,2) && !budget.leased_generation());
        CHECK(!budget.apply({1,50,wall+20000,0},19000,wall+19000) && budget.allow(19000,8192));
        CHECK(budget.reset(false,2,19000,2) && !budget.allow(19000,1));
        CHECK(budget.apply({2,1,wall+30000,400000},19000,wall+19000));
        CHECK(budget.allow(19100,5000) && !budget.allow(19100,1));
        CHECK(budget.reset(true,1,20000,3) && !budget.allow(20000,1));
        CHECK(!budget.apply({1,51,wall+30000,800000},20000,wall+20000));
        CHECK(budget.apply({3,1,wall+30000,400000},20000,wall+20000));
        CHECK(!budget.allow(20000,1) && budget.allow(20100,5000));
    }
    Wait first;
    CHECK(first.poll(90000,true) == Action::none);
    first.admit(90000);
    CHECK(first.poll(94999,false) == Action::none && first.blocked());
    CHECK(first.poll(95000,false) == Action::refresh && first.blocked());
    CHECK(first.poll(100000,false) == Action::none && first.poll(109999,false) == Action::none);
    CHECK(first.poll(110000,false) == Action::end && first.notice == Notice::first_timeout);
    Wait peer;
    peer.admit(1);
    peer.show(50);
    for (uint64_t t = 1000; t <= 30000; t += 1000) {
        peer.progress(t);
        CHECK(peer.poll(t,false) == Action::none && !peer.blocked());
    }
    CHECK(peer.poll(34999,false) == Action::none);
    CHECK(peer.poll(35000,false) == Action::refresh && peer.blocked() && peer.notice == Notice::silent);
    peer.progress(41000);
    CHECK(peer.poll(44999,false) == Action::none && peer.blocked());
    CHECK(peer.poll(45000,false) == Action::end && peer.notice == Notice::offline);
    Wait stalled;
    stalled.admit(10);
    stalled.show(20);
    stalled.fragment(1000);
    CHECK(stalled.poll(3999,false) == Action::none && !stalled.blocked());
    CHECK(stalled.poll(4000,false) == Action::refresh && stalled.blocked());
    for (uint64_t t = 5000; t < 16000; t += 1000) {
        CHECK(stalled.fragment(t) && stalled.progress(t));
        CHECK(stalled.poll(t,false) == Action::none && stalled.blocked());
    }
    CHECK(stalled.progress(15999) && !stalled.show(16000));
    CHECK(stalled.poll(16000,false) == Action::end && stalled.notice == Notice::media_error);
    CHECK(!stalled.show(16001) && stalled.blocked());
    Wait stalled_hidden;
    stalled_hidden.admit(10);
    CHECK(stalled_hidden.show(20) && stalled_hidden.fragment(1000));
    stalled_hidden.resume(31050,30000);
    CHECK(stalled_hidden.poll(33999,false) == Action::none);
    CHECK(stalled_hidden.poll(34000,false) == Action::refresh && stalled_hidden.blocked());
    CHECK(stalled_hidden.progress(36000) && stalled_hidden.blocked());
    CHECK(stalled_hidden.show(38999) && !stalled_hidden.blocked());
    CHECK(stalled_hidden.poll(43998,false) == Action::none);
    CHECK(stalled_hidden.poll(43999,false) == Action::refresh && stalled_hidden.blocked());
    stalled_hidden.admit(45000);
    CHECK(!stalled_hidden.painted && !stalled_hidden.asked && stalled_hidden.blocked());
    CHECK(stalled_hidden.poll(49999,false) == Action::none && stalled_hidden.show(49999));
    CHECK(!stalled_hidden.progress(49998) && stalled_hidden.notice == Notice::interrupted);
    Wait late;
    late.admit(0);
    CHECK(!late.show(20000) && late.notice == Notice::first_timeout);
    late.admit(25000);
    CHECK(late.show(25001) && !late.progress(40001) && late.notice == Notice::offline);
    Wait control;
    control.admit(500);
    control.show(800);
    control.progress(5500);
    CHECK(control.poll(5500,true) == Action::check_control && !control.asked);
    // Control readiness is missing, but the peer keeps responding.
    for (uint64_t t = 6500; t <= 20500; t += 1000) CHECK(control.progress(t));
    CHECK(control.poll(20500,true) == Action::view_only && control.blocked());
    control.show(20501);
    CHECK(control.blocked() && control.notice == Notice::view_only);
    Wait resume;
    resume.admit(10);
    resume.show(20);
    resume.resume(80020,80000);
    CHECK(resume.poll(80021,false) == Action::none && !resume.blocked());
    CHECK(resume.poll(85020,false) == Action::refresh);
    resume.show(86000);
    CHECK(!resume.blocked() && !resume.asked);
    Point p{};
    auto r = Viewport::fit(2000,2000,1920,1080);
    CHECK(r.left == 0 && r.top == 437 && r.width == 2000 && r.height == 1125);
    CHECK(!r.map(0,436.99,p) && !r.map(2000,999,p) && !r.map(1,1562,p));
    CHECK(r.map(0,437,p) && p == Point{0,0});
    CHECK(r.map(1999.9,1561.8,p) && p == Point{65535,65535});
    r = Viewport::fit(2000,1000,640,359);
    CHECK(r.top == 0 && !r.map(0,512,p) && !r.map(-1,512,p));
    CHECK(r.map(1000,500,p) && pixel(p.y,359) == 179 && pixel(p.x,640) == 320);
    CHECK(!Viewport::fit(0,0,1,1).map(0,0,p));
    for (unsigned w = 16; w <= 4096; w += 7)
        for (unsigned i = 0; i < w; ++i) CHECK(pixel(normalize(i,w),w) == i);
    CHECK(shortcut(0) == 'A' && shortcut(8) == 'C' && shortcut(9) == 'V' && shortcut(55) == 17);
    CHECK(shortcut(123) == 37 && shortcut(126) == 38 && shortcut(111) == 123 && !shortcut(255));
    CHECK(!Event{0xff,true}.valid() && !Event{unicode_text,true,{},0xd800}.valid());
    CHECK(!Event{unicode_text,true,{},0x110000}.valid() && !Event{wheel,true,{},1201}.valid());
    CHECK(!Event{65,true,{1,2}}.valid() && !Event{release_all,true}.valid());

    CHECK(capture_exit(36,true,true,true) && capture_exit(76,true,true,true));
    CHECK(!capture_exit(36,false,true,true) && !capture_exit(36,true,true,false));
    CHECK(!capture_exit(36,true,false,true) && !capture_exit(13,true,true,true));
    Events play;
    play.focus(true);
    play.capture(true,true);
    CHECK(!play.physical && !play.relative && !play.push(Event::delta(2,2)));
    CHECK(!Event::delta(0,0).valid() && !Event{65,true,{},0,true}.valid());
    CHECK(!Event{move,false,{0,2},0,true}.valid());
    play.configure(true,1920,1080);
    CHECK(!play.push(Event::delta(-2,3)));
    play.capture(true,true);
    CHECK(play.physical && play.relative);
    CHECK(play.flush([](Event e){return e.key==release_all;}));
    for (unsigned n=0;n<1000;++n) CHECK(play.push(Event::delta(3,-4)));
    CHECK(play.flush([](Event e){return e.relative && e.dx()==3000 && e.dy()==-4000;},100));
    CHECK(play.push(Event::delta(-1,8)));
    CHECK(play.flush([](Event){return false;},102));
    CHECK(play.push(Event::delta(1,-8)));
    CHECK(play.flush([](Event){return false;},104));
    CHECK(play.push(Event::delta(-11,-22)));
    CHECK(play.flush([](Event e){return e.dx()==-11 && e.dy()==-22;},104,true));
    CHECK(play.push(Event::delta(1,2)));
    CHECK(play.flush([](Event){return false;},111,true));
    CHECK(play.push({'W',true}));
    unsigned ordered=0;
    CHECK(play.flush([&](Event e){return ++ordered==1 ? e.relative : e.key=='W';},112,true));
    CHECK(ordered==2);
    play.focus(false);
    CHECK(!play.relative && !play.physical && play.flush([](Event e){return e.key==release_all;}));
    play.focus(true);
    CHECK(!play.relative && !play.physical);
    play.capture(true,false);
    CHECK(play.physical && !play.relative);
    play.capture(false,true);
    CHECK(!play.physical && play.relative);
    play.configure(false,0,0);
    CHECK(!play.relative && !play.physical);
    puts("11A relative motion accumulation, ordered edges, capture and blur passed");
    Events input;
    input.focus(true);
    CHECK(!input.push({17,true}));
    input.configure(true,1920,1080);
    Shortcuts keys;
    keys.update(input,55,true);
    keys.update(input,59,true);
    keys.update(input,55,false);
    keys.update(input,59,false);
    for (unsigned i = 0; i < 256; ++i) CHECK(input.push({move,false,{i,i}}));
    CHECK(input.push({left_button,true,{1,1}}) && input.push({move,false,{9,9}}));
    Event expected[] = {{17,true},{17,false},{move,false,{255,255}},{left_button,true,{1,1}},{move,false,{9,9}}};
    unsigned i = 0;
    CHECK(input.flush([&](Event e) { return i < 5 && expected[i++] == e; }) && i == 5);
    input.push({65,true});
    input.focus(false);
    CHECK(!input.push({66,true}));
    input.focus(true);
    CHECK(input.flush([&](Event e) { ++i; return e.key == release_all; }) && i == 6);
    CHECK(input.push({move,false,{1,1}}));
    CHECK(input.flush([](Event e){ return e.point.x == 1; },100));
    CHECK(input.push({move,false,{2,2}}));
    CHECK(input.flush([](Event){ return false; },104));
    CHECK(input.push({move,false,{3,3}}));
    CHECK(input.flush([&](Event e){ ++i; return e.point.x == 3; },108) && i == 7);
    CHECK(input.push({move,false,{4,4}}) && input.push({17,false}));
    CHECK(input.flush([&](Event){ ++i; return true; },109) && i == 9);
    input.push({65,true});
    input.configure(false,0,0);
    CHECK(input.flush([](Event){ return false; }));
    input.configure(true,640,359);
    for (unsigned n = 0; n < 128; ++n) CHECK(input.push({unicode_text,true,{},0x4e2d}));
    CHECK(!input.push({16,false}) && input.flush([](Event e){ return e.key == release_all; }));
    CHECK(input.push({16,true}) && input.flush([](Event e){ return e.key == 16 && e.down; }));

    Held held;
    int balance = 0;
    auto emit = [&](Event e) { balance += e.down ? 1 : -1; return true; };
    CHECK(held.apply({16,true},emit) && held.apply({16,true},emit) && held.apply({17,false},emit));
    CHECK(held.apply({middle_button,true},emit) && balance == 2);
    CHECK(!held.clear([](Event){ return false; }));
    CHECK(held.clear(emit) && held.clear(emit) && balance == 0);

    uint8_t bytes[] = {0,0,0,1,0x67,1,2,0,0,1,0x68,2,0,0,1,0x65,3,4};
    Unit u{bytes,sizeof(bytes),320,180,true,1};
    Avcc avc;
    uint8_t out[64]{};
    CHECK(avc.parse(u,out,64) && avc.sps_size == 3 && avc.pps_size == 2 && avc.size == 7);
    CHECK(out[3] == 3 && out[4] == 0x65 && out[6] == 4 && !avc.parse(u,out,6));
    u.key = false;
    CHECK(!avc.parse(u,out,64));
    u.bytes += 12; u.size -= 12; u.bytes[3] = 0x41;
    CHECK(avc.parse(u,out,64) && avc.size == 7);
    u.size = 3;
    CHECK(!avc.parse(u,out,64));
    uint8_t hevc[]={0,0,1,64,1,3,0,0,1,66,1,4,0,0,1,68,1,5,0,0,1,38,1,6};
    u={hevc,sizeof(hevc),320,180,true,1,true};
    CHECK(avc.parse(u,out,64) && avc.vps_size==3 && avc.size==7 && out[4]==38);
    CHECK(!avc.parse(u,out,6));
    hevc[4]=0;
    CHECK(!avc.parse(u,out,64));
    u.bytes+=6; u.size-=6;
    CHECK(!avc.parse(u,out,64));
    u.bytes+=12; u.size-=12; u.key=false; u.bytes[3]=2;
    CHECK(avc.parse(u,out,64) && avc.size==7);
    puts("05B/C + 07B viewport, keys, release, Annex B, first picture and liveness clocks passed");
    puts("08A native video leases, revisions, expiry, pacing, direct and relay handoff passed");
}
