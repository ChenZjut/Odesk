#pragma once
#include "ports/audio.hpp"

namespace odesk::audio {
// Only the live target links OS devices. The synthetic endpoint cannot
// request a microphone or write samples to a real output.
class Device {
    struct Impl;
    Impl* p=nullptr;
#ifdef __APPLE__
    uint64_t retry=0;
#endif
public:
    Device()=default;
    Device(const Device&)=delete;
    ~Device();
    unsigned configure(bool host,unsigned wanted,Choices&,uint64_t now);
    bool capture(Block&);
    bool render(const Block&);
    void close();
};

inline float clip(float v) {
    return !(v==v) ? 0 : v>1 ? 1 : v< -1 ? -1 : v;
}
// Windows canonical FL FR FC LFE BL BR [SL SR]. No LFE in speech.
// Peak-normalise the coefficients, including correlated full scale input.
inline void mix(const float* in,unsigned channels,float* out) {
    if (channels==1 || channels==2) {
        out[0]=clip(in[0]); out[1]=clip(in[channels-1]);
    } else if (channels==6 || channels==8) {
        for (unsigned i=0;i<2;++i)
            out[i]=clip((in[i]+.7071f*in[2]+.5f*in[4+i]+
                (channels==8?.5f*in[6+i]:0))/(channels==8?2.7071f:2.2071f));
    } else out[0]=out[1]=0;
}
} // namespace odesk::audio
