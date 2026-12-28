#pragma once
#include "ports/audio.hpp"
#include "adapters/screen/input.hpp"
#include "ports/screen_state.hpp"
#include "ports/scene.hpp"
#include <stdint.h>
#include <stddef.h>

namespace odesk::screen {
enum class Decision { pending, allow_view, allow_control, stop };
enum class Capture { idle, image, rebuild, device_lost, failed, finished };
struct Image {
    const uint8_t* bgra;
    unsigned width, height, pitch;
    uint64_t time_ms;
    unsigned refresh_fps = 60;
    // Borrowed until Platform::release. Only DXGI supplies a native surface.
    void* native = nullptr;
    void* source = nullptr;
    Capture (*readback)(void*,Image&) = nullptr;
    bool scroll = false;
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
    bool control = false;
};
// Implementations are selected by the linker. The real executable has no scripted consent.
class Platform {
    struct Impl;
    Impl* p = nullptr;
public:
    Events events;
    bool files=false;
    audio::Choices sound{};
    PictureMenu menu{};
    unsigned scene_mask=7;
    bool game_channel=false, software_decode=false;
    uint64_t monitor=1;
    unsigned refresh_hz=60, decoded_fps=0, presented_fps=0;
    bool measured=false;
    bool pointer_channel=false;
    bool attention_channel=false, foreground=true, wall=false;
    unsigned dpi=96;
    Pointer pointer{};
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
    void refresh();
    bool release(); // end the borrowed surface lifetime, discard it on access loss
    void capture_close();
    bool current_layout(unsigned width, unsigned height);
    bool inject(Event, unsigned width, unsigned height);
    bool release_inputs();
#ifdef ODESK_MAC_VIEW
    bool prepare_view(const struct Unit&, bool restart, const Picture* external = nullptr);
    bool present_view();
#ifdef ODESK_MAC_TEST
    struct Probe;
    Probe* probe = nullptr;
    void end_probe();
#endif
#endif
    bool display(const Picture&); // planes borrowed until next decode
    bool watching();
    bool show(Notice);
    void close_view();
    bool clean() const;
};
} // namespace odesk::screen
