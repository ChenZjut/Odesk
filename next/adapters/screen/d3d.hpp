#pragma once
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11_1.h>
#include <dxgi1_2.h>

namespace odesk::video {
template<class T> struct Resource {
    T* ptr=nullptr;
    Resource()=default;
    Resource(const Resource&)=delete;
    Resource& operator=(const Resource&)=delete;
    void reset() { if (ptr) ptr->Release(); ptr=nullptr; }
    ~Resource() { reset(); }
    T* operator->() const { return ptr; }
    template<class U> bool query(U* from) {
        return from && !ptr && SUCCEEDED(from->QueryInterface(__uuidof(T),reinterpret_cast<void**>(&ptr)));
    }
};
// At most one healthy device on a capture thread. Never cache duplication,
// keyed handles, surfaces or a monitor choice across sessions. The caller
// obtains its own reference and rechecks consent before every acquisition.
struct DeviceCache {
    Resource<ID3D11Device> device;
    LUID luid{};
};
inline thread_local DeviceCache cache;
inline void forget_device(ID3D11Device* stale) {
    if (cache.device.ptr==stale) cache.device.reset();
}
inline HRESULT capture_device(IDXGIAdapter1* adapter,ID3D11Device** result,bool rendering=false) {
    static thread_local DeviceCache display;
    auto& pool=rendering ? display : cache;
    DXGI_ADAPTER_DESC1 desc{};
    if (!adapter || FAILED(adapter->GetDesc1(&desc))) return E_FAIL;
    auto& d=pool.device;
    if (d.ptr && (d->GetDeviceRemovedReason()!=S_OK || pool.luid.LowPart!=desc.AdapterLuid.LowPart ||
                  pool.luid.HighPart!=desc.AdapterLuid.HighPart)) d.reset();
    if (!d.ptr) {
        const auto hr=D3D11CreateDevice(adapter,D3D_DRIVER_TYPE_UNKNOWN,nullptr,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT|(rendering ? D3D11_CREATE_DEVICE_VIDEO_SUPPORT : 0),
            nullptr,0,D3D11_SDK_VERSION,&d.ptr,nullptr,nullptr);
        if (FAILED(hr)) return hr;
        pool.luid=desc.AdapterLuid;
    }
    d->AddRef();
    *result=d.ptr;
    return S_OK;
}
// One synchronous request per worker. IPC orders producer and consumer.
// The mutex fences GPU access, including local replacement of an unsent frame.
inline bool lock_surface(IDXGIKeyedMutex* mutex) {
    return mutex && mutex->AcquireSync(0,8)==S_OK; // neither WAIT_TIMEOUT nor WAIT_ABANDONED is success
}
} // namespace odesk::video
