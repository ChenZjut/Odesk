#include "session/cadence.hpp"
#include "session/office.hpp"
#include "session/scene.hpp"
#include "session/send_queue.hpp"
#include "adapters/channel/pacing.hpp"
#include <stdio.h>

using namespace odesk::screen;
#define CHECK(...) do { if (!(__VA_ARGS__)) { fprintf(stderr,"08B failed line %d\n",__LINE__); return false; } } while (0)

namespace {
constexpr unsigned pool = 1760000;

bool scenes() {
    SceneHost host;
    SceneClient c;
    c.select(Scene::performance,true);
    CHECK(c.poll(100)==SceneClient::none);
    c.select(Scene::game,true);
    c.bind(1);
    CHECK(c.q==2 && c.poll(300)==SceneClient::send);
    c.bind(1);
    CHECK(c.poll(400)==SceneClient::none);
    CHECK(host.set(2,Scene::game,false)==Feedback::refused);
    CHECK(host.set(1,Scene::performance,true)==Feedback::refused);
    CHECK(host.set(2,Scene::game,true)==Feedback::refused);
    Effect e{0,1,800000,20,20,Scene::office,Limit::relay};
    CHECK(c.receive(500,1,2,Feedback::refused,e) && !c.save);
    CHECK(c.poll(500)==SceneClient::query && c.poll(501)==SceneClient::none);
    CHECK(c.receive(550,1,2,Feedback::snapshot,e) && c.state==Pending::refused && !c.save);
    CHECK(!c.receive(600,1,1,Feedback::applied,e));
    // Both requests reached the host. The accepted A was never observed.
    c={}; host={};
    c.select(Scene::performance,true);
    c.bind(1);
    CHECK(c.poll(100)==SceneClient::send && host.set(1,c.wanted,true)==Feedback::applied);
    c.select(Scene::game,true);
    CHECK(c.poll(200)==SceneClient::send && host.set(2,c.wanted,false)==Feedback::refused);
    e={1,2,pool,30,30,Scene::performance,Limit::relay};
    CHECK(c.receive(500,1,2,Feedback::refused,e) && c.poll(500)==SceneClient::query);
    CHECK(!c.receive(600,1,1,Feedback::applied,e) && c.confirmed.scene==Scene::office);
    ++e.serial;
    CHECK(c.receive(700,1,2,Feedback::snapshot,e) && c.confirmed.scene==Scene::performance && !c.save);
    c.select(Scene::office,true);
    CHECK(c.poll(800)==SceneClient::send && c.poll(3799)==SceneClient::none);
    CHECK(c.poll(3800)==SceneClient::query && c.poll(5799)==SceneClient::none);
    e={3,4,pool,30,30,Scene::office,Limit::relay};
    CHECK(!c.receive(4000,1,3,Feedback::applied,e));
    CHECK(c.poll(5800)==SceneClient::none && c.state==Pending::unknown);
    CHECK(!c.receive(5801,1,3,Feedback::snapshot,e) && !c.save);
    CHECK(c.poll(6000,true)==SceneClient::query);
    CHECK(!c.receive(6050,1,3,Feedback::snapshot,e));
    CHECK(c.receive(6100,1,4,Feedback::snapshot,e) && !c.save);
    c.select(Scene::game,true);
    CHECK(c.poll(6200)==SceneClient::send);
    e={5,5,480000,10,10,Scene::game,Limit::background};
    CHECK(!c.receive(6250,2,5,Feedback::applied,e));
    CHECK(c.receive(6300,1,5,Feedback::applied,e) && c.save);
    c.save=false;
    CHECK(!c.receive(6301,1,5,Feedback::applied,e));
    e.serial=6;
    CHECK(c.receive(6400,1,5,Feedback::sample,e) && !c.save);
    c.bind(2);
    CHECK(!c.receive(6500,1,5,Feedback::sample,e) && c.poll(6500)==SceneClient::query);
    Cadence rate;
    CHECK(rate.begin({},false) && rate.budget(1800000));
    rate.view(Tier::active,192,false);
    CHECK(rate.plan().capture==30);
    rate.prefer(Scene::performance);
    CHECK(rate.plan().capture==60);
    rate.view(Tier::background,192,true);
    rate.prefer(Scene::game);
    CHECK(rate.plan().capture==10 && rate.constraint()==Limit::background);
    puts("10C B03 latest intent, delayed receipt, authoritative snapshot, timeout, save and caps passed");
    return true;
}

bool performance() {
    Attention late;
    late.initial(Tier::background,192);
    late.tick(750); // first paint delayed by setup and relay
    CHECK(late.tier==Tier::background && late.dpi==192);
    late.request(1200,Tier::active,96);
    late.tick(1279);
    CHECK(late.tier==Tier::background);
    late.tick(1280);
    CHECK(late.tier==Tier::active);
    late.request(1500,Tier::background,96);
    late.tick(1999);
    CHECK(late.tier==Tier::active);
    late.tick(2000);
    CHECK(late.tier==Tier::background);
    Attention v;
    Cadence c;
    CHECK(c.begin({},false) && c.budget(1800000));
    for (unsigned t=0;t<2000;t+=100) {
        v.request(t,t%200 ? Tier::active : Tier::background,t%200 ? 96 : 192);
        v.tick(t);
        CHECK(v.tier==Tier::active && v.dpi==96);
    }
    v.request(2000,Tier::background,192);
    v.tick(2200);
    CHECK(v.dpi==192 && v.tier==Tier::active && c.view(v.tier,v.dpi,false));
    CHECK(c.plan().capture==30 && c.plan().target==60);
    CHECK(!c.view(v.tier,138,false)); // scaling noise near 150%
    Office o;
    for (unsigned t=2200;t<12200;t+=50) {
        o.input(t,true);
        o.image(t+5,false);
        c.view(v.tier,v.dpi,o.motion(t)!=Motion::steady);
        CHECK(o.motion(t)==Motion::scroll && c.plan().capture==60 && !o.take(t+45,pool,true));
    }
    CHECK(o.take(12400,pool,true) && !o.take(12401,pool,true));
    CHECK(o.motion(12849)==Motion::scroll && o.motion(12850)==Motion::steady);
    CHECK(!o.drag(12900));
    o.button(true);
    for (unsigned t=13000;t<16000;t+=50) {
        CHECK(o.drag(t));
        o.image(t+1,true);
        CHECK(o.motion(t+1)==Motion::drag && !o.take(t+2,pool,true));
    }
    o.button(false);
    CHECK(!o.drag(16000) && o.take(16200,pool,true));
    o.modifier(true);
    o.input(16300,true);
    o.image(16350,true);
    o.modifier(false);
    CHECK(o.motion(16400)==Motion::zoom);
    v.tick(16400);
    CHECK(v.tier==Tier::background && c.view(v.tier,v.dpi,true));
    CHECK(c.plan().capture==10 && c.plan().bps==480000);
    v.request(16401,Tier::active,96);
    v.tick(16799);
    CHECK(v.tier==Tier::background);
    v.tick(16800);
    CHECK(v.tier==Tier::active && c.view(v.tier,v.dpi,false) && c.plan().capture==60);
    c.view(Tier::wall,192,true);
    for (unsigned t=17000;t<37000;t+=500) c.presented(t,{500,200,1000,60000});
    CHECK(c.plan().capture==2 && c.plan().bps==128000);
    c.view(Tier::active,96,false);
    CHECK(c.plan().capture==60 && c.plan().bps==1800000);
    StableRate rate;
    CHECK(rate.apply(0,pool)==pool);
    for (unsigned t=1;t<20000;++t)
        CHECK(rate.apply(t,t%1000==1 ? 800000 : pool)==800000);
    CHECK(rate.apply(21000,pool)==pool);
    CHECK(rate.apply(21001,0)==0 && rate.apply(21002,pool)==pool);
    // A split lease can round up by one bit before the preview and
    // background workers release their shares. Do not serialize the holds.
    StableRate live;
    CHECK(live.apply(0,586666)==586666);
    CHECK(live.apply(10,586667)==586666);
    CHECK(live.apply(200,743905)==586666);
    CHECK(live.apply(300,743906)==586666);
    CHECK(live.apply(400,1037963)==586666);
    CHECK(live.apply(1210,1037963)==586666);
    CHECK(live.apply(1400,1037963)==743905);
    CHECK(live.apply(1599,1037963)==743905);
    CHECK(live.apply(1600,1037963)==1037963);
    CHECK(live.apply(1610,413090)==413090);
    CHECK(live.apply(1700,1037963)==413090);
    CHECK(live.apply(2899,413090)==413090);
    CHECK(live.apply(2900,1037963)==413090);
    CHECK(live.apply(4100,1037963)==1037963);
    puts("10B DPI 30 -> scroll 60 -> drag 60, focus 10 -> 60, wall 2, lease jitter stable");
    return true;
}

bool office() {
    Office o;
    CHECK(o.input(30000,true) && !o.input(30004,true));
    CHECK(o.warm(30300) && !o.take(30300,pool,true)); // wheel on an edge
    o.image(30310,false);
    o.image(30530,false);
    CHECK(!o.take(30600,pool,true) && !o.take(30770,pool,false));
    CHECK(!o.take(30770,100000,true) && o.take(30771,pool,true));
    CHECK(!o.take(31000,pool,true));
    o.image(31020,true);
    CHECK(!o.take(31300,pool,true)); // cooldown
    CHECK(o.take(31800,pool,true));
    o.image(32000,true);
    o.input(32001,false);
    CHECK(!o.take(33500,pool,true)); // key cancels old settling work
    o.image(34000,true);
    CHECK(!o.take(36000,pool,true)); // no stale replay
    o.image(37000,true);
    CHECK(!o.take(37250,0,true));
    CHECK(o.input(37500,true) && !o.take(37800,pool,true)); // new burst, no new image
    o.image(37801,false);
    o={}; // quota expiry, suspension or changed layout
    CHECK(!o.take(38800,pool,true));
    PointerChannel pointer;
    pointer.latest={Pointer::separate,1,65535};
    CHECK(pointer.ready(0) && pointer.latest.valid());
    pointer.commit(0,true);
    for (unsigned t=1;t<125;++t) {
        pointer.latest.x=t;
        CHECK(!pointer.ready(t));
    }
    CHECK(pointer.ready(125));
    pointer.commit(125,true);
    CHECK(pointer.sent.x==124 && !pointer.ready(10000));
    CHECK(!(Pointer{Pointer::separate,65536,0}.valid()) && !(Pointer{Pointer::embedded,0,1}.valid()));

    Cadence rate;
    CHECK(rate.begin({},true));
    rate.budget(pool);
    for (unsigned ms=1;ms<45000;ms+=200) rate.presented(ms,{1,0,300});
    CHECK(rate.plan().target==5);
    rate.idle(45000); rate.idle(75000);
    rate.wake(75001);
    CHECK(rate.plan().capture==6 && rate.plan().budget==30);
    for (unsigned ms=75002;ms<105000;ms+=100) rate.presented(ms,{1,0,4});
    CHECK(rate.plan().target==30);
    rate.budget(0);
    rate.wake(106000);
    CHECK(!rate.plan().capture);
    puts("10A scroll, detail, cursor, idle wake, recovery and budget passed");
    return true;
}

bool queue() {
    SendWindow w;
    Flight ack{};
    CHECK(!w.room(4,0) && !w.room(0,pool));
    Flight first{1,1,100,1,200,90000};
    first.barrier = true;
    CHECK(w.push(first) && !w.room(4,pool));
    CHECK(!w.push({1,2,101,2,201,200}) && !w.retire(2,1,100,ack));
    CHECK(!w.expired(199) && w.expired(200));
    CHECK(w.retire(1,1,100,ack) && !w.retire(1,1,100,ack));
    CHECK(w.push({1,2,101,2,201,8000}));
    CHECK(!w.room(4,320000,193) && w.room(4,320000,192));
    CHECK(!w.push({1,4,102,3,202,192}) && !w.push({1,3,101,3,202,192}));
    CHECK(w.push({1,3,102,3,202,192}) && !w.room(4,320000));
    CHECK(!w.retire(1,3,102,ack) && !w.retire(1,2,102,ack));
    CHECK(w.size()==2 && w.bytes()==8192 && w.expired(201));
    CHECK(w.retire(1,2,101,ack) && !w.expired(201) && w.expired(202));
    CHECK(w.retire(1,3,102,ack) && !w.bytes());
    // 30 fps source, fixed 100 ms RTT, ten seconds of continuous motion.
    for (unsigned depth = 1; depth <= 4; depth += 3) {
        unsigned sent = 0;
        for (unsigned t = 0; t < 10000; ++t) {
            if (w.size() && w.front().sent+100 <= t)
                CHECK(w.retire(1,w.front().serial,w.front().stamp,ack));
            if (t*30/1000 != (t+1)*30/1000 && w.room(depth,pool,2000)) {
                ++sent;
                CHECK(w.push({1,sent,t,t,t+1000,2000}));
            }
            CHECK(w.size()<=depth && w.bytes()<=8000 && !w.expired(t));
        }
        CHECK(sent == (depth == 1 ? 100u : 300u));
        w = {};
        CHECK(!w.retire(1,sent,9999,ack));
    }
    CaptureSlot slot{320,180,1,100};
    CHECK(!slot.stale(199) && slot.stale(200) && !CaptureSlot{}.stale(500));
    CHECK(Dispatch::fragment(true,320000)==512 && Dispatch::fragment(true,pool)==1760);
    CHECK(Dispatch::fragment(true,4000000)==2048 && Dispatch::fragment(false,pool)==4096);
    puts("08C bounded window, stale sample, layout and 100 ms RTT: 100 vs 300 frames passed");
    return true;
}

// One source, two independently scheduled consumers. The feedback below is
// deterministic simulated work, not a physical measurement of display FPS.
bool b04() {
    Cadence fast, slow;
    CaptureSchedule<2> source;
    odesk::channel::ScreenPacer link;
    CHECK(fast.begin({60,60,60},false));
    fast.budget(UINT32_MAX);
    unsigned captured = 0, direct = 0, relay = 0;
    for (unsigned t = 0; t < 110000; ++t) {
        if (t == 10000) {
            CHECK(link.reset(true,1,t,1));
            CHECK(slow.begin({60,30,60},true));
        }
        if (t >= 10000 && t < 100000 && !(t%5000)) {
            const bool weak = t >= 40000 && t < 70000;
            CHECK(link.apply({1,t/5000,1000000+t+15000,weak ? 800000u : pool},t,1000000+t));
            slow.budget(link.video_limit(t));
        }
        if (t == 100000) {
            CHECK(link.reset(false,0,t,2));
            slow.budget(0);
        }
        if (t == 101000) CHECK(!link.apply({1,999,1200000,pool},t,1101000));
        const unsigned expected = t < 10000 || t >= 100000 ? 0 :
                                  (t >= 40000 && t < 70000 ? 20 : 30);
        CHECK(fast.plan().target == 60 && slow.plan().target == expected);
        const unsigned needs[] = {fast.plan().capture,slow.plan().capture};
        const auto mask = source.poll(t,needs);
        CHECK(source.rate() == 60 && (!(mask&2) || (mask&1)));
        captured += mask != 0;
        if (mask&1) { ++direct; fast.presented(t,{3,0,4}); }
        if (mask&2) { ++relay; slow.presented(t,{5,0,19}); }
        if (t%1000 == 999) {
            CHECK(direct == 60 && captured == 60 && relay == expected);
            direct = relay = captured = 0;
        }
    }
    return true;
}

bool scheduling() {
    CaptureSchedule<4> group;
    unsigned needs[] = {60,30,24,7};
    unsigned actual[4]{};
    for (unsigned t = 0; t < 10000; ++t) {
        const auto mask = group.poll(t,needs,50);
        CHECK(group.rate() == 50);
        for (unsigned i = 0; i < 4; ++i) actual[i] += (mask>>i)&1;
    }
    CHECK(actual[0] == 500 && actual[1] == 300 && actual[2] == 240 && actual[3] == 70);
    needs[0] = 0;
    CHECK(!(group.poll(10000,needs)&1) && group.rate() == 30);
    needs[1] = needs[2] = needs[3] = 0;
    CHECK(!group.poll(10001,needs) && group.rate() == 0);
    needs[1] = 60;
    CHECK(group.poll(11000,needs) == 2);
    CHECK(group.poll(12000,needs) == 2);
    for (unsigned t = 12000; t <= 12016; ++t) CHECK(!group.poll(t,needs));
    CHECK(group.poll(12017,needs) == 2);
    return true;
}

bool limits() {
    Cadence r;
    CHECK(!r.begin({0,60,60},true) && !r.begin({60,61,60},false) && !r.begin({60,30,0},true));
    CHECK(r.begin({60,30,24},true));
    CHECK(!r.plan().target);
    r.budget(pool);
    CHECK(r.plan().target == 24 && r.plan().bps == pool);
    r.source(20);
    CHECK(r.plan().target == 20);
    r.source(60);
    CHECK(r.plan().target == 24);
    CHECK(r.begin({60,60,60},true));
    for (unsigned routes = 1; routes <= 4; routes *= 2) {
        r.budget(pool/routes);
        CHECK(r.plan().target == (routes == 1 ? 30 : routes == 2 ? 22 : 11));
    }
    r.budget(31999);
    CHECK(!r.plan().target && !r.plan().bps);
    r.budget(32000);
    CHECK(r.plan().target == 5);
    r.budget(0);
    r.presented(2500,{800,900,80});
    CHECK(!r.plan().target && !r.plan().capture);
    r.budget(pool);
    CHECK(r.plan().target == 30);
    CHECK(r.begin({17,60,60},false));
    r.budget(UINT32_MAX);
    CHECK(r.plan().target == 17);
    CHECK(r.begin({60,60,60},false));
    r.budget(480000);
    CHECK(r.plan().target == 16);
    return true;
}

// Six acknowledged changed frames per window, deliberately far below 55.
// Idle source time is never counted as queue or device work.
struct Series {
    Cadence r;
    uint64_t t = 0;
    void window(FrameCost cost) {
        for (unsigned i = 0; i < 6; ++i) {
            r.presented(t,cost);
            t += 200;
        }
    }
};

bool game() {
    Series a;
    auto& c=a.r;
    CHECK(c.begin({120,120,120},false));
    c.budget(UINT32_MAX);
    c.source(120);
    c.receiver_hz(144);
    c.prefer(Scene::game);
    CHECK(c.plan().target==60 && c.constraint()==Limit::device);
    c.encoder(true);
    CHECK(c.plan().capture==120 && c.plan().target==120);
    CaptureSchedule<2> source;
    unsigned needs[]={120,30},fast=0,slow=0,last=0;
    for (unsigned ms=0;ms<60000;++ms) {
        auto due=source.poll(ms,needs,120);
        if (due&1) {
            CHECK(!fast || (ms-last>=8 && ms-last<=9));
            last=ms;
            ++fast;
        }
        slow+=bool(due&2);
    }
    CHECK(fast==7200 && slow==1800);
    RefreshRetry retry;
    retry.image(98);
    retry.miss(100,true);
    CHECK(!retry.take(100,false,true) && retry.take(101,false,true));
    CHECK(!retry.take(102,false,true));
    retry.miss(110,true);
    CHECK(!retry.take(114,false,true));
    retry.miss(120,true);
    CHECK(!retry.take(121,true,true) && !retry.take(122,false,true));
    retry.miss(130,true);
    CHECK(!retry.take(131,false,false) && !retry.take(132,false,true));
    retry.miss(150,true);
    CHECK(!retry.take(151,false,true)); // no extra polls while idle
    CHECK(source.poll(70000,needs,120)&1);
    CHECK(!source.poll(70001,needs,120));
    c.receiver_hz(75);
    CHECK(c.plan().target==75 && c.constraint()==Limit::display);
    c.receiver_hz(120);
    c.source(60);
    CHECK(c.plan().target==60);
    c.source(120);
    c.prefer(Scene::office);
    CHECK(c.plan().target==60 && c.constraint()==Limit::none);
    c.prefer(Scene::game);
    c.view(Tier::background,96,false);
    CHECK(c.plan().target==10);
    c.view(Tier::active,96,false);
    CHECK(c.plan().target==120);
    for (unsigned n=0;n<6;++n) a.window({7,0,8,1000,0,2});
    CHECK(c.plan().target==120);
    a.window({12,0,4,1000,0,2});
    CHECK(c.plan().target==120);
    a.window({12,0,4,1000,0,2});
    CHECK(c.plan().target==96 && c.constraint()==Limit::device);
    for (unsigned n=0;n<9;++n) a.window({2,0,4,1000,0,2});
    CHECK(c.plan().target==120);
    c.encoder(false);
    CHECK(c.plan().target==60);
    for (unsigned streams=1;streams<=4;streams*=2) {
        CHECK(c.begin({120,120,120},true));
        c.encoder(true);
        c.receiver_hz(120);
        c.source(120);
        c.prefer(Scene::game);
        c.budget(pool/streams);
        CHECK(c.plan().target==(streams==1 ? 30 : streams==2 ? 22 : 11));
        CHECK(c.plan().bps==pool/streams);
    }
    puts("11A 120/30 Hz clock: 7200/1800 ticks; 120 -> 96 -> 120; TURN 30/22/11");
    return true;
}

// Fixed clock regression for the controller. Codec profiles are AU size,
// key interval and work fixtures, not claims about an installed encoder.
bool weak_matrix() {
    struct Profile { unsigned work, load, period; };
    constexpr Profile profiles[]={{8,100,120},{5,87,100},{6,73,90}};
    unsigned runs=0;
    constexpr Scene scenes[]={Scene::office,Scene::performance,Scene::game};
    constexpr unsigned requests[]={30,60};
    for (auto scene:scenes)
    for (auto codec:profiles)
    for (unsigned requested:requests)
    for (unsigned seed=1;seed<=3;++seed)
    for (unsigned test=0;test<6;++test) {
        Cadence rate;
        CHECK(rate.begin({requested,60,60},true));
        rate.prefer(scene);
        rate.budget(pool);
        unsigned low=pool, fps=30, before=0, after=0, changes=0, last=30;
        unsigned serial=0, good_seconds=0;
        for (unsigned sec=0;sec<90;++sec) {
            const bool disturbed=sec>=30 && sec<60;
            if (test==4) rate.prefer(!disturbed?scene:scene==Scene::office?Scene::performance:Scene::office);
            const auto start=sec*1000;
            if (test==5 && sec<30) {
                rate.idle(start);
                continue;
            }
            if (test==5 && sec==30) { rate.wake(start); CHECK(rate.plan().capture==30); }
            const auto ticks=rate.plan().capture;
            if (sec>=20 && sec<30) before+=ticks;
            if (sec>=80) after+=ticks;
            if ((sec<10 || (sec>=60 && sec<70)) && ticks>=27) ++good_seconds;
            for (unsigned i=0;i<ticks;++i) {
                auto p=rate.plan();
                CHECK(p.target<=30 && p.bps<=pool && p.budget==30);
                const auto jitter=(++serial*7+seed)%9;
                const bool key=serial%codec.period==seed;
                const auto bytes=p.bps*codec.load/(800*p.target);
                FrameCost f{codec.work,0,50+jitter,bytes,0,scene==Scene::game?2u:4u,key};
                if (key) { f.bytes*=8; f.paced_ms=250; f.return_ms+=160; }
                if (disturbed) {
                    if (test==0 && p.bps>900000) { f.blocked_ms=115; f.return_ms+=65; }
                    if (test==1) f.return_ms+=100;
                    // A cluster of late reliable deliveries. No fictitious
                    // packet counter is passed to the production controller.
                    if (test==2 && (serial+seed)%7<2) f.return_ms+=240;
                    low=lower(low,p.bps);
                    fps=lower(fps,p.target);
                    if (last!=p.target) { ++changes; last=p.target; }
                }
                rate.presented(start+i*1000/ticks,f);
            }
        }
        if (test==0) CHECK(low<=1000000 && fps<30 && changes<=12);
        if (test==1) CHECK(low==pool && fps<30 && changes<=7);
        if (test==2) CHECK(low<pool && fps<30);
        if (test==3 || test==4) CHECK(before==300 && good_seconds==20);
        CHECK(rate.plan().target==30 && rate.plan().bps==pool && after>=270);
        ++runs;
    }
    // A single OS scheduling stall during each recovery interval
    // must not turn borderline work into persistent device overload.
    Series host;
    CHECK(host.r.begin({60,30,60},true));
    host.r.budget(pool);
    for (unsigned j=0;j<2;++j) host.window({45,0,50,1500,0,4});
    CHECK(host.r.plan().target==24 && host.r.constraint()==Limit::device);
    for (unsigned j=0;j<16;++j) for (unsigned i=0;i<6;++i) {
        const auto work=i==0 ? 180u : (i%2 ? 28u : 34u);
        host.r.presented(host.t,{work,0,50,1500,0,4});
        host.t+=200;
    }
    CHECK(host.r.plan().target==30 && host.r.plan().bps==pool);
    EncoderRate enc;
    CHECK(enc.select(1,pool,true)==pool);
    CHECK(enc.select(100,800000,false)==800000);
    CHECK(enc.select(1100,880000,false)==800000);
    CHECK(enc.select(2250,1056000,false)==800000);
    CHECK(enc.select(3500,1267200,false)==1264000);
    CHECK(enc.select(3600,440000,false)==440000);
    CHECK(enc.select(4000,448000,false)==440000);
    CHECK(enc.select(7000,448000,false)==448000);
    odesk::channel::ScreenPacer link;
    CHECK(link.reset(true,2200000,0));
    link.shape(0,800000);
    CHECK(link.allow(0,4096) && !link.allow(0,1));
    link.shape(10,2200000);
    CHECK(link.allow(10,1000) && !link.allow(10,1));
    CHECK(link.allow(20,2200) && !link.allow(20,1));
    CHECK(link.reset(false,0,21) && link.allow(21,8192));
    printf("11B %u fixed timelines: bandwidth, delay, loss tails, cold, switch, idle; IDR pacing passed\n",runs);
    return true;
}

bool feedback() {
    Series a;
    auto& r = a.r;
    CHECK(r.begin({60,30,60},true));
    r.budget(pool);
    constexpr FrameCost clear{3,0,10}, weak{4,120,15};
    a.window(clear);
    a.window(weak);
    CHECK(r.plan().target == 30);
    r.budget(pool); // renewal between samples must not clear history
    a.window(weak);
    CHECK(r.plan().target == 24 && r.plan().bps == 1408000 && r.limitation() == Constraint::queue);
    for (unsigned i = 0; i < 3; ++i) a.window(clear);
    CHECK(r.plan().target == 27 && r.plan().bps == 1548800);
    a.window(weak);
    CHECK(r.plan().target == 24 && r.plan().bps == 1408000);
    for (unsigned i = 0; i < 4; ++i) a.window(clear);
    CHECK(r.plan().target == 24);
    for (unsigned i = 0; i < 5; ++i) a.window(clear);
    CHECK(r.plan().target == 30 && r.plan().bps == pool);

    // A stable RTT ceiling on the single-outstanding-AU transport is not
    // bandwidth loss. A slow encoder also must not charge the relay twice.
    for (unsigned i = 0; i < 4; ++i) a.window({2,0,50});
    CHECK(r.plan().target < 24 && r.plan().bps == pool && r.limitation() == Constraint::presentation);
    for (unsigned i = 0; i < 9; ++i) a.window(clear);
    CHECK(r.plan().target == 30);
    for (unsigned i = 0; i < 2; ++i) a.window({50,0,8});
    CHECK(r.plan().target == 24 && r.plan().bps == pool && r.limitation() == Constraint::device);
    CHECK(r.begin({60,60,60},false,r.device_limit()));
    r.budget(UINT32_MAX);
    CHECK(r.plan().target == 24 && r.plan().budget == 60);
    for (unsigned i = 0; i < 12; ++i) a.window(clear);
    CHECK(r.plan().target == 60);
    a.window(weak);
    r.interrupt();
    a.window(weak);
    CHECK(r.plan().target == 60);
    for (unsigned ms = 0; ms < 30000; ++ms) {
        r.idle(a.t+ms);
        CHECK(r.plan().target == 60 && r.plan().bps == 1800000);
        CHECK(r.plan().capture == (ms < 500 ? 60 : 10));
    }
    r.activity();
    CHECK(r.plan().capture == 60);
    a.t += 30000;
    for (unsigned i = 0; i < 30; ++i) a.window(clear);
    CHECK(r.plan().target == 60 && r.limitation() == Constraint::none);
    // At five requested frames/s, a 160 ms pacing wait still fits the
    // subscription. It must not be treated as a congested transport.
    CHECK(r.begin({5,60,60},true));
    r.budget(pool);
    for (unsigned i = 0; i < 8; ++i) a.window({4,0,10,43000,160});
    CHECK(r.plan().target == 5 && r.plan().bps == pool && r.limitation() == Constraint::none);
    return true;
}

// N5-B policy replay: fixed application grant. The link serialises each
// frame at 3/1/3 Mbps with no local queue, then we replay persistent local
// backpressure for the full middle phase. Both use a single outstanding AU.
enum class Condition { link, persistent, latency };
bool disturbance(Condition mode) {
    Cadence r;
    CaptureSchedule<1> source;
    CHECK(r.begin({60,30,60},true));
    unsigned initial = 0, restored = 0, lowest = 30, low_bps = pool;
    uint64_t next = 0;
    FrameCost cost{};
    for (unsigned ms = 0; ms < 90000; ++ms) {
        if (!(ms%5000)) r.budget(pool);
        if (ms < next) continue;
        if (next) {
            r.presented(ms,cost);
            initial += ms >= 20000 && ms < 30000;
            restored += ms >= 80000;
            next = 0;
        }
        const auto plan = r.plan();
        CHECK(plan.budget == 30 && plan.bps <= pool);
        const unsigned needs[] = {plan.capture};
        if (!source.poll(ms,needs)) continue;
        const bool weak = ms >= 30000 && ms < 60000;
        if (weak) {
            lowest = lower(lowest,plan.target);
            low_bps = lower(low_bps,plan.bps);
        }
        const unsigned bytes = plan.bps/(8*plan.target);
        const unsigned serial = bytes*8/(weak ? 1000 : 3000);
        if (mode == Condition::latency) {
            // Small, rapidly changing desktop. A delayed ACK alone must
            // lower only the outstanding-frame ceiling, not the byte grant.
            cost = {3,0,weak ? 150u : 50u,256};
            CHECK(plan.bps == pool);
        } else cost = {3,mode == Condition::persistent && weak ? 120u : 0u,8+serial,bytes};
        next = ms+cost.work_ms+cost.blocked_ms+cost.return_ms;
    }
    printf("08B %s: simulated ACKs %u -> %u per 10 s, low %u, final %u fps / %u bps\n",
           mode == Condition::persistent ? "persistent" : mode == Condition::link ? "1 Mbps" : "50/150/50 ms",
           initial,restored,lowest,r.plan().target,r.plan().bps);
    if (mode == Condition::latency) {
        CHECK(lowest <= 8 && initial >= 170 && initial < 200 && restored*10 >= 9*initial);
        return true;
    }
    CHECK(lowest < 30 && lowest >= 5 && low_bps <= 1000000);
    CHECK(initial == 300 && restored*10 >= 9*initial);
    CHECK(r.plan().target == 30 && r.plan().bps == pool);
    return true;
}
} // namespace

int main() {
    if (!weak_matrix() || !game() || !scenes() || !performance() || !office() || !queue() || !b04() || !scheduling() || !limits() || !feedback() ||
        !disturbance(Condition::link) || !disturbance(Condition::persistent) ||
        !disturbance(Condition::latency)) return 1;
    puts("08B B04 shared capture, lag, per-path limits, idle, cooldown and weak link recovery passed");
}
