#include "adapters/screen/mac_keys.hpp"
#include "adapters/screen/avcc.hpp"
#include "session/screen_wait.hpp"
#include <stdio.h>
using namespace odesk::screen;
#define CHECK(...) do { if (!(__VA_ARGS__)) { fprintf(stderr,"05B failed line %d\n",__LINE__); return 1; } } while (0)

int main() {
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
    CHECK(stalled.poll(4000,false) == Action::refresh && stalled.blocked());
    stalled.progress(15999);
    CHECK(stalled.poll(16000,false) == Action::end && stalled.notice == Notice::media_error);
    Wait control;
    control.admit(500);
    control.show(800);
    control.progress(5500);
    CHECK(control.poll(5500,true) == Action::check_control && !control.asked);
    control.progress(20500);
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
    CHECK(!input.push({16,false}) && !input.flush([](Event){ return true; }));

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
    puts("05B/C viewport, keys, release, Annex B, first picture and liveness clocks passed");
}
