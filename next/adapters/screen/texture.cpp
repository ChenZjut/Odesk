#include "adapters/screen/texture.hpp"
#include "adapters/screen/platform.hpp"
#include "adapters/screen/d3d.hpp"
#include <new>

namespace odesk::screen {
using video::Resource;
struct Texture::State {
    Resource<ID3D11Device> device;
    Resource<ID3D11DeviceContext> context;
    Resource<ID3D11Texture2D> shared,staging;
    Resource<IDXGIKeyedMutex> fence;
    D3D11_TEXTURE2D_DESC desc{};
    video::TextureRef ref{};
    bool mapped=false;

    ~State() {
        if (mapped) context->Unmap(staging.ptr,0);
        if (ref.handle) CloseHandle(reinterpret_cast<HANDLE>(ref.handle));
        fence.reset();
        shared.reset();
        staging.reset();
        if (context.ptr) { context->ClearState(); context->Flush(); }
    }
    bool open(ID3D11Texture2D* source) {
        source->GetDevice(&device.ptr);
        device->GetImmediateContext(&context.ptr);
        Resource<IDXGIDevice> dx;
        Resource<IDXGIAdapter> adapter;
        DXGI_ADAPTER_DESC gpu{};
        if (!dx.query(device.ptr) || FAILED(dx->GetAdapter(&adapter.ptr)) ||
            FAILED(adapter->GetDesc(&gpu))) return false;
        source->GetDesc(&desc);
        desc.BindFlags=D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        desc.MiscFlags=D3D11_RESOURCE_MISC_SHARED_NTHANDLE | D3D11_RESOURCE_MISC_SHARED_KEYEDMUTEX;
        desc.Usage=D3D11_USAGE_DEFAULT;
        desc.CPUAccessFlags=0;
        Resource<IDXGIResource1> resource;
        HANDLE handle=nullptr;
        if (FAILED(device->CreateTexture2D(&desc,nullptr,&shared.ptr)) || !fence.query(shared.ptr) ||
            !resource.query(shared.ptr) || FAILED(resource->CreateSharedHandle(nullptr,
                DXGI_SHARED_RESOURCE_READ|DXGI_SHARED_RESOURCE_WRITE,nullptr,&handle))) return false;
        ref={uintptr_t(handle),gpu.AdapterLuid.LowPart,gpu.AdapterLuid.HighPart,gpu.VendorId};
        return true;
    }
};
void Texture::reset() { delete state; state=nullptr; }
video::TextureRef Texture::ref() const { return state ? state->ref : video::TextureRef{}; }
bool Texture::copy(void* source) {
    auto* t=static_cast<ID3D11Texture2D*>(source);
    if (!t) return false;
    D3D11_TEXTURE2D_DESC d{};
    t->GetDesc(&d);
    if (d.Format!=DXGI_FORMAT_B8G8R8A8_UNORM || d.SampleDesc.Count!=1 ||
        d.ArraySize!=1 || d.MipLevels!=1 || ((d.Width|d.Height)&1)) return false;
    if (!state) {
        state=new(std::nothrow) State;
        if (!state || !state->open(t)) { reset(); return false; }
    }
    Resource<ID3D11Device> current;
    t->GetDevice(&current.ptr);
    if (state->mapped || current.ptr!=state->device.ptr || d.Width!=state->desc.Width ||
        d.Height!=state->desc.Height || !video::lock_surface(state->fence.ptr)) return false;
    state->context->CopyResource(state->shared.ptr,t);
    return state->fence->ReleaseSync(0)==S_OK && state->device->GetDeviceRemovedReason()==S_OK;
}
// Emergency readback after a failed GPU job. Never use pixels from a previous layout.
bool Texture::map(Image& image) {
    if (!state || state->mapped) return false;
    auto d=state->desc;
    d.BindFlags=d.MiscFlags=0;
    d.Usage=D3D11_USAGE_STAGING;
    d.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
    if (state->staging.ptr || FAILED(state->device->CreateTexture2D(&d,nullptr,&state->staging.ptr)) ||
        !video::lock_surface(state->fence.ptr)) return false;
    state->context->CopyResource(state->staging.ptr,state->shared.ptr);
    if (state->fence->ReleaseSync(0)!=S_OK) return false;
    state->context->Flush();
    D3D11_MAPPED_SUBRESOURCE result{};
    auto deadline=GetTickCount64()+32;
    do {
        auto hr=state->context->Map(state->staging.ptr,0,D3D11_MAP_READ,D3D11_MAP_FLAG_DO_NOT_WAIT,&result);
        if (hr==S_OK) {
            state->mapped=true;
            image={static_cast<const uint8_t*>(result.pData),d.Width,d.Height,result.RowPitch,0};
            return state->device->GetDeviceRemovedReason()==S_OK;
        }
        if (hr!=DXGI_ERROR_WAS_STILL_DRAWING) break;
        Sleep(1);
    } while (GetTickCount64()<deadline);
    return false;
}
#ifdef ODESK_SCREEN_TEST
bool Texture::synthetic(const Image& image,bool timeout) {
    Resource<ID3D11Device> dev;
    if (state) { dev.ptr=state->device.ptr; dev->AddRef(); }
    else {
        Resource<IDXGIFactory1> factory;
        Resource<IDXGIAdapter1> adapter;
        if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory1),reinterpret_cast<void**>(&factory.ptr))) ||
            FAILED(factory->EnumAdapters1(0,&adapter.ptr)) ||
            FAILED(video::capture_device(adapter.ptr,&dev.ptr))) return false;
    }
    Resource<ID3D11Texture2D> src;
    D3D11_TEXTURE2D_DESC d{};
    d.Width=image.width; d.Height=image.height;
    d.SampleDesc.Count=d.ArraySize=d.MipLevels=1;
    d.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
    D3D11_SUBRESOURCE_DATA init{image.bgra,image.pitch,0};
    if (FAILED(dev->CreateTexture2D(&d,&init,&src.ptr))) return false;
    if (timeout && !state) {
        state=new(std::nothrow) State;
        if (!state || !state->open(src.ptr) || !video::lock_surface(state->fence.ptr) ||
            state->fence->ReleaseSync(1)!=S_OK) return false;
        // Producer expects key zero. Exercise a real bounded wait on an isolated fixture.
    }
    return copy(src.ptr);
}
#endif
} // namespace odesk::screen
