#pragma once
#include "ports/texture.hpp"

namespace odesk::screen {
struct Image;
class Texture {
    struct State;
    State* state=nullptr;
public:
    Texture()=default;
    Texture(const Texture&)=delete;
    Texture& operator=(const Texture&)=delete;
    bool empty() const { return !state; }
#ifdef _WIN32
    ~Texture() { reset(); }
    void reset();
    bool copy(void* source);
    video::TextureRef ref() const;
    bool map(Image& image);
#ifdef ODESK_SCREEN_TEST
    bool synthetic(const Image& image,bool timeout);
#endif
#else
    void reset() {}
    video::TextureRef ref() const { return {}; }
    bool map(Image&) { return false; }
#endif
};
} // namespace odesk::screen
