#pragma once
#include "ports/media_format.hpp"

namespace odesk::video {
// Local identifiers only. Never serialized in a network message.
struct TextureRef {
    uint64_t handle=0;
    uint32_t low=0;
    int32_t high=0;
    unsigned vendor=0;
    bool supports(unsigned b) const {
        return handle && ((vendor==0x10de && b==nvenc) || (vendor==0x1002 && b==amf) ||
                          (vendor==0x8086 && b==qsv));
    }
};
struct TexturePlan {
    unsigned resets=0, retries=0, device_losses=0;
    bool disabled=false;
    bool try_native(unsigned encoder,unsigned w,unsigned h) const {
        return !disabled && (encoder==nvenc || encoder==qsv || encoder==amf) &&
               !((w|h)&1) && w>=16 && h>=16;
    }
    // Capture can lose access several times during a mode switch. Revoke
    // outstanding GPU work on each loss. Keep the original capture retry cap.
    bool lost(bool device_error) {
        ++resets;
        if (device_error && ++device_losses>=3) disabled=true;
        return ++retries<=8;
    }
    void published() { retries=0; }
    void reject() { disabled=true; }
};
} // namespace odesk::video
