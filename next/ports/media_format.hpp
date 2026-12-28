#pragma once
#include <stdint.h>

namespace odesk::video {
// Only Format and the common capability fields cross the authenticated channel.
// A peer cannot address a local device, select a library or name a worker.
enum Format : unsigned { automatic, avc, hevc, av1 };
enum Backend : unsigned { built_in, nvenc, qsv, amf, vt, vaapi, d3d11, cuda, software };
constexpr unsigned bit(unsigned format) { return 1u << (format-1); }
inline const char* name(unsigned f) {
    return f==avc ? "h264" : f==hevc ? "h265" : f==av1 ? "av1" : "auto";
}
inline const char* backend(unsigned b) {
    constexpr const char* labels[] = {"builtin","nvenc","qsv","amf","videotoolbox","vaapi","d3d11va","cuda","software"};
    return b <= software ? labels[b] : "invalid";
}
struct Limits {
    unsigned width = 0, height = 0, fps = 0;
    bool valid() const {
        return width>=16 && height>=16 && width<=4096 && height<=4096 &&
               !((width|height)&1) && width*height<=4096*2160 && fps && (fps<=60 || fps==120);
    }
    bool covers(Limits v) const {
        return valid() && v.valid() && v.width<=width && v.height<=height &&
               uint64_t(v.width)*v.height*v.fps <= uint64_t(width)*height*fps;
    }
};
} // namespace odesk::video
