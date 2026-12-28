// Linked only into screen_test. No Win32, capture or physical input capabilities.
#include "adapters/screen/platform.hpp"
#include <chrono>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>

namespace odesk::screen {
struct Platform::Impl {
    const char* mode;
    bool host;
    mutable unsigned checks = 0;
    std::chrono::steady_clock::time_point verdict_at{};
    std::chrono::steady_clock::time_point stop_at{};
    bool asked = false, attached = false, opened = false, mapped = false, lost = false, reset = false;
    bool good = true;
    unsigned index = 0, idle = 0;
    Held held{};
    unsigned occluded = 0;
    unsigned refreshes = 0, first = 0, retry = 0;
    bool failed_once = false;
    bool control = false, sent = false, resized = false, dragged = false, stale = false;
    unsigned moves = 0, typed = 0, downs = 0, ups = 0, releases = 0;
    unsigned acquisitions = 0, clicked = 0;
    unsigned before_idle = 0, after_idle = 0;
    unsigned step=0, seen=0, error=0, final_error=0;
    unsigned feedback[100]{}, intervals[7500]{}, samples=0;
    using Clock=std::chrono::steady_clock;
    Clock::time_point origin{}, click_at[100]{};
    unsigned elapsed() const {
        return unsigned(std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now()-origin).count());
    }
    static Point target(unsigned n) {
        return {normalize(160+160*(n%10),1920),normalize(100+80*(n/10),1080)};
    }
    std::chrono::steady_clock::time_point last_frame{};
    std::chrono::steady_clock::time_point wheel_at{};
    bool small() const { return is("weak-av1"); }
    bool weak() const { return small() || is("weak") || is("weak-long"); }
    unsigned clicks() const { return (small() || is("weak")) ? 6 : weak() ? 18 : 100; }
    unsigned seconds[90]{};
    bool office() const { return is("office") || is("office-short"); }
    uint8_t* data = nullptr;
    uint8_t* rgb = nullptr;
    bool is(const char* expected) const {
        return !strcmp(mode,expected) || (!strcmp(expected,"cadence") &&
            (!strcmp(mode,"focus-a") || !strcmp(mode,"focus-b") || !strcmp(mode,"scene-switch")));
    }
    bool controls() const { return is("control") || is("client-close"); }
    bool migration() const {
        return is("migrate") || is("migrate-display") || is("migrate-twice") || is("migrate-view");
    }
    bool web() const { return !strncmp(mode,"web-",4); }
};
Platform::~Platform() { capture_close(); if (p) free(p->rgb); delete p; }
bool Platform::init(const char* mode, bool host) {
    p = new Impl{mode,host};
    if (p->is("game") || p->is("v3")) refresh_hz=120;
    if ((p->is("v3") || p->weak()) && host) {
        const char* path=getenv("ODESK_SCREEN_FIXTURE");
        FILE* file=path ? fopen(path,"rb") : nullptr;
        if (!file) return false;
        const unsigned size=p->weak() ? 1920*1200*4 : 1486*948*4*3;
        p->rgb=static_cast<uint8_t*>(malloc(size));
        bool ok=p->rgb && fread(p->rgb,1,size,file)==size && fgetc(file)==EOF;
        fclose(file);
        return ok;
    }
    if (p->is("recorded")) {
        const char* path = getenv("ODESK_SCREEN_FIXTURE");
        FILE* file = path ? fopen(path,"rb") : nullptr;
        if (!file) return false;
        constexpr unsigned size = 960*600*3*2;
        p->rgb = static_cast<uint8_t*>(malloc(size));
        bool ok = p->rgb && fread(p->rgb,1,size,file) == size && fgetc(file) == EOF;
        fclose(file);
        return ok;
    }
    return true;
}
bool Platform::prompt(const Source& c) {
    if (!p->host || !c.deadline || p->asked || p->is("no-card")) return false;
    p->control = c.control && !p->is("migrate-view");
    if (p->web()) p->verdict_at = std::chrono::steady_clock::now()+std::chrono::milliseconds(750);
    if (p->web() ? c.actor != 3 : c.control && c.actor != 1) p->good = false;
    return p->asked = true;
}
Decision Platform::decision() const {
    if (!p->asked || ++p->checks < 12 || p->is("cancel")) return Decision::pending;
    if (p->web()) {
        if (std::chrono::steady_clock::now() < p->verdict_at || p->is("web-wait")) return Decision::pending;
        if (p->is("web-reject") || p->lost) return Decision::stop;
        if (p->is("web-downgrade")) return Decision::allow_view;
    }
    if (p->is("reject") || p->lost) return Decision::stop;
    return p->control && !p->is("downgrade") ? Decision::allow_control : Decision::allow_view;
}
bool Platform::indicate() {
    if (!p->asked || p->is("no-notice")) return false;
    return p->attached = true;
}
bool Platform::visible() const { return p->attached && !p->lost; }
void Platform::dismiss() { p->asked = p->attached = false; }
bool Platform::capture_open() {
    if (!p->asked || !visible() || p->opened || p->checks < 12) p->good = false;
    // The newly enumerated primary is no longer the approved physical display.
    if (++p->acquisitions > 1 && p->is("migrate-display")) return false;
    p->data = static_cast<uint8_t*>(malloc((1920*4+32)*1080));
    p->opened = true;
    return p->data && !p->is("no-source");
}
namespace {
unsigned width(unsigned i, bool hd) {
    if (hd) return i == 1 ? 1280 : 1920;
    return i >= 2 && i <= 4 ? 640 : 320;
}
uint8_t shade(unsigned x, unsigned y, unsigned i) {
    return ((x/32+y/32+i)&1) ? 224 : 32;
}
// Fine E glyphs on white. Each scroll changes both phase and a large
// position marker so a stale image cannot masquerade as a detail pass.
uint8_t document(unsigned x,unsigned y,unsigned step) {
    if (x<32) return uint8_t(32+20*step);
    y=(y+step*5)%19;
    x%=13;
    return ((x==2 && y>=3 && y<=15) || (x>=2 && x<=9 && (y==3 || y==9 || y==15))) ? 24 : 238;
}
}
void Platform::refresh() { ++p->refreshes; }
Capture Platform::acquire(Image& out) {
    if (!visible() || p->mapped || !p->opened) p->good = false;
    const unsigned i = p->index;
    if (p->is("v3") || p->weak()) {
        if (!i) p->origin=Impl::Clock::now();
        const auto ms=p->elapsed();
        if (ms>=(p->weak()?110000u:75000u) || (p->ups==p->clicks() && Impl::Clock::now()>=p->stop_at)) return Capture::finished;
        const unsigned hz=getenv("ODESK_V3_120") ? 120 : 60;
        const auto n=ms*hz/1000;
        if (i && p->seen==n) return Capture::idle;
        p->seen=n;
        const unsigned w=p->small()?640:1920,h=p->small()?360:1080;
        for (unsigned y=0;y<h;++y) {
            auto src=p->rgb+4*(p->weak() ? (y+10*n)%1200*1920 :
                (y+3*n*60/hz)%948*1486*3+(7*n*60/hz)%1486);
            auto line=p->data+y*w*4;
            memcpy(line,src,w*4);
            if (y>=h-88 && y<h-64) for (unsigned b=0;b<7;++b)
                memset(line+4*(16+24*b),p->downs&(64>>b) ? 255 : 0,24*4);
        }
        out={p->data,w,h,w*4,n+1,hz};
        p->mapped=true;
        ++p->index;
        return Capture::image;
    }
    if (p->is("game")) {
        const auto now=std::chrono::steady_clock::now();
        if (!i) p->stop_at=now+std::chrono::seconds(30);
        if (now>=p->stop_at) return Capture::finished;
        constexpr unsigned w=320,h=180;
        memset(p->data,112,w*h*4);
        // The flash is caused by a real received button edge, not by its ACK.
        for (unsigned y=0;y<h;++y) {
            auto* row=p->data+y*4*w;
            memset(row,p->typed%2 ? 230 : 24,4*48);
            memset(row+4*(64+8*(i%30)),204,32);
        }
        out={p->data,w,h,4*w,1+uint64_t(i)*9,120};
        p->mapped=true;
        ++p->index;
        return Capture::image;
    }
    if (p->office()) {
        const auto now=std::chrono::steady_clock::now();
        if (p->step==9 && now>=p->stop_at) return Capture::finished;
        if (!p->typed && i>0) {
            pointer=i<6 ? Pointer{Pointer::separate,1111,2222} :
                    i<13 ? Pointer{Pointer::embedded} : Pointer{Pointer::separate,3333,4444};
            if (i>16) { ++p->idle; return Capture::idle; }
        }
        if (p->typed && p->step==9) return Capture::idle;
        if (p->typed && ++p->step==9) p->stop_at=now+std::chrono::milliseconds(1200);
        for (unsigned y=0;y<180;++y) for (unsigned x=0;x<320;++x) {
            auto* q=p->data+4*(y*320+x);
            q[0]=q[1]=q[2]=document(x,y,p->step);
            q[3]=uint8_t(i);
        }
        out={p->data,320,180,1280,100+uint64_t(i)*50};
        p->mapped=true;
        ++p->index;
        return Capture::image;
    }
    if (p->is("backlog")) {
        if (i >= 10) return Capture::finished;
        memset(p->data,i == 9 ? 224 : 32+i*4,320*180*4);
        out = {p->data,320,180,1280,1+34*i};
        p->mapped = true;
        ++p->index;
        return Capture::image;
    }
    if (p->is("burst")) {
        if (i >= 2) return Capture::finished;
        unsigned rng = 1234;
        for (unsigned j = 0; j < 320*180; ++j) {
            rng = rng*1664525u+1013904223u;
            memset(p->data+j*4,i ? int(rng>>24) : 128,4);
        }
        out = {p->data,320,180,1280,1+100*i};
        p->mapped = true;
        ++p->index;
        return Capture::image;
    }
    if (p->is("cadence")) {
        // Use elapsed time, not poll counts. A quiet desktop has no image to
        // encode. A changed corner on resume proves a fresh frame reached display().
        const auto now = std::chrono::steady_clock::now();
        if (!i) p->stop_at = now+std::chrono::seconds(8);
        const auto start = p->stop_at-std::chrono::seconds(8);
        const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now-start).count();
        if (now >= p->stop_at) return Capture::finished;
        if (ms >= 4000 && ms < 6000) { ++p->idle; return Capture::idle; }
        constexpr unsigned w = 320, h = 180, pitch = 4*w;
        memset(p->data,128,pitch*h);
        const unsigned left = 48+(i*8)%240;
        for (unsigned y = 0; y < h; ++y) {
            auto* row = p->data+y*pitch;
            if (y < 32) memset(row,ms < 4000 ? 32 : 224,32*4);
            memset(row+4*left,208,24*4);
        }
        out = {p->data,w,h,pitch,uint64_t(ms)+1};
        p->mapped = true;
        ++p->index;
        return Capture::image;
    }
    if (p->is("lease-hold") && i) {
        if (i == 2) {
            if (p->ups == 2) p->lost = true;
            return Capture::idle;
        }
        // The old lease may expire a few ticks apart on the two peers.
        // A fresh capture after release must wait for renewal.
        if (!p->releases || std::chrono::steady_clock::now() < p->stop_at) return Capture::idle;
        puts("@hold-capture");
        fflush(stdout);
    }
    if (p->migration() && i >= p->acquisitions) return Capture::idle;
    if (i == 1 && (p->is("stall-source") || p->is("stall-timeout"))) {
        if (!p->idle++) return Capture::rebuild;
        if (p->is("stall-timeout") || !p->refreshes) return Capture::idle;
    }
    if (p->is("audio")) {
        if (!i) p->origin=Impl::Clock::now();
        // Seven visible markers, including two layout changes. Keep sending
        // through loss and for at least two seconds after the network recovers.
        if (p->elapsed()<i*1000) return Capture::idle;
    }
    if (i == 1 && p->is("static")) {
        const auto now = std::chrono::steady_clock::now();
        if (!p->idle++) p->stop_at = now+std::chrono::seconds(6);
        if (now < p->stop_at) return Capture::idle;
    }
    if (p->web() || p->is("bench")) {
        if (p->is("web-view") || p->is("web-downgrade"))
            pointer={Pointer::separate,32768,32768};
        if (i && p->is("web-stop")) {
            // The sender resumes acquisition only after the first presentation ACK.
            // Poll counts vary with the OS timer resolution and VM scheduling.
            const auto now = std::chrono::steady_clock::now();
            if (!p->idle) {
                p->stop_at = now+std::chrono::milliseconds(1500);
                p->idle = 1;
            }
            if (now >= p->stop_at) p->lost = true;
        }
        if (i > p->ups || (p->is("web-refresh") && !p->refreshes)) return Capture::idle;
    }
    if ((p->is("broken") || p->is("silent")) && i) return Capture::idle;
    if (p->is("no-picture") || p->is("cancel-first") ||
        (p->is("late-first") && !p->refreshes)) return Capture::idle;
    if (p->rgb) {
        if (i == 2) return Capture::finished;
        for (unsigned j = 0; j < 960*600; ++j) {
            auto src = p->rgb+(i*960*600+j)*3;
            auto dst = p->data+j*4;
            dst[0] = src[2]; dst[1] = src[1]; dst[2] = src[0]; dst[3] = 255;
        }
        out = {p->data,960,600,960*4,1+uint64_t(i)*67};
        p->mapped = true;
        ++p->index;
        return Capture::image;
    }
    if (p->is("client-close") && i == 7) return Capture::idle;
    if (p->controls() && ((i == 1 && p->releases < 2) || (i == 3 && !p->stale) ||
        (i == 6 && p->downs < 6))) {
        if (++p->idle > 3000) { p->good = false; return Capture::failed; }
        return Capture::idle;
    }
    if (i == (p->is("hd") ? 3u : 7u)) return Capture::finished;
    if (p->is("source-error")) return Capture::failed;
    if (p->is("lost-loop")) return Capture::rebuild;
    if (p->is("restore") && i==1 && !p->refreshes) return Capture::idle;
    if (i == 1 && p->idle++ < 4) return Capture::idle;
    if (i == 4 && !p->reset) {
        p->reset = true;
        return p->is("texture") ? Capture::device_lost : Capture::rebuild;
    }
    const unsigned w = p->is("texture") ? (i<2 ? 1280u : 1920u) : width(i,p->is("hd") || p->is("web-resize"));
    const unsigned h = w == 640 ? 359 : w*9/16, pitch = w*4+32;
    memset(p->data,0xfa,h*pitch);
    for (unsigned y = 0; y < h; ++y)
        for (unsigned x = 0; x < w; ++x) {
            auto* pixel = p->data+y*pitch+4*x;
            pixel[0] = pixel[1] = pixel[2] = shade(x,y,i);
            if (p->is("texture") && y>=128 && y<224 && x<256) {
                pixel[0]=x<128 ? 0 : 255;
                pixel[1]=0;
                pixel[2]=x<128 ? 255 : 0;
            }
            if (!p->is("texture") && y >= 96 && y < 160 && x < 256) {
                unsigned n = (y*w+x+i)*2654435761u;
                pixel[0] = uint8_t(n); pixel[1] = uint8_t(n>>9); pixel[2] = uint8_t(n>>17);
            }
        }
    auto stamp=p->is("audio") ? uint64_t(std::chrono::duration_cast<std::chrono::milliseconds>(
        Impl::Clock::now().time_since_epoch()).count()) : 1+uint64_t(i)*67;
    out = {p->data,w,h,pitch,stamp};
    p->mapped = true;
    ++p->index;
    return Capture::image;
}
bool Platform::release() {
    if (!p->mapped) p->good = false;
    p->mapped = false;
    if (p->is("stop-mapped")) p->lost = true;
    if (p->is("lost-release") && !p->failed_once) {
        p->failed_once=true;
        --p->index; // a fresh copy of the same test pattern is available after reopening
        return false;
    }
    return true;
}
void Platform::capture_close() {
    if (!p) return;
    if (p->mapped) p->good = false;
    free(p->data);
    p->data = nullptr;
    p->opened = false;
}
bool Platform::display(const Picture& frame) {
    // The second AU is deliberately abandoned after its first byte. The
    // replacement must contain image 2, never the truncated image 1.
    if (p->is("stall-packet") && p->index == 1) ++p->index;
    // The first AU reached the worker but could not be decoded. A repaired
    // stream must start from the next source image, never count that AU.
    if (p->is("codec-repair") && !p->index && p->retry) ++p->index;
    const auto i = p->index++;
    if (p->is("v3") || p->weak()) {
        if (frame.width!=(p->small()?640u:1920u) || frame.height!=(p->small()?360u:1080u) ||
            !frame.y) return p->good=false;
        if (!p->sent) return true;
        auto ms=p->elapsed();
        if (p->weak() && ms<90000) ++p->seconds[ms/1000];
        if (ms<60000 && p->samples<7500) {
            p->intervals[p->samples++]=ms-p->seen;
            p->seen=ms;
        }
        unsigned n=0;
        for (unsigned b=0;b<7;++b)
            n=n*2+(frame.y[(frame.height-76)*frame.stride+28+24*b]>128);
        if (n>p->step) {
            if (n!=p->step+1 || n>p->downs) return p->good=false;
            auto t=Impl::Clock::now()-p->click_at[p->step];
            p->feedback[p->step++]=unsigned(std::chrono::duration_cast<std::chrono::milliseconds>(t).count());
        } else if (n<p->step) return p->good=false;
        return true;
    }
    if (p->is("game")) {
        if (frame.width!=320 || frame.height!=180 || !frame.y) return p->good=false;
        const auto now=std::chrono::steady_clock::now();
        auto since=[&](auto start) {
            return unsigned(std::chrono::duration_cast<std::chrono::milliseconds>(now-start).count());
        };
        if (i && p->samples<2048) p->intervals[p->samples++]=since(p->last_frame);
        p->last_frame=now;
        if (p->sent && (frame.y[16*frame.stride+16]>128)==(p->step%2==0)) {
            p->feedback[p->step++]=since(p->wheel_at);
            p->sent=false;
            if (p->step==25) events.focus(false);
            if (p->step==50) menu.choose(Scene::office);
            if (p->step==75) events.capture(false,false);
        }
        return true;
    }
    if (p->office()) {
        if (frame.width!=320 || frame.height!=180 || i>10) return p->good=false;
        const int marker=frame.y[16*frame.stride+16];
        const unsigned step=marker<=44 ? 0 : unsigned(marker-35)/17;
        if (step>9 || (!i && step) || (i && !step)) return p->good=false;
        const int delta=marker-(16+int(220*document(16,16,step)+128)/256);
        if (delta>12 || delta< -12) return p->good=false;
        if (!i) p->stop_at=std::chrono::steady_clock::now()+
            std::chrono::milliseconds(p->is("office") ? 30100 : 1300);
        if (i==1) {
            const auto elapsed=std::chrono::steady_clock::now()-p->wheel_at;
            p->after_idle=unsigned(std::chrono::duration_cast<std::chrono::milliseconds>(elapsed).count());
        }
        if (step==9) {
            unsigned error=0;
            for (unsigned y=0;y<180;++y) for (unsigned x=32;x<320;++x) {
                const int target=16+int(220*document(x,y,step)+128)/256;
                error+=unsigned(abs(int(frame.y[frame.stride*y+x])-target));
            }
            (++p->before_idle==1 ? p->error : p->final_error)=error;
        }
        return true;
    }
    if (p->is("backlog")) {
        const unsigned marker = frame.y[frame.stride*16+16];
        if (i < 5 ? marker > 100 : marker < 170) p->good = false;
        return p->good;
    }
    if (p->is("burst")) return !p->host && p->opened && frame.width == 320 && frame.height == 180;
    if (p->is("cadence")) {
        if (p->host || !p->opened || frame.width != 320 || frame.height != 180) return p->good = false;
        const unsigned marker = frame.y[frame.stride*16+16];
        if (marker < 80 && !p->after_idle) ++p->before_idle;
        else if (marker > 170 && p->before_idle) ++p->after_idle;
        else p->good = false;
        return p->good;
    }
    if (p->is("bad-frame") || (p->is("recover") && i == 1)) {
        p->failed_once = true;
        return false;
    }
    if (p->rgb) {
        if (i >= 2 || frame.width != 960 || frame.height != 600) return p->good = false;
        unsigned error = 0;
        for (unsigned y = 0; y < 600; y += 4) for (unsigned x = 0; x < 960; x += 4) {
            auto src = p->rgb+((i*600+y)*960+x)*3;
            int expected = 16+((66*src[0]+129*src[1]+25*src[2]+128)>>8);
            int delta = frame.y[frame.stride*y+x]-expected;
            error += unsigned(delta < 0 ? -delta : delta);
        }
        if (error > 12*240*150) p->good = false;
        return p->good;
    }
    const unsigned expected_width = p->is("texture") ? (i<2 ? 1280u : 1920u) : width(i,p->is("hd"));
    if (p->is("audio") && frame.width!=expected_width)
        fprintf(stderr,"12A unexpected video width sample=%u received=%u expected=%u\n",i,frame.width,expected_width);
    if (p->host || !p->opened || i >= 7 || frame.width != expected_width ||
        frame.height != expected_width*9/16) return p->good=false;
    if (p->is("texture") && frame.u && frame.v) {
        const unsigned red=80*frame.chroma+32, blue=red+64;
        if (frame.u[red]>130 || frame.v[red]<190 || frame.u[blue]<190 || frame.v[blue]>150)
            return p->good=false;
    }
    for (unsigned y = 16; y <= 80; y += 32) {
        for (unsigned x = 16; x < frame.width; x += 32) {
            int expected = 16+(220*shade(x,y,i)+128)/256;
            int delta = frame.y[frame.stride*y+x]-expected;
            if (delta > 22 || delta < -22) p->good = false;
        }
    }
    if (p->is("broken") && !i && p->good) { puts("decoded"); fflush(stdout); }
    return p->good;
}
bool Platform::current_layout(unsigned, unsigned) {
    if (p->controls() && p->index == 3 && p->downs == 5) {
        p->stale = true; // Windows display changed before the next AcquireNextFrame
        return false;
    }
    return true;
}
bool Platform::inject(Event e, unsigned w, unsigned h) {
    if (p->is("v3") || p->weak()) {
        if (!visible() || !p->control || w!=(p->small()?640u:1920u) ||
            h!=(p->small()?360u:1080u) || e.key!=left_button ||
            p->ups>=p->clicks() || e.down!=(p->downs==p->ups) || e.point!=Impl::target(p->ups))
            return p->good=false;
        if (e.down) ++p->downs;
        else if (++p->ups==p->clicks()) p->stop_at=Impl::Clock::now()+
            std::chrono::milliseconds(p->is("weak-long") ? 3500 : 2500);
        return true;
    }
    if (p->is("game")) {
        if (!visible() || !p->control || w!=320 || h!=180) return p->good=false;
        return p->held.apply(e,[this](Event input) {
            if (input.key==move && input.relative && input.dx()==-9 && input.dy()==7) ++p->moves;
            else if (input.key=='W' && input.down) ++p->downs;
            else if (input.key==left_button && input.relative && input.down &&
                     p->downs==2*p->typed+1 && p->moves==p->typed+1) {
                ++p->downs;
                if (++p->typed==100) p->stop_at=std::chrono::steady_clock::now()+std::chrono::milliseconds(650);
            } else return p->good=false;
            return true;
        });
    }
    if (p->is("cadence")) {
        if (!visible() || !p->control || w!=320 || h!=180) return p->good=false;
        return p->held.apply(e,[this](Event input) {
            if (input.key==move) ++p->moves;
            else if (input.key==wheel && input.value==120) ++p->typed;
            else if (input.key==left_button) input.down ? ++p->downs : ++p->ups;
            else return p->good=false;
            return true;
        });
    }
    if (p->office()) {
        if (!visible() || !p->control || w!=320 || h!=180) return p->good=false;
        if (e.key==move) ++p->moves;
        else if (e.key==wheel) ++p->typed;
        else return p->good=false;
        return true;
    }
    if (p->is("lease-hold")) {
        if (!visible() || !p->control || !p->index || e.key != left_button)
            return p->good = false;
        return p->held.apply(e,[this](Event input) {
            if (input.down && ++p->downs == 1) {
                puts("@hold-pressed");
                fflush(stdout);
            }
            if (!input.down) ++p->ups;
            return true;
        });
    }
    if (p->web() || p->is("bench") || p->migration()) {
        if (!visible() || !p->control || p->is("web-downgrade") || !p->index ||
            !w || !h || e.key != left_button) return p->good = false;
        return p->held.apply(e,[this](Event input) {
            if (input.down) ++p->downs;
            else ++p->ups;
            if (p->web()) printf("click %u %u %u\n",unsigned(input.down),input.point.x,input.point.y);
            fflush(stdout);
            return true;
        });
    }
    if (!visible() || !p->control || !(p->controls() || p->is("stall-packet") || p->is("burst")) || !p->index ||
        w != width(p->index-1,false) || h != (w == 640 ? 359u : 180u)) return p->good = false;
    if (e.key == release_all) return release_inputs();
    return p->held.apply(e,[this](Event input) {
        if (input.key == move) {
            if (input.point != Point{99,198}) p->good = false;
            ++p->moves;
        } else if (input.key == unicode_text) {
            if (input.value != 0x4e2d && input.value != 0x1f600) p->good = false;
            ++p->typed;
        } else if (input.key == wheel) {
            if (input.value != 120 || input.down) p->good = false;
        } else if (input.down) ++p->downs;
        else ++p->ups;
        return p->good;
    });
}
bool Platform::release_inputs() {
    return p->held.clear([this](Event) {
        ++p->releases;
        ++p->ups;
        if (p->is("lease-hold")) {
            p->stop_at = std::chrono::steady_clock::now()+std::chrono::milliseconds(250);
            puts("@hold-released");
            fflush(stdout);
        }
        return true;
    });
}
bool Platform::show(Notice n) {
    if (n == Notice::first) ++p->first;
    if (n == Notice::refreshing) ++p->retry;
    if (n != Notice::live && events.allowed()) p->good = false;
    return p->good;
}
bool Platform::watching() {
    p->opened = true;
    if (p->is("v3") || p->weak()) {
        events.focus(true);
        if (!events.active() || menu.state!=Pending::ready ||
            menu.confirmed.scene!=(p->weak()?menu.selected:Scene::game)) return true;
        if (!p->sent) {
            p->sent=true;
            p->origin=Impl::Clock::now();
            if (p->weak()) { puts("weak-ready"); fflush(stdout); }
        }
        const unsigned first=p->clicks()==6?1000:p->weak()?2000:250;
        const unsigned interval=p->clicks()==6?3000:p->weak()?5000:600;
        const auto ms=p->elapsed();
        if (p->downs!=p->ups && ms>=first+40+interval*p->ups) {
            if (!events.push({left_button,false,Impl::target(p->ups++)})) return p->good=false;
        } else if (p->downs==p->ups && p->downs<p->clicks() && ms>=first+interval*p->downs) {
            p->click_at[p->downs]=Impl::Clock::now();
            if (!events.push({left_button,true,Impl::target(p->downs++)})) return p->good=false;
        }
        return true;
    }
    if (p->is("focus-a") || p->is("focus-b")) {
        const auto now=std::chrono::steady_clock::now();
        if (!p->before_idle) p->wheel_at=now;
        const auto ms=std::chrono::duration_cast<std::chrono::milliseconds>(now-p->wheel_at).count();
        foreground=p->is("focus-a")==(ms<3200);
        dpi=ms<1300 ? 96 : ms<1500 ? 120 : ms<5400 ? 192 : 96;
        if (p->is("focus-a") && events.active() && ms>=200+100*p->step && p->step<28) {
            const auto step=p->step++;
            if (step<12) p->good &= events.push({wheel,false,{100,200},120});
            else if (step==17 || step==27) p->good &= events.push({left_button,step==17,{300,400}});
            else if (step>17) p->good &= events.push({move,false,{300+step,400}});
        }
    }
    if (p->is("game")) {
        // Let focus loss flush before a fresh explicit capture.
        if (events.allowed() && !events.active()) { events.focus(true); return true; }
        if (!events.active() || menu.change || menu.state!=Pending::ready ||
            p->sent || p->step>=100) return true;
        if (menu.confirmed.scene!=Scene::game) {
            if (p->step==50 && !p->resized) {
                if (events.relative || events.physical) return p->good=false;
                p->resized=true;
                menu.choose(Scene::game);
            }
            return true;
        }
        if (p->step==50 && !p->resized) return true;
        events.capture(true,true);
        p->wheel_at=std::chrono::steady_clock::now();
        p->sent=events.push({'W',true}) && events.push(Event::delta(-12,8)) &&
            events.push(Event::delta(3,-1)) && events.push({left_button,true,{},0,true});
        if (!p->sent) return p->good=false;
        return true;
    }
    events.focus(true);
    if (p->is("scene-switch")) {
        if (!p->step) {
            menu.remember=true;
            menu.choose(Scene::game);
            menu.choose(Scene::performance);
            ++p->step;
        } else if (p->step==1 && menu.confirmed.scene==Scene::performance && menu.state==Pending::ready) {
            menu.choose(Scene::game);
            ++p->step;
        } else if (p->step==2 && menu.state==Pending::refused) {
            if (menu.confirmed.scene!=Scene::performance || !menu.confirmed.target) return p->good=false;
            menu.remember=false;
            menu.choose(Scene::office);
            ++p->step;
        } else if (p->step==3 && menu.state==Pending::ready && menu.confirmed.scene==Scene::office) {
            ++p->step;
        }
        return p->good;
    }
    if (p->is("focus-a")) return p->good;
    if (p->office()) {
        if (pointer.mode==Pointer::separate && pointer.x==1111) p->seen|=1;
        if (pointer.mode==Pointer::embedded) p->seen|=2;
        if (pointer.mode==Pointer::separate && pointer.y==4444) p->seen|=4;
        if (events.active() && !p->moves) {
            ++p->moves;
            if (!events.push({move,false,{1234,5678}})) return p->good=false;
        }
        if (events.active() && !p->sent && std::chrono::steady_clock::now()>=p->stop_at) {
            p->wheel_at=std::chrono::steady_clock::now();
            p->sent=events.push({wheel,false,{100,200},120});
            if (!p->sent) return p->good=false;
        }
        return true;
    }
    if (p->is("restore")) {
        if (p->index==1 && !p->occluded) {
            p->occluded=1;
            p->stop_at=std::chrono::steady_clock::now()+std::chrono::milliseconds(400);
        }
        if (p->occluded) {
            events.hidden=std::chrono::steady_clock::now()<p->stop_at;
            monitor=2;
            refresh_hz=p->index<3 ? 30 : 120;
        }
    }
    if (p->is("burst")) {
        if (events.active() && !p->sent) {
            p->sent = events.push({move,false,{99,198}}) && events.push({left_button,true,{1,2}}) &&
                      events.push({17,true});
            if (!p->sent) return p->good = false;
            p->stop_at = std::chrono::steady_clock::now()+std::chrono::milliseconds(150);
        } else if (p->sent && !p->dragged && std::chrono::steady_clock::now() >= p->stop_at) {
            events.focus(false);
            p->dragged = true;
        }
        return true;
    }
    if (p->is("lease-hold")) {
        if (events.active() && !p->sent) {
            p->sent = events.push({left_button,true,{1,2}});
            if (!p->sent) return p->good = false;
        } else if (p->sent && !events.active() && !p->dragged) {
            if (events.push({right_button,true,{1,2}})) return p->good = false;
            p->dragged = true;
            puts("@hold-paused");
            fflush(stdout);
        } else if (p->dragged && events.active() && p->index == 2 && !p->resized) {
            p->resized = events.push({left_button,true,{1,2}}) && events.push({left_button,false,{1,2}});
            if (!p->resized) return p->good = false;
        }
        return true;
    }
    if (p->is("stall-packet")) {
        if (events.active() && !p->sent) {
            p->sent = events.push({16,true});
            if (!p->sent) return p->good = false;
        }
        if (p->retry && p->index == 1 && events.active()) return p->good = false;
        return true;
    }
    if (p->migration()) {
        if (events.active() && p->clicked < p->index) {
            ++p->clicked;
            if (!events.push({left_button,true,{32768,32768}}) ||
                !events.push({left_button,false,{32768,32768}})) return p->good = false;
        }
        return true;
    }
    if (p->is("bench") && p->index) {
        if (events.active() && !p->sent) {
            p->sent = events.push({left_button,true,{32768,32768}}) &&
                      events.push({left_button,false,{32768,32768}});
            if (!p->sent) return p->good = false;
        }
        return true;
    }
    if (p->is("audio")) return true;
    if (!p->controls() || !p->index) {
        if (events.push({65,true})) p->good = false;
    } else if (events.active()) {
        if (!p->sent) {
            p->sent = true;
            for (unsigned i = 0; i < 100; ++i) events.push({move,false,{i,i*2}});
            events.push({left_button,true,{32768,65000}});
            events.push({left_button,false,{32768,65000}});
            events.push({unicode_text,true,{},0x4e2d});
            events.push({unicode_text,true,{},0x1f600});
            events.push({wheel,false,{1,2},120});
            events.push({17,true});
            events.push({65,true});
        } else if (!p->dragged) {
            p->dragged = true;
            events.push({66,true}); // still queued when focus is lost
            events.focus(false);
            events.hidden = true;
            if (events.push({67,true})) p->good = false;
        } else if (events.hidden) {
            events.focus(false);
            events.hidden = ++p->occluded < 12;
        } else if (p->index == 3 && !p->resized) {
            if (events.width != 640 || events.height != 359) p->good = false;
            p->resized = true;
            events.push({16,true});
            events.push({right_button,true,{0,1}});
            events.push({68,true}); // rejected with stale, not replayed after the next IDR
        } else if (p->index == 6) events.push({middle_button,true,{65535,65535}});
    }
    return !(p->is("client-close") && p->index == 7) &&
           !(p->is("disconnect") && p->index >= 2) && !(p->is("cancel") && ++p->checks > 25) &&
           !(p->is("cancel-first") && p->first && ++p->checks > 20);
}
void Platform::close_view() {
    free(p->rgb);
    p->rgb = nullptr;
#ifdef ODESK_MAC_TEST
    end_probe();
#endif
    if (!p->host) p->opened = false;
}
bool Platform::clean() const {
    if (p->weak()) {
        if (!p->host) {
            printf("weak %u",p->step);
            for (auto n:p->seconds) printf(" %u",n);
            for (unsigned i=0;i<p->step;++i) printf(" %u",p->feedback[i]);
            puts("");
        }
        if (p->downs!=p->clicks() || p->ups!=p->clicks() || (!p->host && p->step!=p->clicks())) return false;
    }
    if (p->is("v3") && (p->downs!=100 || p->ups!=100)) return false;
    if (p->is("game") || p->is("v3")) {
        if (p->host && p->is("game")) {
            fprintf(stderr,"11A moves=%u downs=%u releases=%u\n",p->moves,p->downs,p->releases);
            if (p->typed!=100 || p->moves!=100 || p->downs!=200 || p->releases!=200) return false;
        } else if (!p->host) {
            if (p->step!=100 || (!p->resized && p->is("game")) || p->samples<100 || events.physical || events.relative) return false;
            auto p95=[](unsigned* a,unsigned n) {
                for (unsigned j=1;j<n;++j) {
                    auto value=a[j];
                    unsigned k=j;
                    while (k && a[k-1]>value) { a[k]=a[k-1]; --k; }
                    a[k]=value;
                }
                return a[(95*n-1)/100];
            };
            printf("game %u %u %u %u\n",p->step,p95(p->feedback,100),p95(p->intervals,p->samples),p->samples);
        }
    }
    if (!p->host && p->is("scene-switch") && p->step!=4) return false;
    if (p->office()) {
        if (!p->host)
            fprintf(stderr,"10A pointer=%u frames=%u feedback_ms=%u text_error=%u -> %u\n",
                p->seen,p->index,p->after_idle,p->error,p->final_error);
        if (p->host ? (p->typed!=1 || p->moves!=1 || p->step!=9 || !p->idle) :
            (p->seen!=7 || !p->sent || p->before_idle!=2 || p->after_idle>1000 ||
             p->final_error>p->error || p->final_error>51840*8)) return false;
    }
    if (p->is("backlog") && p->index != (p->host ? 10u : 6u)) return false;
    if (p->is("burst") && (p->index != 2 || (p->host ?
        p->moves != 1 || p->downs != 2 || p->ups != 2 || p->releases != 2 : !p->dragged))) return false;
    if (p->is("cadence") && (p->host ? !p->idle || p->refreshes :
        p->before_idle < 2 || p->after_idle < 2 || p->retry)) return false;
    if (p->host && p->is("cadence") && p->control &&
        (p->typed!=12 || !p->moves || p->downs!=1 || p->ups!=1 || p->releases)) return false;
    if (p->is("lease-hold") && (p->index != 2 || (p->host ?
        p->downs != 2 || p->ups != 2 || p->releases != 1 : !p->resized))) return false;
    if (p->is("migrate-display") && (p->index != 1 || (p->host && p->acquisitions != 2))) return false;
    if (p->is("migrate-twice") && (p->index != 3 || (p->host &&
        (p->acquisitions != 3 || p->downs != 3 || p->ups != 3)))) return false;
    if (p->host && p->migration() && (!p->control && (p->downs || p->ups))) return false;
    if (p->is("bench") && (p->index != 2 ||
        (p->host ? p->downs != 1 || p->ups != 1 : !p->sent))) return false;
    if (p->web() && p->downs != p->ups) return false;
    if (p->first > 1) return false;
    if (p->is("stall-packet") && (p->host ?
        p->downs != 1 || p->ups != 1 || p->releases != 1 : !p->sent)) return false;
    if (p->is("stall-packet") || p->is("stall-source") || p->is("stall-timeout")) {
        if (p->host ? p->refreshes != 1 : p->retry != 1) return false;
    }
    if ((p->is("recover") || p->is("late-first") || p->is("bad-frame") || p->is("no-picture")) &&
        (p->host ? p->refreshes != 1 : p->retry != 1 || p->first != 1)) return false;
    if (!p->host && (p->is("recover") || p->is("bad-frame")) && !p->failed_once) return false;
#ifdef ODESK_MAC_TEST
    if (probe) return false;
#endif
    if (!p->host && p->controls() && p->occluded != 12) return false;
    if (p->host && p->controls() && (!p->stale || p->moves != 1 || p->typed != 2 ||
        p->downs != 6 || p->ups != 6 || p->releases != 5)) return false;
    return p->good && !p->asked && !p->attached && !p->opened && !p->mapped && !p->data && !p->rgb;
}
} // namespace odesk::screen
