#pragma once
// Included by the isolated, optional Windows worker only.
namespace odesk::video {
struct EncoderTexture {
    Resource<ID3D11VideoDevice> video;
    Resource<ID3D11VideoContext> context;
    Resource<ID3D11VideoProcessorEnumerator> modes;
    Resource<ID3D11VideoProcessor> processor;
    Resource<ID3D11Texture2D> input;
    Resource<IDXGIKeyedMutex> fence;
    Resource<ID3D11VideoProcessorInputView> view;
    AVBufferRef *device=nullptr, *pool=nullptr, *intel=nullptr;
    ~EncoderTexture() {
        av_buffer_unref(&intel);
        av_buffer_unref(&pool);
        av_buffer_unref(&device);
    }
    bool open(const Job& j,AVCodecContext* codec) {
        Resource<IDXGIFactory1> factory;
        if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory1),reinterpret_cast<void**>(&factory.ptr)))) return false;
        Resource<ID3D11Device> d;
        for (unsigned n=0;;++n) {
            Resource<IDXGIAdapter1> adapter;
            if (FAILED(factory->EnumAdapters1(n,&adapter.ptr))) return false;
            DXGI_ADAPTER_DESC1 info{};
            if (FAILED(adapter->GetDesc1(&info)) || info.AdapterLuid.LowPart!=j.texture.low ||
                info.AdapterLuid.HighPart!=j.texture.high || info.VendorId!=j.texture.vendor) continue;
            if (FAILED(D3D11CreateDevice(adapter.ptr,D3D_DRIVER_TYPE_UNKNOWN,nullptr,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT|D3D11_CREATE_DEVICE_VIDEO_SUPPORT,nullptr,0,
                D3D11_SDK_VERSION,&d.ptr,nullptr,nullptr))) return false;
            break;
        }
        Resource<ID3D11Device1> shared;
        Resource<ID3D11DeviceContext> immediate;
        d->GetImmediateContext(&immediate.ptr);
        if (!shared.query(d.ptr) || !video.query(d.ptr) || !context.query(immediate.ptr) ||
            FAILED(shared->OpenSharedResource1(reinterpret_cast<HANDLE>(j.texture.handle),
                __uuidof(ID3D11Texture2D),reinterpret_cast<void**>(&input.ptr))) || !fence.query(input.ptr)) return false;
        D3D11_TEXTURE2D_DESC src{};
        input->GetDesc(&src);
        if (src.Width!=j.width || src.Height!=j.height || src.Format!=DXGI_FORMAT_B8G8R8A8_UNORM) return false;
        D3D11_VIDEO_PROCESSOR_CONTENT_DESC desc{};
        desc.InputFrameFormat=D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
        desc.InputWidth=desc.OutputWidth=j.width;
        desc.InputHeight=desc.OutputHeight=j.height;
        desc.InputFrameRate=desc.OutputFrameRate={j.fps,1};
        desc.Usage=D3D11_VIDEO_USAGE_PLAYBACK_NORMAL;
        D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC in{};
        in.ViewDimension=D3D11_VPIV_DIMENSION_TEXTURE2D;
        UINT flags=0;
        if (FAILED(video->CreateVideoProcessorEnumerator(&desc,&modes.ptr)) ||
            FAILED(modes->CheckVideoProcessorFormat(src.Format,&flags)) || !(flags&D3D11_VIDEO_PROCESSOR_FORMAT_SUPPORT_INPUT) ||
            FAILED(modes->CheckVideoProcessorFormat(DXGI_FORMAT_NV12,&flags)) || !(flags&D3D11_VIDEO_PROCESSOR_FORMAT_SUPPORT_OUTPUT) ||
            FAILED(video->CreateVideoProcessor(modes.ptr,0,&processor.ptr)) ||
            FAILED(video->CreateVideoProcessorInputView(input.ptr,modes.ptr,&in,&view.ptr))) return false;
        D3D11_VIDEO_PROCESSOR_COLOR_SPACE rgb{},limited{};
        rgb.Nominal_Range=2; // full RGB -> studio BT.601, same as Codec::convert
        limited.Nominal_Range=1;
        context->VideoProcessorSetStreamColorSpace(processor.ptr,0,&rgb);
        context->VideoProcessorSetOutputColorSpace(processor.ptr,&limited);
        context->VideoProcessorSetStreamAutoProcessingMode(processor.ptr,0,FALSE);
        context->VideoProcessorSetStreamFrameFormat(processor.ptr,0,D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE);
        device=av_hwdevice_ctx_alloc(AV_HWDEVICE_TYPE_D3D11VA);
        if (!device) return false;
        auto* hw=static_cast<AVD3D11VADeviceContext*>(reinterpret_cast<AVHWDeviceContext*>(device->data)->hwctx);
        hw->device=d.ptr;
        d->AddRef();
        if (av_hwdevice_ctx_init(device)<0 || !(pool=av_hwframe_ctx_alloc(device))) return false;
        auto* frames=reinterpret_cast<AVHWFramesContext*>(pool->data);
        frames->width=j.width; frames->height=j.height;
        frames->format=AV_PIX_FMT_D3D11; frames->sw_format=AV_PIX_FMT_NV12;
        static_cast<AVD3D11VAFramesContext*>(frames->hwctx)->BindFlags=D3D11_BIND_RENDER_TARGET;
        if (j.backend==qsv) frames->initial_pool_size=6;
        if (av_hwframe_ctx_init(pool)<0) return false;
        if (j.backend==qsv) {
            if (av_hwdevice_ctx_create_derived(&intel,AV_HWDEVICE_TYPE_QSV,device,0)<0 ||
                av_hwframe_ctx_create_derived(&codec->hw_frames_ctx,AV_PIX_FMT_QSV,intel,pool,0)<0) return false;
            codec->pix_fmt=AV_PIX_FMT_QSV;
        } else {
            codec->pix_fmt=AV_PIX_FMT_D3D11;
            codec->hw_frames_ctx=av_buffer_ref(pool);
        }
        return codec->hw_frames_ctx!=nullptr;
    }
    AVFrame* convert(AVCodecContext* codec,AVFrame* frame,AVFrame* mapped) {
        av_frame_unref(mapped);
        av_frame_unref(frame);
        if (av_hwframe_get_buffer(pool,frame,0)<0) return nullptr;
        auto* dst=reinterpret_cast<ID3D11Texture2D*>(frame->data[0]);
        D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC out{};
        out.ViewDimension=D3D11_VPOV_DIMENSION_TEXTURE2D;
        if (intel) {
            out.ViewDimension=D3D11_VPOV_DIMENSION_TEXTURE2DARRAY;
            out.Texture2DArray.ArraySize=1;
            out.Texture2DArray.FirstArraySlice=UINT(uintptr_t(frame->data[1]));
        }
        Resource<ID3D11VideoProcessorOutputView> viewOut;
        if (FAILED(video->CreateVideoProcessorOutputView(dst,modes.ptr,&out,&viewOut.ptr)) ||
            !lock_surface(fence.ptr)) return nullptr;
        D3D11_VIDEO_PROCESSOR_STREAM stream{};
        stream.Enable=TRUE;
        stream.pInputSurface=view.ptr;
        const auto hr=context->VideoProcessorBlt(processor.ptr,viewOut.ptr,0,1,&stream);
        if (fence->ReleaseSync(0)!=S_OK || FAILED(hr)) return nullptr;
        auto* hw=static_cast<AVD3D11VADeviceContext*>(reinterpret_cast<AVHWDeviceContext*>(device->data)->hwctx);
        hw->device_context->Flush();
        if (hw->device->GetDeviceRemovedReason()!=S_OK) return nullptr;
        if (!intel) return frame;
        mapped->format=AV_PIX_FMT_QSV;
        mapped->hw_frames_ctx=av_buffer_ref(codec->hw_frames_ctx);
        if (!mapped->hw_frames_ctx || av_hwframe_map(mapped,frame,AV_HWFRAME_MAP_READ|AV_HWFRAME_MAP_DIRECT)<0)
            return nullptr;
        return mapped;
    }
};
} // namespace odesk::video
