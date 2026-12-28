#include "adapters/screen/apple.hpp"
#include <dispatch/dispatch.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>

namespace odesk::screen {
Decoder::~Decoder() {
    reset();
    free(data);
}
void Decoder::reset() {
    accelerated=false;
    if (session) {
        VTDecompressionSessionWaitForAsynchronousFrames(session);
        VTDecompressionSessionInvalidate(session);
        CFRelease(session);
        session = nullptr;
    }
    if (format) { CFRelease(format); format = nullptr; }
    if (output) { CVPixelBufferRelease(output); output = nullptr; }
}
CVPixelBufferRef Decoder::upload(const Picture& p) {
    reset();
    NSDictionary* options=@{
        (__bridge NSString*)kCVPixelBufferMetalCompatibilityKey:@YES,
        (__bridge NSString*)kCVPixelBufferIOSurfacePropertiesKey:@{}
    };
    if (CVPixelBufferCreate(nullptr,p.width,p.height,kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
            (__bridge CFDictionaryRef)options,&output) || CVPixelBufferLockBaseAddress(output,0)) return nullptr;
    auto* y=static_cast<uint8_t*>(CVPixelBufferGetBaseAddressOfPlane(output,0));
    auto* uv=static_cast<uint8_t*>(CVPixelBufferGetBaseAddressOfPlane(output,1));
    if (y && uv) {
        for (unsigned r=0;r<p.height;++r)
            memcpy(y+r*CVPixelBufferGetBytesPerRowOfPlane(output,0),p.y+r*p.stride,p.width);
        for (unsigned r=0;r<p.height/2;++r) {
            auto* row=uv+r*CVPixelBufferGetBytesPerRowOfPlane(output,1);
            for (unsigned x=0;x<p.width/2;++x) {
                row[2*x]=p.u[r*p.chroma+x];
                row[2*x+1]=p.v[r*p.chroma+x];
            }
        }
    }
    CVPixelBufferUnlockBaseAddress(output,0);
    return y && uv ? output : nullptr;
}
bool Decoder::open(const Unit& u, const Avcc& packet) {
    const uint8_t* sets[] = {packet.vps,packet.sps,packet.pps};
    size_t lengths[] = {packet.vps_size,packet.sps_size,packet.pps_size};
    if (u.hevc ? CMVideoFormatDescriptionCreateFromHEVCParameterSets(nullptr,3,sets,lengths,4,nullptr,&format)
               : CMVideoFormatDescriptionCreateFromH264ParameterSets(nullptr,2,sets+1,lengths+1,4,&format))
        return false;
    const auto dim = CMVideoFormatDescriptionGetDimensions(format);
    if (dim.width != int(u.width) || dim.height != int(u.height)) return false;
    NSDictionary* spec = @{(__bridge NSString*)kVTVideoDecoderSpecification_EnableHardwareAcceleratedVideoDecoder:@YES};
    NSDictionary* attrs = @{
        (__bridge NSString*)kCVPixelBufferPixelFormatTypeKey:@(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange),
        (__bridge NSString*)kCVPixelBufferMetalCompatibilityKey:@YES,
        (__bridge NSString*)kCVPixelBufferIOSurfacePropertiesKey:@{}
    };
    VTDecompressionOutputCallbackRecord cb{};
    cb.decompressionOutputRefCon = this;
    cb.decompressionOutputCallback = [](void* ctx, void*, OSStatus result, VTDecodeInfoFlags flags,
                                        CVImageBufferRef image, CMTime, CMTime) {
        auto& decoder = *static_cast<Decoder*>(ctx);
        if (!result && !(flags & kVTDecodeInfo_FrameDropped) && image && !decoder.output)
            decoder.output = CVPixelBufferRetain(image);
    };
    if (VTDecompressionSessionCreate(nullptr,format,(__bridge CFDictionaryRef)spec,
            (__bridge CFDictionaryRef)attrs,&cb,&session)) return false;
    VTSessionSetProperty(session,kVTDecompressionPropertyKey_RealTime,kCFBooleanTrue);
    CFTypeRef hw = nullptr;
    VTSessionCopyProperty(session,kVTDecompressionPropertyKey_UsingHardwareAcceleratedVideoDecoder,
                          nullptr,&hw);
    fprintf(stderr,"VideoToolbox %s %ux%u\n",!hw ? "unknown" :
            CFEqual(hw,kCFBooleanTrue) ? "hardware" : "software",u.width,u.height);
    accelerated=hw && CFEqual(hw,kCFBooleanTrue);
    if (hw) CFRelease(hw);
    return true;
}

CVPixelBufferRef Decoder::decode(const Unit& u, bool restart) {
    if (!dimensions(u.width,u.height) || ((u.width|u.height)&1) || (restart && !u.key)) return nullptr;
    if (!data) data = static_cast<uint8_t*>(malloc(max_bytes+4096));
    Avcc packet;
    if (!packet.parse(u,data,max_bytes+4096)) return nullptr;
    if (u.key) {
        // Rebuild on a stream generation change or new parameter sets, including
        // same-size DXGI recovery. Periodic identical IDRs can reuse the session.
        bool reuse = session && !restart && CMFormatDescriptionGetMediaSubType(format)==
                     (u.hevc ? kCMVideoCodecType_HEVC : kCMVideoCodecType_H264);
        const uint8_t* sets[]={packet.vps,packet.sps,packet.pps};
        const size_t lengths[]={packet.vps_size,packet.sps_size,packet.pps_size};
        for (unsigned i = u.hevc ? 0 : 1; reuse && i < 3; ++i) {
            const uint8_t* bytes = nullptr;
            size_t length = 0;
            const auto status=u.hevc ?
                CMVideoFormatDescriptionGetHEVCParameterSetAtIndex(format,i,&bytes,&length,nullptr,nullptr) :
                CMVideoFormatDescriptionGetH264ParameterSetAtIndex(format,i-1,&bytes,&length,nullptr,nullptr);
            reuse=!status && length==lengths[i] && !memcmp(bytes,sets[i],length);
        }
        if (!reuse) {
            reset();
            if (!open(u,packet)) return nullptr;
        }
    }
    if (!session) return nullptr;
    if (output) { CVPixelBufferRelease(output); output = nullptr; }
    CMBlockBufferRef block = nullptr;
    CMSampleBufferRef sample = nullptr;
    if (CMBlockBufferCreateWithMemoryBlock(nullptr,nullptr,packet.size,nullptr,nullptr,
            0,packet.size,0,&block)) return nullptr;
    OSStatus status = CMBlockBufferReplaceDataBytes(data,block,0,packet.size);
    CMSampleTimingInfo timing{kCMTimeInvalid,CMTimeMake(int64_t(u.stamp),1000),kCMTimeInvalid};
    if (!status) status = CMSampleBufferCreateReady(nullptr,block,format,1,1,&timing,1,&packet.size,&sample);
    CFRelease(block);
    if (status) return nullptr;
    // One AU in flight, no B-frame reordering. The callback retains the buffer
    // only through the following presentation / redraw.
    status = VTDecompressionSessionDecodeFrame(session,sample,0,nullptr,nullptr);
    CFRelease(sample);
    if (VTDecompressionSessionWaitForAsynchronousFrames(session) || status || !output ||
        CVPixelBufferGetWidth(output) != u.width || CVPixelBufferGetHeight(output) != u.height ||
        CVPixelBufferGetPlaneCount(output) != 2 ||
        CVPixelBufferGetPixelFormatType(output) != kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange)
        return nullptr;
    return output;
}

namespace {
constexpr const char* shader = R"metal(
#include <metal_stdlib>
using namespace metal;
struct Vertex { float4 pos [[position]]; float2 uv; };
vertex Vertex screenVertex(uint n [[vertex_id]], constant float2& crop [[buffer(0)]]) {
    float2 xy = float2(n & 1, n >> 1);
    Vertex v;
    v.pos = float4(xy.x*2-1, 1-xy.y*2, 0, 1);
    v.uv = xy*crop;
    return v;
}
fragment float4 screenColor(Vertex v [[stage_in]], texture2d<float> y [[texture(0)]],
                             texture2d<float> uv [[texture(1)]]) {
    constexpr sampler s(coord::normalized, address::clamp_to_edge, filter::linear);
    float l = 1.16438356*(y.sample(s,v.uv).r-16.0/255.0);
    float2 c = uv.sample(s,v.uv).rg-128.0/255.0;
    return float4(l+1.596*c.y,l-0.392*c.x-0.813*c.y,l+2.017*c.x,1);
}
)metal";
struct Plane {
    CVMetalTextureRef texture = nullptr;
    ~Plane() { if (texture) CFRelease(texture); }
};
}
Renderer::~Renderer() {
    if (cache) CFRelease(cache);
}
bool Renderer::open(id<MTLDevice> gpu) {
    if (!gpu || CVMetalTextureCacheCreate(nullptr,nullptr,gpu,nullptr,&cache)) return false;
    queue = [gpu newCommandQueue];
    NSError* error = nil;
    id<MTLLibrary> library = [gpu newLibraryWithSource:[NSString stringWithUTF8String:shader]
                                               options:nil error:&error];
    MTLRenderPipelineDescriptor* desc = [MTLRenderPipelineDescriptor new];
    desc.vertexFunction = [library newFunctionWithName:@"screenVertex"];
    desc.fragmentFunction = [library newFunctionWithName:@"screenColor"];
    desc.colorAttachments[0].pixelFormat = MTLPixelFormatBGRA8Unorm;
    if (!queue || !desc.vertexFunction || !desc.fragmentFunction) return false;
    pipeline = [gpu newRenderPipelineStateWithDescriptor:desc error:&error];
    return pipeline != nil;
}
bool Renderer::draw(CVPixelBufferRef image, unsigned w, unsigned h, Viewport r,
                    id<MTLTexture> target, id<CAMetalDrawable> drawable) {
    if (!target || !image || !r.width || !r.height || !w || !h ||
        r.left+r.width > target.width || r.top+r.height > target.height) return false;
    Plane planes[2];
    id<MTLTexture> textures[2];
    for (int i = 0; i < 2; ++i) {
        if (CVMetalTextureCacheCreateTextureFromImage(nullptr,cache,image,nullptr,
                i ? MTLPixelFormatRG8Unorm : MTLPixelFormatR8Unorm,
                CVPixelBufferGetWidthOfPlane(image,i),CVPixelBufferGetHeightOfPlane(image,i),
                i,&planes[i].texture)) return false;
        textures[i] = CVMetalTextureGetTexture(planes[i].texture);
        if (!textures[i]) return false;
    }
    MTLRenderPassDescriptor* pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = target;
    pass.colorAttachments[0].loadAction = MTLLoadActionClear;
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    pass.colorAttachments[0].clearColor = MTLClearColorMake(0.025,0.04,0.04,1);
    id<MTLCommandBuffer> cmd = [queue commandBuffer];
    id<MTLRenderCommandEncoder> encoder = [cmd renderCommandEncoderWithDescriptor:pass];
    if (!encoder) return false;
    float crop[] = {float(w)/textures[0].width,float(h)/textures[0].height};
    MTLViewport view{double(r.left),double(r.top),double(r.width),double(r.height),0,1};
    [encoder setViewport:view];
    [encoder setRenderPipelineState:pipeline];
    [encoder setVertexBytes:crop length:sizeof(crop) atIndex:0];
    [encoder setFragmentTexture:textures[0] atIndex:0];
    [encoder setFragmentTexture:textures[1] atIndex:1];
    [encoder drawPrimitives:MTLPrimitiveTypeTriangleStrip vertexStart:0 vertexCount:4];
    [encoder endEncoding];
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    __block BOOL shown = NO;
    if (drawable) {
        [drawable addPresentedHandler:^(id<MTLDrawable> d) {
            shown = d.presentedTime > 0;
            dispatch_semaphore_signal(done);
        }];
        [cmd presentDrawable:drawable];
    }
    // Never call back into a closed window. Even on timeout the submitted GPU
    // operation owns its planes until completion, independently of this session.
    dispatch_semaphore_t finished = dispatch_semaphore_create(0);
    CVMetalTextureRef y = planes[0].texture, uv = planes[1].texture;
    CFRetain(y);
    CFRetain(uv);
    CVPixelBufferRetain(image);
    [cmd addCompletedHandler:^(id<MTLCommandBuffer>) {
        CFRelease(y);
        CFRelease(uv);
        CVPixelBufferRelease(image);
        dispatch_semaphore_signal(finished);
    }];
    const auto until = dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_SEC);
    [cmd commit];
    if (dispatch_semaphore_wait(finished,until) || cmd.status != MTLCommandBufferStatusCompleted)
        return false;
    return !drawable || (!dispatch_semaphore_wait(done,until) && shown);
}
} // namespace odesk::screen
