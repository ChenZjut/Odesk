#pragma once
#include <stdint.h>
#include <stddef.h>

namespace odesk::screen {
enum class Decision { pending, allow_view, stop };
enum class Capture { idle, image, rebuild, failed };
struct Image {
    const uint8_t* bgra;
    unsigned width, height, pitch;
    uint64_t time_ms;
};
struct Picture {
    const uint8_t* y;
    const uint8_t* u;
    const uint8_t* v;
    unsigned width, height, stride, chroma;
};
struct Source {
    uint64_t deadline;
    unsigned actor;
    bool lan;
    uint8_t fingerprint[6];
};
// Implementations are selected by the linker. The real executable has no scripted consent.
class Platform {
    struct Impl;
    Impl* p = nullptr;
public:
    Platform() = default;
    Platform(const Platform&) = delete;
    Platform& operator=(const Platform&) = delete;
    ~Platform();
    bool init(const char* mode, bool host);
    bool prompt(const Source&);
    Decision decision() const;
    bool indicate();
    bool visible() const;
    void dismiss();
    bool capture_open();
    Capture acquire(Image&);
    void release(); // end the borrowed BGRA lifetime before encoding
    void capture_close();
    bool display(const Picture&); // planes borrowed until next decode
    bool watching() const;
    void close_view();
    bool clean() const;
};
} // namespace odesk::screen
