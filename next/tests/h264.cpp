// Local synthetic frames only. This test does not participate in SDP negotiation.
#include "codec_api.h"
#include "adapters/screen/codec.hpp"
#include <stdio.h>
#include <string.h>

namespace {
constexpr int width = 160, height = 96, pixels = width * height;
struct CodecPair {
    ISVCEncoder* enc = nullptr;
    ISVCDecoder* dec = nullptr;
    ~CodecPair() {
        if (dec) { dec->Uninitialize(); WelsDestroyDecoder(dec); }
        if (enc) { enc->Uninitialize(); WelsDestroySVCEncoder(enc); }
    }
};

int roundtrip() {
    CodecPair codecs;
    if (WelsCreateSVCEncoder(&codecs.enc) || WelsCreateDecoder(&codecs.dec)) return 1;
    SEncParamExt config{};
    if (codecs.enc->GetDefaultParams(&config)) return 2;
    config.iUsageType = CAMERA_VIDEO_REAL_TIME;
    config.iPicWidth = width;
    config.iPicHeight = height;
    config.iRCMode = RC_OFF_MODE;
    config.iTargetBitrate = 300000;
    config.fMaxFrameRate = 30.0f;
    config.iMultipleThreadIdc = 1;
    config.iSpatialLayerNum = 1;
    config.iTemporalLayerNum = 1;
    config.bEnableFrameSkip = false;
    config.bEnableSceneChangeDetect = false;
    auto& layer = config.sSpatialLayers[0];
    layer.iVideoWidth = width;
    layer.iVideoHeight = height;
    layer.fFrameRate = config.fMaxFrameRate;
    layer.iSpatialBitrate = config.iTargetBitrate;
    layer.uiProfileIdc = PRO_BASELINE;
    layer.iDLayerQp = 20;
    SDecodingParam params{};
    params.sVideoProperty.eVideoBsType = VIDEO_BITSTREAM_AVC;
    if (codecs.enc->InitializeExt(&config) || codecs.dec->Initialize(&params)) return 3;

    unsigned char image[pixels * 3 / 2];
    memset(image, 128, sizeof(image));
    SSourcePicture src{};
    src.iColorFormat = videoFormatI420;
    src.iPicWidth = src.iStride[0] = width;
    src.iPicHeight = height;
    src.iStride[1] = src.iStride[2] = width / 2;
    src.pData[0] = image;
    src.pData[1] = image + pixels;
    src.pData[2] = image + pixels * 5 / 4;

    bool baseline = false, pps = false, idr = false, inter = false;
    for (int i = 0; i < 3; ++i) {
        src.uiTimeStamp = 33 * i;
        for (int y = 0; y < height; ++y)
            for (int x = 0; x < width; ++x)
                image[y * width + x] = (x >= i * 24 && x < i * 24 + 48) ? 210 : 40;
        SFrameBSInfo info{};
        if (codecs.enc->EncodeFrame(&src, &info) || info.iFrameSizeInBytes <= 0) return 4;
        unsigned char packet[pixels * 4];
        int bytes = 0;
        for (int l = 0; l < info.iLayerNum; ++l) {
            const auto& part = info.sLayerInfo[l];
            const unsigned char* data = part.pBsBuf;
            for (int j = 0; j < part.iNalCount; ++j) {
                int n = part.pNalLengthInByte[j];
                if (n < 5 || n > int(sizeof(packet)) - bytes) return 5;
                int offset = data[2] == 1 ? 3 : 4;
                if (data[0] || data[1] || data[offset - 1] != 1) return 6;
                int kind = data[offset] & 31;
                if (kind == 7 && n >= offset + 3)
                    baseline = data[offset + 1] == 66 && (data[offset + 2] & 0x40);
                if (kind == 8) pps = true;
                if (kind == 5) idr = true;
                if (kind == 1) inter = true;
                memcpy(packet + bytes, data, n);
                bytes += n;
                data += n;
            }
        }
        if (!i && !(baseline && pps && idr)) return 7;
        unsigned char* planes[3]{};
        SBufferInfo frame{};
        if (codecs.dec->DecodeFrameNoDelay(packet, bytes, planes, &frame) != dsErrorFree ||
            frame.iBufferStatus != 1 || !planes[0]) return 8;
        const auto& out = frame.UsrData.sSystemBuffer;
        if (out.iWidth != width || out.iHeight != height || out.iStride[0] < width) return 9;
        int error = 0;
        for (int y = 0; y < height; ++y)
            for (int x = 0; x < width; ++x) {
                const int d = image[y * width + x] - planes[0][y * out.iStride[0] + x];
                error += d < 0 ? -d : d;
            }
        if (error > pixels * 8) return 10;
    }
    return inter ? 0 : 11;
}

int content_changes() {
    using namespace odesk::screen;
    constexpr unsigned stride=4*width+32;
    uint8_t rows[height*stride]{};
    Codec sender;
    Image src{rows,width-1,height-1,stride,1};
    if (!sender.convert(src) || sender.duplicate()) return 20;
    rows[3]=255; rows[stride-1]=1; rows[(height-1)*stride]=127;
    if (!sender.convert(src) || !sender.duplicate()) return 21;
    auto* last=rows+(height-2)*stride+4*(width-2);
    last[0]=255; // bottom-right odd pixel, outside any subsampled probe grid
    if (!sender.convert(src) || sender.duplicate()) return 22;
    const unsigned y=sender.i420()[(height-2)*width+width-2];
    last[0]=0; last[2]=97; // same limited-range luma, different chroma
    if (!sender.convert(src) || sender.duplicate() ||
        sender.i420()[(height-2)*width+width-2]!=y) return 23;
    sender.reset();
    if (!sender.convert(src) || sender.duplicate()) return 24;
    puts("10A exact I420 comparison, alpha, padding, odd edge, chroma and reset passed");
    return 0;
}

int rate_changes() {
    using namespace odesk::screen;
    Codec sender, viewer;
    static uint8_t bytes[max_bytes];
    uint8_t bgra[pixels*4]{};
    Image src{bgra,width,height,width*4,1};
    Unit unit{bytes};
    Picture picture{};
    if (sender.convert(src,0) || sender.convert(src,61) || !sender.empty()) return 12;
    // Same layout and negotiated ceiling across recovery. A target change
    // must not reissue the first IDR or leave the decoder needing a restart.
    struct Target { unsigned fps, bps; };
    constexpr Target sequence[] = {{12,243250},{24,880000},{30,1760000},{60,1800000},
                                   {60,1800000},{17,614500},{1,64000},{30,880000},{60,1800000}};
    bool first = true;
    for (const auto& goal : sequence) {
        if (!sender.convert(src,60)) return 13;
        for (unsigned retry = 0;; ++retry) {
            src.time_ms += 1000/goal.fps;
            if (!sender.encode(unit,src.time_ms,goal.bps,goal.fps)) return 14;
            if (unit.size) break;
            if (unit.key || first || retry >= 15) return 15;
        }
        if (unit.key != first || !viewer.decode(unit,first,picture) ||
            picture.width != width || picture.height != height) return 16;
        first = false;
        bgra[4*width] ^= 0xff;
    }
    if (!sender.convert(src,30) || sender.encode(unit,src.time_ms,880000,31) ||
        sender.encode(unit,src.time_ms,880000,0) || sender.encode(unit,src.time_ms,0,30) ||
        unit.size || unit.key) return 17;
    if (!sender.encode(unit,src.time_ms+34,880000,30) || !unit.key ||
        !viewer.decode(unit,true,picture)) return 18;
    sender.reset();
    viewer.reset();
    return sender.empty() && viewer.empty() ? 0 : 19;
}
} // namespace

int main() {
    int result = roundtrip();
    if (!result) result = rate_changes();
    if (!result) result = content_changes();
    if (result) fprintf(stderr, "H264 failed check %d\n", result);
    else puts("H264 constrained baseline: SPS PPS IDR inter, 3 decoded frames, 1-60 fps rate changes");
    return result;
}
