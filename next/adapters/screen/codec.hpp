#pragma once
#include "adapters/screen/platform.hpp"

namespace odesk::screen {
constexpr unsigned max_bytes = 4u << 20;
inline bool dimensions(unsigned w, unsigned h) {
    return w >= 16 && h >= 16 && w <= 4096 && h <= 4096 && w*h <= 4096*2160;
}
struct Unit {
    uint8_t* bytes = nullptr;
    unsigned size = 0, width = 0, height = 0;
    bool key = false;
    uint64_t stamp = 0;
    bool hevc = false; // Annex B is handed to the native Apple decoder.
};
// One encoder or decoder per role. All storage, including the current access unit,
// belongs to this session. No reference to mapped GPU memory escapes convert().
class Codec {
    void* encoder = nullptr;
    void* decoder = nullptr;
    uint8_t* pixels = nullptr;
    bool identical = false;
    unsigned width = 0, height = 0;
    static constexpr unsigned max_bps = 1800000;
    unsigned target_bps = max_bps;
    unsigned ceiling_fps = 0, target_fps = 0;
    uint64_t encoded = 0, origin_ms = 0;
    bool configure(unsigned w, unsigned h, unsigned ceiling);
public:
    Codec() = default;
    Codec(const Codec&) = delete;
    Codec& operator=(const Codec&) = delete;
    ~Codec() { reset(); }
    // The negotiated ceiling sizes the SPS. The active target may change on
    // any frame (including a retry of the current I420 copy).
    bool convert(const Image&, unsigned ceiling = 60, bool raw_only = false);
    const uint8_t* i420() const { return pixels; }
    bool duplicate() const { return identical; }
    bool software_encoder();
    bool encode(Unit&, uint64_t encoder_ms, unsigned video_bps = max_bps, unsigned fps = 15);
    bool decode(const Unit&, bool restart, Picture&);
    void reset();
    bool empty() const { return !encoder && !decoder && !pixels; }
};
} // namespace odesk::screen
