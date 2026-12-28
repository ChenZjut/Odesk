// Uses the production decoder and renderer, without creating a window, capturing
// a desktop or sending OS events. A VM without Metal must still pass VT decode.
#include "adapters/screen/apple.hpp"
#include <stdio.h>

namespace odesk::screen {
struct Platform::Probe {
    CVPixelBufferRef pending=nullptr;
    Decoder decoder;
    Renderer renderer;
    id<MTLDevice> device = nil;
    bool check(CVPixelBufferRef image, unsigned w, unsigned h, unsigned reference) {
        if (!device) return true;
        auto desc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm
                     width:w height:h+16 mipmapped:NO];
        desc.usage = MTLTextureUsageRenderTarget;
        desc.storageMode = MTLStorageModeShared;
        id<MTLTexture> target = [device newTextureWithDescriptor:desc];
        auto area = Viewport::fit(w,h+16,w,h);
        if (!renderer.draw(image,w,h,area,target,nil)) return false;
        uint8_t bgra[4]{};
        [target getBytes:bgra bytesPerRow:4 fromRegion:MTLRegionMake2D(16,24,1,1) mipmapLevel:0];
        int expected = (int(reference)-16)*255/219;
        int luma = (77*bgra[2]+150*bgra[1]+29*bgra[0]+128)>>8;
        if (luma < expected-24 || luma > expected+24) return false;
        [target getBytes:bgra bytesPerRow:4 fromRegion:MTLRegionMake2D(16,2,1,1) mipmapLevel:0];
        return bgra[0] < 16 && bgra[1] < 16 && bgra[2] < 16;
    }
};
bool Platform::prepare_view(const Unit& u, bool restart, const Picture* external) {
    @autoreleasepool {
        if (!probe) {
            probe = new Probe;
            probe->device = MTLCreateSystemDefaultDevice();
            if (probe->device) {
                if (!probe->renderer.open(probe->device)) return false;
                fprintf(stderr,"05B Metal offscreen enabled\n");
            } else fprintf(stderr,"05B Metal SKIP (no device), VideoToolbox required\n");
        }
        probe->pending=external ? probe->decoder.upload(*external) : probe->decoder.decode(u,restart);
        return probe->pending!=nullptr;
    }
}
bool Platform::present_view() {
    @autoreleasepool {
        auto image=probe->pending;
        probe->pending=nullptr;
        if (!image || CVPixelBufferLockBaseAddress(image,kCVPixelBufferLock_ReadOnly)) return false;
        const auto* y = static_cast<const uint8_t*>(CVPixelBufferGetBaseAddressOfPlane(image,0));
        auto stride = unsigned(CVPixelBufferGetBytesPerRowOfPlane(image,0));
        unsigned value = y ? y[16*stride+16] : 0;
        bool ok = y && display({y,nullptr,nullptr,unsigned(CVPixelBufferGetWidth(image)),
                                unsigned(CVPixelBufferGetHeight(image)),stride,0});
        CVPixelBufferUnlockBaseAddress(image,kCVPixelBufferLock_ReadOnly);
        return ok && probe->check(image,events.width,events.height,value);
    }
}
void Platform::end_probe() {
    @autoreleasepool { delete probe; probe = nullptr; }
}
} // namespace odesk::screen
