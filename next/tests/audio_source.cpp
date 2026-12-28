#include "adapters/audio/device.hpp"
#include <math.h>
#include <new>
namespace odesk::audio {
struct Device::Impl { unsigned mask=0; bool host=false; unsigned position=0; };
Device::~Device() { close(); }
void Device::close() { delete p; p=nullptr; }
unsigned Device::configure(bool host,unsigned wanted,Choices&,uint64_t) {
    if (!p && wanted) p=new(std::nothrow) Impl;
    if (!p) return 0;
    p->host=host;
    return p->mask=wanted;
}
bool Device::capture(Block& b) {
    if (!p || !(p->mask&send)) return false;
    b.channels=p->host?2:1;
    for (unsigned i=0;i<samples;++i) {
        float v=.35f*sinf(float(p->position++%48000)*(p->host?.057595865f:.11519173f));
        b.pcm[i*b.channels]=v;
        if (p->host) b.pcm[i*2+1]=v;
    }
    return true;
}
bool Device::render(const Block& b) {
    if (!p || !(p->mask&receive) || b.channels!=(p->host?1u:2u)) return false;
    float energy=0;
    for (unsigned i=0;i<samples;++i) energy+=b.pcm[i*b.channels]*b.pcm[i*b.channels];
    return energy>1;
}
} // namespace odesk::audio
