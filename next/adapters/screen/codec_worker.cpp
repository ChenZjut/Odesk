// Local IPC only. An adapter LUID and duplicated NT handle never leave this machine.
#include "adapters/screen/worker.hpp"
#include "adapters/screen/probe_samples.hpp"
#include "adapters/screen/media_clock.hpp"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/opt.h>
#include <libavutil/hwcontext.h>
}
#ifdef _WIN32
#include "adapters/screen/d3d.hpp"
extern "C" {
#include <libavutil/hwcontext_d3d11va.h>
}
#include "adapters/screen/encoder_texture.hpp"
#endif

namespace odesk::video {
namespace {
AVCodecID id(unsigned f) {
    return f==avc ? AV_CODEC_ID_H264 : f==hevc ? AV_CODEC_ID_HEVC : AV_CODEC_ID_AV1;
}
struct Engine {
#ifdef _WIN32
    EncoderTexture surface;
#endif
    AVCodecContext* c=nullptr;
    AVFrame* frame=av_frame_alloc();
    AVFrame* transfer=av_frame_alloc();
    AVPacket* pkt=av_packet_alloc();
    AVPixelFormat hw=AV_PIX_FMT_NONE;
    Job initial{};
    int64_t pts=0;
    const char* error="unavailable";
    ~Engine() {
        avcodec_free_context(&c);
        av_frame_free(&frame); av_frame_free(&transfer); av_packet_free(&pkt);
    }
    bool open(Job j) {
        initial=j;
        const AVCodec* codec=nullptr;
        const bool gpu=j.backend!=software;
        if (j.encode) {
            char label[48]{};
            if (gpu) {
                if (j.backend>vaapi) return false;
                snprintf(label,sizeof(label),"%s_%s",j.format==hevc ? "hevc" : name(j.format),backend(j.backend));
                codec=avcodec_find_encoder_by_name(label);
            } else if (j.format==av1) codec=avcodec_find_encoder_by_name("libaom-av1");
        } else if (j.format==av1) codec=avcodec_find_decoder_by_name(gpu ? "av1" : "libdav1d");
        else codec=avcodec_find_decoder(id(j.format));
        if (!codec || !frame || !transfer || !pkt || !(c=avcodec_alloc_context3(codec))) return false;
        c->width=int(j.width); c->height=int(j.height);
        c->max_pixels=4096*2160;
        c->thread_count=1;
        c->flags |= AV_CODEC_FLAG_LOW_DELAY;
        c->opaque=this;
        if (!j.encode && gpu) {
            const auto device=av_hwdevice_find_type_by_name(backend(j.backend));
            if (device==AV_HWDEVICE_TYPE_NONE) return false;
            for (int i=0;auto* conf=avcodec_get_hw_config(codec,i);++i)
                if (conf->device_type==device && (conf->methods&AV_CODEC_HW_CONFIG_METHOD_HW_DEVICE_CTX)) {
                    hw=conf->pix_fmt; break;
                }
            if (hw==AV_PIX_FMT_NONE) return false;
            error="device";
            if (av_hwdevice_ctx_create(&c->hw_device_ctx,device,nullptr,nullptr,0)<0) return false;
            c->get_format=[](AVCodecContext* ctx,const AVPixelFormat* formats) {
                auto wanted=static_cast<Engine*>(ctx->opaque)->hw;
                for (;*formats!=AV_PIX_FMT_NONE;++formats) if (*formats==wanted) return wanted;
                return AV_PIX_FMT_NONE; // never count an implicit software decoder as hardware
            };
        }
        if (j.encode) {
            c->time_base={1,int(j.fps)}; c->framerate={int(j.fps),1};
            c->pix_fmt=gpu ? AV_PIX_FMT_NV12 : AV_PIX_FMT_YUV420P;
            c->bit_rate=c->rc_max_rate=j.bps; c->rc_buffer_size=int(j.bps/2);
            c->gop_size=int(j.fps*4); c->max_b_frames=0;
            auto opt=[&](const char* k,const char* v){ av_opt_set(c->priv_data,k,v,0); };
            if (j.format==avc) {
                c->profile=AV_PROFILE_H264_BASELINE;
                opt("profile","baseline");
            }
            if (j.backend==nvenc) {
                // Keep the rate-control reservoir near the 125 ms send window.
                // At very low FPS allow at least two frame periods.
                const auto divisor=j.fps<4 ? 2u : j.fps<16 ? j.fps/2 : 8u;
                c->rc_buffer_size=int(j.bps/divisor);
                opt("preset","p2"); opt("tune","ull"); opt("zerolatency","1");
                opt("delay","0"); opt("rc-lookahead","0"); opt("rc","cbr");
            } else if (j.backend==amf) {
                opt("usage","ultralowlatency"); opt("query_timeout","50");
            } else if (j.backend==qsv) {
                opt("async_depth","1"); opt("look_ahead","0"); opt("preset","veryfast");
            } else if (j.backend==vt) {
                if (av_opt_set(c->priv_data,"allow_sw","0",0)<0) return false;
                opt("realtime","1"); opt("prio_speed","1");
            } else if (j.backend==vaapi) {
                error="device";
                AVBufferRef* dev=nullptr;
                if (av_hwdevice_ctx_create(&dev,AV_HWDEVICE_TYPE_VAAPI,nullptr,nullptr,0)<0) return false;
                c->hw_frames_ctx=av_hwframe_ctx_alloc(dev);
                av_buffer_unref(&dev);
                if (!c->hw_frames_ctx) return false;
                auto* pool=reinterpret_cast<AVHWFramesContext*>(c->hw_frames_ctx->data);
                pool->format=c->pix_fmt=AV_PIX_FMT_VAAPI; pool->sw_format=AV_PIX_FMT_NV12;
                pool->width=c->width; pool->height=c->height; pool->initial_pool_size=4;
                if (av_hwframe_ctx_init(c->hw_frames_ctx)<0) return false;
                opt("async_depth","1");
            } else if (!gpu) {
                opt("usage","realtime"); opt("cpu-used","8"); opt("lag-in-frames","0");
            }
            if (j.texture.handle) {
#ifdef _WIN32
                if (!surface.open(j,c)) return false;
#else
                return false;
#endif
            } else {
                frame->format=gpu ? AV_PIX_FMT_NV12 : AV_PIX_FMT_YUV420P;
                frame->width=c->width; frame->height=c->height;
                if (av_frame_get_buffer(frame,32)<0) return false;
            }
        }
        error="init";
        return avcodec_open2(c,codec,nullptr)>=0;
    }
    bool encode(Job& j,uint8_t* data) {
#ifdef _WIN32
        if (j.texture.handle) {
            auto* input=surface.convert(c,frame,transfer);
            return input && submit(input,j,data);
        }
#endif
        const unsigned w=j.width,h=j.height,n=w*h;
        if (av_frame_make_writable(frame)<0) return false;
        for (unsigned y=0;y<h;++y) memcpy(frame->data[0]+y*frame->linesize[0],data+y*w,w);
        for (unsigned y=0;y<h/2;++y) {
            auto* u=data+n+y*w/2;
            auto* v=u+n/4;
            auto* uv=frame->data[1]+y*frame->linesize[1];
            if (frame->format==AV_PIX_FMT_NV12) {
                for (unsigned x=0;x<w/2;++x) { uv[2*x]=u[x]; uv[2*x+1]=v[x]; }
            } else {
                memcpy(uv,u,w/2);
                memcpy(frame->data[2]+y*frame->linesize[2],v,w/2);
            }
        }
        AVFrame* input=frame;
        if (j.backend==vaapi) {
            av_frame_unref(transfer);
            if (av_hwframe_get_buffer(c->hw_frames_ctx,transfer,0)<0 ||
                av_hwframe_transfer_data(transfer,frame,0)<0) return false;
            input=transfer;
        }
        return submit(input,j,data);
    }
    bool submit(AVFrame* input,Job& j,uint8_t* data) {
        input->pts=pts++;
        av_packet_unref(pkt);
        if (avcodec_send_frame(c,input)<0 || avcodec_receive_packet(c,pkt)<0 ||
            pkt->size<=0 || unsigned(pkt->size)>max_au || pkt->pts!=input->pts) return false;
        j.key=!!(pkt->flags&AV_PKT_FLAG_KEY);
        j.size=unsigned(pkt->size);
        memcpy(data,pkt->data,j.size);
        return pts>1 || j.key;
    }
    bool decode(Job& j,uint8_t* data) {
        av_packet_unref(pkt);
        if (av_new_packet(pkt,int(j.size))<0) return false;
        memcpy(pkt->data,data,j.size);
        av_frame_unref(frame);
        if (avcodec_send_packet(c,pkt)<0 || avcodec_receive_frame(c,frame)<0 ||
            frame->width!=int(j.width) || frame->height!=int(j.height) ||
            frame->decode_error_flags || (frame->flags&AV_FRAME_FLAG_CORRUPT)) return false;
        AVFrame* pic=frame;
        if (hw!=AV_PIX_FMT_NONE) {
            av_frame_unref(transfer);
            if (frame->format!=hw || !frame->hw_frames_ctx ||
                av_hwframe_transfer_data(transfer,frame,0)<0) return false;
            pic=transfer;
        }
        if (pic->format!=AV_PIX_FMT_NV12 && pic->format!=AV_PIX_FMT_YUV420P) return false;
        const unsigned w=j.width,h=j.height;
        for (unsigned y=0;y<h;++y) memcpy(data+y*w,pic->data[0]+int(y)*pic->linesize[0],w);
        for (unsigned y=0;y<h/2;++y) {
            auto* uv=pic->data[1]+int(y)*pic->linesize[1];
            auto* u=data+w*h+y*w/2;
            auto* v=u+w*h/4;
            if (pic->format==AV_PIX_FMT_NV12) {
                for (unsigned x=0;x<w/2;++x) { u[x]=uv[2*x]; v[x]=uv[2*x+1]; }
            } else {
                memcpy(u,uv,w/2);
                memcpy(v,pic->data[2]+int(y)*pic->linesize[2],w/2);
            }
        }
        j.size=j.raw();
        return true;
    }
    bool run(Job& j,uint8_t* data) {
        if (!j.valid()) return false;
        if (!c && !open(j)) return false;
        if (initial.width!=j.width || initial.height!=j.height || initial.encode!=j.encode ||
            initial.backend!=j.backend || initial.format!=j.format ||
            initial.texture.handle!=j.texture.handle) return false;
        error="no_output";
        return j.encode ? encode(j,data) : decode(j,data);
    }
};
bool trial(Job j,uint8_t* data) {
    Engine engine,reference;
    const auto start=screen::media_now();
    uint64_t warm=0;
    for (unsigned i=0;i<8;++i) {
        if (i==1) warm=screen::media_now();
        Job frame=j;
        const bool swap=j.encode && i%2;
        if (j.encode) {
            frame.size=j.raw();
            for (unsigned y=0;y<j.height;++y) {
                memset(data+y*j.width,swap ? 235 : 16,j.width/2);
                memset(data+y*j.width+j.width/2,swap ? 16 : 235,j.width/2);
            }
            memset(data+j.width*j.height,128,j.width*j.height/2);
        } else {
            const auto* src=j.format==avc ? h264_sample : j.format==hevc ? hevc_sample : av1_sample;
            frame.size=j.format==avc ? sizeof(h264_sample) : j.format==hevc ? sizeof(hevc_sample) : sizeof(av1_sample);
            memcpy(data,src,frame.size);
        }
        if (!engine.run(frame,data)) { puts(engine.error); return false; }
        if (j.encode) {
            frame.encode=0; frame.backend=software;
            if (!reference.run(frame,data)) { puts("invalid_stream"); return false; }
        }
        for (unsigned y=1;y<=3;++y) for (unsigned x=1;x<=3;x+=2) {
            const unsigned value=data[(j.height*y/4)*j.width+j.width*x/4];
            if ((swap==(x==1)) ? value<180 : value>70) { puts("bad_pixels"); return false; }
        }
    }
    const auto end=screen::media_now();
    printf("ok %u %u\n",unsigned(warm-start),unsigned(end-warm));
    return true;
}
} // namespace

int worker(int argc,char** argv) {
    av_log_set_level(AV_LOG_QUIET);
    if (argc==8 && !strcmp(argv[1],"trial")) {
        Job j{unsigned(atoi(argv[2])),unsigned(atoi(argv[3])),unsigned(atoi(argv[4])),
              unsigned(atoi(argv[5])),unsigned(atoi(argv[6])),unsigned(atoi(argv[7])),1800000,1,1};
        j.size=j.encode ? j.raw() : 1;
        if (!j.valid() || (!j.encode && (j.width!=1920 || j.height!=1080))) return 1;
        auto* data=static_cast<uint8_t*>(malloc(max_raw));
        bool ok=data && trial(j,data);
        free(data);
        return ok ? 0 : 2;
    }
    if (argc<2 || strcmp(argv[1],"serve")) return 1;
    Engine engine;
#ifdef _WIN32
    if (argc!=6) return 1;
    auto handle=[](char* arg) { return reinterpret_cast<HANDLE>(uintptr_t(strtoull(arg,nullptr,10))); };
    auto* page=static_cast<uint8_t*>(MapViewOfFile(handle(argv[2]),FILE_MAP_ALL_ACCESS,0,0,sizeof(Job)+max_raw));
    if (!page) return 1;
    HANDLE wait[]{handle(argv[5]),handle(argv[3])};
    while (WaitForMultipleObjects(2,wait,FALSE,INFINITE)==WAIT_OBJECT_0+1) {
        Job j{};
        memcpy(&j,page,sizeof(j));
        if (!j.size && !j.texture.handle) break;
        if (!engine.run(j,page+sizeof(j))) return 2;
        memcpy(page,&j,sizeof(j));
        if (!SetEvent(handle(argv[4]))) return 2;
    }
    UnmapViewOfFile(page);
#else
    Job j{};
    auto* data=static_cast<uint8_t*>(malloc(max_raw));
    if (!data) return 1;
    while (fread(&j,sizeof(j),1,stdin)==1) {
        if (!j.valid() || j.texture.handle || fread(data,1,j.size,stdin)!=j.size || !engine.run(j,data)) return 2;
        if (fwrite(&j,sizeof(j),1,stdout)!=1 || fwrite(data,1,j.size,stdout)!=j.size || fflush(stdout)) return 2;
    }
    free(data);
#endif
    return 0;
}
} // namespace odesk::video
int main(int argc,char** argv) { return odesk::video::worker(argc,argv); }
