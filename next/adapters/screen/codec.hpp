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
};
// One encoder or decoder per role. All storage, including the current access unit,
// belongs to this session. No reference to mapped GPU memory escapes convert().
class Codec {
    void* encoder = nullptr;
    void* decoder = nullptr;
    uint8_t* pixels = nullptr;
    unsigned width = 0, height = 0;
    static constexpr unsigned max_bps = 1800000;
    unsigned target_bps = max_bps;
    uint64_t encoded = 0;
    bool configure(unsigned w, unsigned h);
public:
    Codec() = default;
    Codec(const Codec&) = delete;
    Codec& operator=(const Codec&) = delete;
    ~Codec() { reset(); }
    bool convert(const Image&);
    bool encode(Unit&, uint64_t encoder_ms, unsigned video_bps = max_bps);
    bool decode(const Unit&, bool restart, Picture&);
    void reset();
    bool empty() const { return !encoder && !decoder && !pixels; }
};
} // namespace odesk::screen
