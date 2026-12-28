#pragma once
#include "adapters/screen/avcc.hpp"
#include <CoreMedia/CoreMedia.h>
#include <CoreVideo/CoreVideo.h>
#include <Metal/Metal.h>
#include <QuartzCore/CAMetalLayer.h>
#include <VideoToolbox/VideoToolbox.h>

namespace odesk::screen {
class Decoder {
    CMVideoFormatDescriptionRef format = nullptr;
    VTDecompressionSessionRef session = nullptr;
    CVPixelBufferRef output = nullptr;
    uint8_t* data = nullptr;
    bool open(const Unit&, const Avcc&);
public:
    bool accelerated=false;
    Decoder() = default;
    Decoder(const Decoder&) = delete;
    Decoder& operator=(const Decoder&) = delete;
    ~Decoder();
    void reset();
    CVPixelBufferRef decode(const Unit&, bool restart);
    CVPixelBufferRef upload(const Picture&);
};
class Renderer {
    id<MTLCommandQueue> queue = nil;
    id<MTLRenderPipelineState> pipeline = nil;
    CVMetalTextureCacheRef cache = nullptr;
public:
    Renderer() = default;
    Renderer(const Renderer&) = delete;
    Renderer& operator=(const Renderer&) = delete;
    ~Renderer();
    bool open(id<MTLDevice>);
    bool draw(CVPixelBufferRef, unsigned width, unsigned height, Viewport,
              id<MTLTexture>, id<CAMetalDrawable>);
};
} // namespace odesk::screen
