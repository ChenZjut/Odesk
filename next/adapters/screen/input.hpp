#pragma once
#include <stdint.h>

namespace odesk::screen {
// Both the Metal viewport and the NSView point conversion use backing pixels,
// with the origin at the top left. The black bars have no remote coordinates.
struct Point {
    unsigned x = 0, y = 0;
    bool operator==(const Point&) const = default;
};
constexpr unsigned normalize(unsigned pixel, unsigned size) {
    return size <= 1 ? 0 : unsigned((uint64_t(pixel)*65535+(size-1)/2)/(size-1));
}
constexpr unsigned pixel(unsigned value, unsigned size) {
    return size <= 1 ? 0 : unsigned((uint64_t(value)*(size-1)+32767)/65535);
}
struct Viewport {
    unsigned left, top, width, height;
    static Viewport fit(unsigned w, unsigned h, unsigned source_w, unsigned source_h) {
        if (!w || !h || !source_w || !source_h) return {};
        uint64_t x = uint64_t(w)*source_h, y = uint64_t(h)*source_w;
        unsigned dw = x > y ? unsigned(y/source_h) : w;
        unsigned dh = x > y ? h : unsigned(x/source_w);
        return {(w-dw)/2,(h-dh)/2,dw,dh};
    }
    bool map(double x, double y, Point& result) const {
        if (width < 2 || height < 2 || !(x >= left && x < left+width && y >= top && y < top+height))
            return false;
        result = {normalize(unsigned(x)-left,width),normalize(unsigned(y)-top,height)};
        return true;
    }
};

enum : unsigned { move = 0, left_button = 256, right_button, middle_button,
                  release_all, unicode_text, wheel, horizontal };
inline bool keyboard(unsigned k) {
    return k == 8 || k == 9 || k == 13 || (k >= 16 && k <= 18) || k == 27 ||
        (k >= 32 && k <= 40) || k == 45 || k == 46 || (k >= 48 && k <= 57) ||
        (k >= 65 && k <= 90) || (k >= 112 && k <= 123) ||
        (k >= 186 && k <= 192) || (k >= 219 && k <= 222);
}
struct Event {
    unsigned key = move;
    bool down = false;
    Point point{};
    unsigned value = 0;
    bool relative = false;
    static unsigned biased(int d) { return unsigned((d>32767?32767:d< -32767?-32767:d)+32768); }
    static Event delta(int x,int y) { return {move,false,{biased(x),biased(y)},0,true}; }
    int dx() const { return int(point.x)-32768; }
    int dy() const { return int(point.y)-32768; }
    bool operator==(const Event&) const = default;
    bool valid() const {
        if (point.x > 65535 || point.y > 65535) return false;
        if (relative) {
            if (key==move) return !down && !value && point.x && point.y && (dx() || dy());
            if (point!=Point{} || !((key>=left_button && key<=middle_button) ||
                key==wheel || key==horizontal)) return false;
        }
        if (key == move) return !down && !value;
        if (key >= left_button && key <= middle_button) return !value;
        if (key == wheel || key == horizontal) return value && value <= 1200; // down = positive
        if (point != Point{}) return false;
        if (key == release_all) return !down && !value;
        if (key == unicode_text) return down && value >= 32 && value <= 0x10ffff &&
            !(value >= 0xd800 && value <= 0xdfff) && !(value >= 127 && value <= 159);
        return keyboard(key) && !value;
    }
};

// A single producer on the AppKit thread. Only adjacent motion can be replaced.
// Loss of focus supersedes unsent work, including a partial drag or IME commit.
class Events {
    Event queue[128]{};
    unsigned count = 0;
    uint64_t next_motion = 0;
    bool focused = false, enabled = false, overflow = false;
public:
    unsigned width = 0, height = 0;
    bool hidden = false;
    bool physical=false, relative=false;
    // A mode transition must retire the old held set before new presses.
    void capture(bool keys,bool mouse) {
        if (enabled) {
            count=1;
            queue[0]={release_all};
        }
        physical=active() && keys;
        relative=active() && mouse;
        next_motion=0;
    }
    void configure(bool allow, unsigned w, unsigned h) {
        if (!allow) { count = 0; next_motion = 0; physical=relative=false; }
        enabled = allow;
        width = w;
        height = h;
    }
    void focus(bool active) {
        if (focused && !active) capture(false,false);
        focused = active;
    }
    bool active() const { return focused && enabled && !overflow; }
    bool allowed() const { return enabled; }
    bool push(Event e) {
        if (!active() || !e.valid()) return false;
        if (e.relative && !relative) return false;
        if (e.key == move && count && queue[count-1].key == move && queue[count-1].relative==e.relative) {
            const auto prev=queue[--count];
            if (e.relative) {
                e=Event::delta(prev.dx()+e.dx(),prev.dy()+e.dy());
                if (!e.dx() && !e.dy()) return true;
            }
        }
        if (count == 128) { overflow = true; return false; }
        queue[count++] = e;
        return true;
    }
    bool flush(auto send, uint64_t now = 0, bool relay=false) {
        if (overflow) {
            // Discard the burst as a unit. Dropping just its tail can strand
            // modifiers even though the authenticated control pipe is healthy.
            count = 0;
            overflow = false;
            physical=relative=false;
            return !enabled || send(Event{release_all});
        }
        for (unsigned i = 0; i < count; ++i) {
            if (queue[i].key == move && now) {
                // Keep the last sample until its slot. A later edge forces it
                // through in order, while a blur supersedes the sample.
                if (i+1 == count && now < next_motion) {
                    queue[0] = queue[i];
                    count = 1;
                    return true;
                }
                next_motion = now+(queue[i].relative ? (relay ? 16 : 4) : 8);
            }
            if (!send(queue[i])) return false;
        }
        count = 0;
        return true;
    }
};

// Only release keys this owner actually pressed. Failed releases stay tracked
// for another attempt during teardown. Ignore unmatched ups after focus changes.
class Held {
    bool held[middle_button+1]{};
public:
    bool clear(auto emit) {
        bool ok = true;
        for (unsigned k = middle_button; k; --k) if (held[k]) {
            if (emit(Event{k,false})) held[k] = false;
            else ok = false;
        }
        return ok;
    }
    bool apply(Event e, auto emit) {
        if (!e.valid()) return false;
        if (e.key == release_all) return clear(emit);
        if (e.key == move || e.key > middle_button) return emit(e);
        if (held[e.key] == e.down) return true;
        if (!emit(e)) return false;
        held[e.key] = e.down;
        return true;
    }
};
} // namespace odesk::screen
