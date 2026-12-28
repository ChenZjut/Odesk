#pragma once
#include "ports/texture.hpp"

namespace odesk::video {
// Private local IPC only. The shared buffer never holds a desktop until consent.
constexpr unsigned max_raw = 4096*2160*3/2, max_au = 4u<<20;
struct Job {
    unsigned format, backend, encode, width, height, fps, bps, size, key;
    TextureRef texture{};
    unsigned raw() const { return width*height*3/2; }
    bool valid() const {
        return format>=avc && format<=av1 && backend && backend<=software && encode<=1 &&
               Limits{width,height,fps}.valid() && bps>=32000 && bps<=1800000 && key<=1 &&
               (texture.handle ? encode && texture.supports(backend) && !size :
                encode ? size==raw() : size && size<=max_au);
    }
};
class Worker {
    struct Impl;
    Impl* impl = nullptr;
public:
    Worker() = default;
    ~Worker();
    Worker(const Worker&) = delete;
    Worker& operator=(const Worker&) = delete;
    void stop();
    bool idle() const { return !impl; }
    // A borrowed decode result is valid only until the next process or stop.
    const uint8_t* borrowed() const;
    bool process(Job& job, const uint8_t* src, uint8_t* dst);
};
} // namespace odesk::video
