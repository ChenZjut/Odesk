// Linked only into screen_test. No Win32, capture or physical input capabilities.
#include "adapters/screen/platform.hpp"
#include <stdlib.h>
#include <stdio.h>
#include <string.h>

namespace odesk::screen {
struct Platform::Impl {
    const char* mode;
    bool host;
    mutable unsigned checks = 0;
    bool asked = false, attached = false, opened = false, mapped = false, lost = false, reset = false;
    bool good = true;
    unsigned index = 0, idle = 0;
    uint8_t* data = nullptr;
    bool is(const char* expected) const { return !strcmp(mode,expected); }
};
Platform::~Platform() { capture_close(); delete p; }
bool Platform::init(const char* mode, bool host) {
    p = new Impl{mode,host};
    return true;
}
bool Platform::prompt(const Source& c) {
    if (!p->host || !c.deadline || p->asked || p->is("no-card")) return false;
    return p->asked = true;
}
Decision Platform::decision() const {
    if (!p->asked || ++p->checks < 12 || p->is("cancel")) return Decision::pending;
    return p->is("reject") || p->lost ? Decision::stop : Decision::allow_view;
}
bool Platform::indicate() {
    if (!p->asked || p->is("no-notice")) return false;
    return p->attached = true;
}
bool Platform::visible() const { return p->attached && !p->lost; }
void Platform::dismiss() { p->asked = p->attached = false; }
bool Platform::capture_open() {
    if (!p->asked || !visible() || p->opened || p->checks < 12) p->good = false;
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
}
Capture Platform::acquire(Image& out) {
    if (!visible() || p->mapped || !p->opened) p->good = false;
    const unsigned i = p->index;
    if (p->is("broken") && i) return Capture::idle;
    if (i == (p->is("hd") ? 3u : 7u)) { p->lost = true; return Capture::idle; }
    if (p->is("source-error")) return Capture::failed;
    if (p->is("lost-loop")) return Capture::rebuild;
    if (i == 1 && p->idle++ < 4) return Capture::idle;
    if (i == 4 && !p->reset) { p->reset = true; return Capture::rebuild; }
    const unsigned w = width(i,p->is("hd")), h = w == 640 ? 359 : w*9/16, pitch = w*4+32;
    memset(p->data,0xfa,h*pitch);
    for (unsigned y = 0; y < h; ++y)
        for (unsigned x = 0; x < w; ++x) {
            auto* pixel = p->data+y*pitch+4*x;
            pixel[0] = pixel[1] = pixel[2] = shade(x,y,i);
            if (y >= 96 && y < 160 && x < 256) {
                unsigned n = (y*w+x+i)*2654435761u;
                pixel[0] = uint8_t(n); pixel[1] = uint8_t(n>>9); pixel[2] = uint8_t(n>>17);
            }
        }
    out = {p->data,w,h,pitch,1+uint64_t(i)*67};
    p->mapped = true;
    ++p->index;
    return Capture::image;
}
void Platform::release() {
    if (!p->mapped) p->good = false;
    p->mapped = false;
    if (p->is("stop-mapped")) p->lost = true;
}
void Platform::capture_close() {
    if (!p) return;
    if (p->mapped) p->good = false;
    free(p->data);
    p->data = nullptr;
    p->opened = false;
}
bool Platform::display(const Picture& frame) {
    const auto i = p->index++;
    const unsigned expected_width = width(i,p->is("hd"));
    if (p->host || !p->opened || i >= 7 || frame.width != expected_width ||
        frame.height != expected_width*9/16) p->good = false;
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
bool Platform::watching() const {
    p->opened = true;
    return !(p->is("disconnect") && p->index >= 2) && !(p->is("cancel") && ++p->checks > 25);
}
void Platform::close_view() { if (!p->host) p->opened = false; }
bool Platform::clean() const {
    return p->good && !p->asked && !p->attached && !p->opened && !p->mapped && !p->data;
}
} // namespace odesk::screen
