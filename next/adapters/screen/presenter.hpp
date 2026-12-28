#pragma once
#include "adapters/screen/d3d.hpp"
#include "adapters/screen/platform.hpp"
#include <dwmapi.h>
#include <stdlib.h>
#include <string.h>

namespace odesk::screen {
// The child HWND belongs exclusively to DXGI. Status and GDI fallback use the
// parent, never a GDI draw into a flip-model backbuffer.
struct Presenter {
    video::Resource<ID3D11Device> device;
    video::Resource<ID3D11DeviceContext> context;
    video::Resource<ID3D11VideoDevice> video_device;
    video::Resource<ID3D11VideoContext> video_context;
    video::Resource<ID3D11VideoProcessorEnumerator> modes;
    video::Resource<ID3D11VideoProcessor> processor;
    video::Resource<ID3D11Texture2D> source;
    video::Resource<ID3D11VideoProcessorInputView> input;
    video::Resource<IDXGISwapChain1> chain;
    HWND child=nullptr;
    unsigned width=0,height=0,visible_w=0,visible_h=0;
    uint8_t* nv12=nullptr;
    Viewport viewport{};
    ~Presenter() {
        if (context.ptr) context->ClearState();
        chain.reset();
        if (context.ptr) context->Flush();
        if (child) DestroyWindow(child);
        free(nv12);
    }
    bool open(HWND parent,const Picture& p,unsigned w,unsigned h,unsigned hz) {
        width=p.width; height=p.height; visible_w=w; visible_h=h;
        nv12=static_cast<uint8_t*>(malloc(width*height*3/2));
        video::Resource<IDXGIFactory2> factory;
        if (!nv12 || FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory2),reinterpret_cast<void**>(&factory.ptr)))) return false;
        const auto target=MonitorFromWindow(parent,MONITOR_DEFAULTTONEAREST);
        for (UINT n=0;!device.ptr;++n) {
            video::Resource<IDXGIAdapter1> adapter;
            if (FAILED(factory->EnumAdapters1(n,&adapter.ptr))) return false;
            for (UINT m=0;;++m) {
                video::Resource<IDXGIOutput> port;
                DXGI_OUTPUT_DESC info{};
                if (FAILED(adapter->EnumOutputs(m,&port.ptr))) break;
                if (FAILED(port->GetDesc(&info)) || info.Monitor!=target) continue;
                if (FAILED(video::capture_device(adapter.ptr,&device.ptr,true))) return false;
                break;
            }
        }
        device->GetImmediateContext(&context.ptr);
        video::Resource<IDXGIDevice1> dx;
        if (!video_device.query(device.ptr) || !video_context.query(context.ptr) ||
            !dx.query(device.ptr) || FAILED(dx->SetMaximumFrameLatency(1))) return false;
        child=CreateWindowExW(0,L"STATIC",L"",WS_CHILD|WS_DISABLED|SS_OWNERDRAW,
                              0,0,1,1,parent,nullptr,GetModuleHandleW(nullptr),nullptr);
        if (!child) return false;
        DXGI_SWAP_CHAIN_DESC1 swap{};
        swap.Width=w; swap.Height=h;
        swap.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
        swap.SampleDesc.Count=1;
        swap.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
        swap.BufferCount=2;
        swap.SwapEffect=DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
        swap.Scaling=DXGI_SCALING_STRETCH;
        if (FAILED(factory->CreateSwapChainForHwnd(device.ptr,child,&swap,nullptr,nullptr,&chain.ptr)))
            return false;
        factory->MakeWindowAssociation(parent,DXGI_MWA_NO_ALT_ENTER);
        D3D11_VIDEO_PROCESSOR_CONTENT_DESC desc{};
        desc.InputFrameFormat=D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
        desc.InputWidth=width; desc.InputHeight=height;
        desc.OutputWidth=w; desc.OutputHeight=h;
        desc.InputFrameRate=desc.OutputFrameRate={hz,1};
        desc.Usage=D3D11_VIDEO_USAGE_PLAYBACK_NORMAL;
        D3D11_TEXTURE2D_DESC d{};
        d.Width=width; d.Height=height;
        d.MipLevels=d.ArraySize=d.SampleDesc.Count=1;
        d.Format=DXGI_FORMAT_NV12;
        d.BindFlags=D3D11_BIND_DECODER;
        D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC in{};
        in.ViewDimension=D3D11_VPIV_DIMENSION_TEXTURE2D;
        if (FAILED(video_device->CreateVideoProcessorEnumerator(&desc,&modes.ptr)) ||
            FAILED(video_device->CreateVideoProcessor(modes.ptr,0,&processor.ptr)) ||
            FAILED(device->CreateTexture2D(&d,nullptr,&source.ptr)) ||
            FAILED(video_device->CreateVideoProcessorInputView(source.ptr,modes.ptr,&in,&input.ptr))) return false;
        RECT crop{0,0,LONG(w),LONG(h)};
        video_context->VideoProcessorSetStreamSourceRect(processor.ptr,0,TRUE,&crop);
        video_context->VideoProcessorSetStreamAutoProcessingMode(processor.ptr,0,FALSE);
        D3D11_VIDEO_PROCESSOR_COLOR_SPACE limited{},rgb{};
        limited.Nominal_Range=1;
        rgb.Nominal_Range=2;
        video_context->VideoProcessorSetStreamColorSpace(processor.ptr,0,&limited);
        video_context->VideoProcessorSetOutputColorSpace(processor.ptr,&rgb);
        return true;
    }
    bool fit(HWND parent) {
        RECT r{};
        if (!child || !GetClientRect(parent,&r)) return false;
        const auto rect=Viewport::fit(r.right,r.bottom,visible_w,visible_h);
        if (!rect.width || !rect.height) return false;
        if (viewport.width==rect.width && viewport.height==rect.height &&
            viewport.left==rect.left && viewport.top==rect.top && IsWindowVisible(child)) return true;
        viewport=rect;
        return SetWindowPos(child,nullptr,rect.left,rect.top,rect.width,rect.height,
                            SWP_NOZORDER|SWP_NOACTIVATE|SWP_SHOWWINDOW)!=FALSE;
    }
    bool draw(HWND parent,const Picture& p) {
        for (unsigned y=0;y<height;++y) memcpy(nv12+y*width,p.y+y*p.stride,width);
        for (unsigned y=0;y<height/2;++y) {
            auto* row=nv12+(height+y)*width;
            for (unsigned x=0;x<width/2;++x) {
                row[x*2]=p.u[y*p.chroma+x];
                row[x*2+1]=p.v[y*p.chroma+x];
            }
        }
        context->UpdateSubresource(source.ptr,0,nullptr,nv12,width,0);
        video::Resource<ID3D11Texture2D> buffer;
        video::Resource<ID3D11VideoProcessorOutputView> output;
        D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC out{};
        out.ViewDimension=D3D11_VPOV_DIMENSION_TEXTURE2D;
        if (FAILED(chain->GetBuffer(0,__uuidof(ID3D11Texture2D),reinterpret_cast<void**>(&buffer.ptr))) ||
            FAILED(video_device->CreateVideoProcessorOutputView(buffer.ptr,modes.ptr,&out,&output.ptr))) return false;
        D3D11_VIDEO_PROCESSOR_STREAM stream{};
        stream.Enable=TRUE;
        stream.pInputSurface=input.ptr;
        if (FAILED(video_context->VideoProcessorBlt(processor.ptr,output.ptr,0,1,&stream)) ||
            !fit(parent) || chain->Present(1,0)!=S_OK) return false;
        // Only credit completed composition, never merely a successful upload.
        return SUCCEEDED(DwmFlush()) && device->GetDeviceRemovedReason()==S_OK &&
               IsWindowVisible(child) && !IsIconic(parent);
    }
};
} // namespace odesk::screen
