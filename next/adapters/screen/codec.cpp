#include "adapters/screen/codec.hpp"
#include "codec_api.h"
#include <stdlib.h>
#include <string.h>

namespace odesk::screen {
void Codec::reset() {
    if (encoder) {
        auto* e = static_cast<ISVCEncoder*>(encoder);
        e->Uninitialize();
        WelsDestroySVCEncoder(e);
        encoder = nullptr;
    }
    if (decoder) {
        auto* d = static_cast<ISVCDecoder*>(decoder);
        d->Uninitialize();
        WelsDestroyDecoder(d);
        decoder = nullptr;
    }
    free(pixels);
    pixels = nullptr;
    identical = false;
    width = height = 0;
    ceiling_fps = target_fps = 0;
    encoded = 0;
}

bool Codec::configure(unsigned w, unsigned h, unsigned ceiling) {
    reset();
    ISVCEncoder* e = nullptr;
    if (WelsCreateSVCEncoder(&e) || !e) return false;
    encoder = e;
    SEncParamExt cfg{};
    if (e->GetDefaultParams(&cfg)) return false;
    // Screen change detection helps high-resolution document motion,
    // but on small previews a changed region can cover most blocks and
    // cause an intra frame on every update. Retain inter coding there.
    const bool desktop=w*h>=1280*720;
    cfg.iUsageType = desktop ? SCREEN_CONTENT_REAL_TIME : CAMERA_VIDEO_REAL_TIME;
    // Let the post-scroll P frame refine residuals on stationary text.
    cfg.bEnableBackgroundDetection = false;
    cfg.iPicWidth = int(w);
    cfg.iPicHeight = int(h);
    cfg.iRCMode = RC_BITRATE_MODE;
    target_bps = max_bps;
    cfg.iTargetBitrate = int(target_bps);
    // OpenH264 chooses its level at initialization. A weak first lease must
    // not leave the SPS describing a lower rate than a later recovery.
    cfg.fMaxFrameRate = float(ceiling);
    cfg.iMultipleThreadIdc = 1;
    cfg.iSpatialLayerNum = cfg.iTemporalLayerNum = 1;
    cfg.bEnableFrameSkip = true;
    if (desktop) {
        cfg.bEnableAdaptiveQuant = false;
        // Preserve the one-thread-per-stream bound during contention.
        cfg.iComplexityMode = LOW_COMPLEXITY;
    }
    cfg.bEnableSceneChangeDetect = desktop;
    // Retain at least four seconds between periodic IDRs at full speed.
    cfg.uiIntraPeriod = ceiling > 15 ? 4*ceiling : 60;
    auto& layer = cfg.sSpatialLayers[0];
    layer.iVideoWidth = int(w);
    layer.iVideoHeight = int(h);
    layer.fFrameRate = cfg.fMaxFrameRate;
    layer.iSpatialBitrate = cfg.iTargetBitrate;
    layer.uiProfileIdc = PRO_BASELINE;
    if (e->InitializeExt(&cfg)) return false;
    pixels = static_cast<uint8_t*>(malloc(w*h*3/2));
    if (!pixels) return false;
    width = w;
    height = h;
    ceiling_fps = target_fps = ceiling;
    return true;
}

bool Codec::software_encoder() {
    if (encoder) return true;
    if (!pixels) return false;
    auto* saved=pixels;
    pixels=nullptr;
    bool ok=configure(width,height,ceiling_fps);
    free(pixels);
    pixels=saved;
    return ok;
}

bool Codec::convert(const Image& src, unsigned ceiling, bool raw_only) {
    if (!ceiling || ceiling > 60 || !src.bgra || !dimensions(src.width,src.height) ||
        src.pitch < 4*src.width || src.pitch > 65536) return false;
    const unsigned w = (src.width+1) & ~1u, h = (src.height+1) & ~1u;
    identical = pixels && w==width && h==height && ceiling==ceiling_fps;
    if (w != width || h != height || ceiling != ceiling_fps) {
        if (raw_only) {
            reset();
            pixels=static_cast<uint8_t*>(malloc(w*h*3/2));
            if (!pixels) return false;
            width=w; height=h; ceiling_fps=ceiling;
        } else if (!configure(w,h,ceiling)) return false;
    }
    // Limited-range BT.601, 2x2 chroma averaging. Replicate an odd last column or row.
    auto* u = pixels+w*h;
    auto* v = u+w*h/4;
    for (unsigned y = 0; y < h; y += 2) {
        const auto* row = src.bgra+y*src.pitch;
        const auto* next = y+1 < src.height ? row+src.pitch : row;
        for (unsigned x = 0; x < w; x += 2) {
            const unsigned i = x*4, j = x+1 < src.width ? i+4 : i;
            int r = 0, g = 0, b = 0;
            auto luma = [&](const uint8_t* p) {
                b += p[0]; g += p[1]; r += p[2];
                return uint8_t(16+((66*p[2]+129*p[1]+25*p[0]+128)>>8));
            };
            auto* dst = pixels+y*w+x;
            // Compare every coded sample as it is replaced, including chroma.
            // Padding and BGRA alpha never trigger another encode.
            auto store = [&](uint8_t& to,uint8_t value) {
                if (identical && to!=value) identical=false;
                to=value;
            };
            store(dst[0],luma(row+i));
            store(dst[1],luma(row+j));
            store(dst[w],luma(next+i));
            store(dst[w+1],luma(next+j));
            store(*u++,uint8_t(128+((-38*r-74*g+112*b+512)>>10)));
            store(*v++,uint8_t(128+((112*r-94*g-18*b+512)>>10)));
        }
    }
    return true;
}

bool Codec::encode(Unit& out, uint64_t encoder_ms, unsigned video_bps, unsigned fps) {
    auto* e = static_cast<ISVCEncoder*>(encoder);
    out.size = 0;
    out.key = false;
    if (!e || !pixels || !out.bytes || !fps || fps > ceiling_fps || video_bps < fps) return false;
    // Keep the encoder and its prediction history across lease updates. A
    // target is not a hard wire limit, so fragments are also paced on send.
    if (fps != target_fps) {
        float rate = float(fps);
        if (e->SetOption(ENCODER_OPTION_FRAME_RATE,&rate) ||
            e->GetOption(ENCODER_OPTION_FRAME_RATE,&rate) || rate != float(fps)) return false;
        target_fps = fps;
    }
    const auto target = video_bps < max_bps ? video_bps : max_bps;
    if (target != target_bps) {
        SBitrateInfo rate{SPATIAL_LAYER_ALL,int(target)};
        if (e->SetOption(ENCODER_OPTION_BITRATE,&rate)) return false;
        target_bps = target;
    }
    SSourcePicture src{};
    src.iColorFormat = videoFormatI420;
    src.iPicWidth = src.iStride[0] = int(width);
    src.iPicHeight = int(height);
    src.iStride[1] = src.iStride[2] = int(width/2);
    src.pData[0] = pixels;
    src.pData[1] = pixels+width*height;
    src.pData[2] = pixels+width*height*5/4;
    // OpenH264's first statistics interval starts at zero. Do not include
    // machine uptime (or a previous encoder's time) in its rate calculation.
    if (!encoded) origin_ms = encoder_ms;
    if (encoder_ms < origin_ms) return false;
    src.uiTimeStamp = static_cast<long long>(encoder_ms-origin_ms+1);
    if (!encoded && e->ForceIntraFrame(true)) return false;
    SFrameBSInfo info{};
    if (e->EncodeFrame(&src,&info)) return false;
    if (info.eFrameType == videoFrameTypeSkip && encoded) return true;
    if (info.iFrameSizeInBytes <= 0 || info.iFrameSizeInBytes > int(max_bytes)) return false;
    out.width = width; out.height = height;
    bool sps = false, pps = false, idr = false;
    for (int l = 0; l < info.iLayerNum; ++l) {
        const auto& layer = info.sLayerInfo[l];
        const auto* p = layer.pBsBuf;
        for (int n = 0; n < layer.iNalCount; ++n) {
            const int len = layer.pNalLengthInByte[n];
            if (!p || len < 5 || len > int(max_bytes-out.size)) return false;
            const unsigned prefix = p[2] == 1 ? 3 : 4;
            if (p[0] || p[1] || p[prefix-1] != 1) return false;
            const auto kind = p[prefix]&31;
            sps |= kind == 7;
            pps |= kind == 8;
            idr |= kind == 5;
            memcpy(out.bytes+out.size,p,size_t(len));
            out.size += unsigned(len);
            p += len;
        }
    }
    if (int(out.size) != info.iFrameSizeInBytes || (!encoded && !(sps && pps && idr))) return false;
    out.key = idr;
    ++encoded;
    return true;
}

bool Codec::decode(const Unit& in, bool restart, Picture& picture) {
    if (!in.bytes || !in.size || in.size > max_bytes || !dimensions(in.width,in.height) ||
        ((in.width|in.height)&1)) return false;
    if (restart) {
        reset();
        ISVCDecoder* d = nullptr;
        if (!in.key || WelsCreateDecoder(&d) || !d) return false;
        decoder = d;
        SDecodingParam p{};
        p.sVideoProperty.eVideoBsType = VIDEO_BITSTREAM_AVC;
        if (d->Initialize(&p)) return false;
        width = in.width;
        height = in.height;
    }
    if (!decoder || width != in.width || height != in.height) return false;
    unsigned char* planes[3]{};
    SBufferInfo info{};
    if (static_cast<ISVCDecoder*>(decoder)->DecodeFrameNoDelay(in.bytes,int(in.size),planes,&info) != dsErrorFree ||
        info.iBufferStatus != 1 || !planes[0] || !planes[1] || !planes[2]) return false;
    const auto& b = info.UsrData.sSystemBuffer;
    if (b.iWidth != int(width) || b.iHeight != int(height) ||
        b.iStride[0] < int(width) || b.iStride[1] < int(width/2)) return false;
    picture = {planes[0],planes[1],planes[2],width,height,unsigned(b.iStride[0]),unsigned(b.iStride[1])};
    return true;
}
} // namespace odesk::screen
