#include "adapters/screen/dxgi.hpp"
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <new>

namespace odesk::screen {
namespace {
template<class T> struct Com {
    T* ptr = nullptr;
    Com() = default;
    Com(const Com&) = delete;
    Com& operator=(const Com&) = delete;
    T* operator->() const { return ptr; }
    void reset() { if (ptr) { ptr->Release(); ptr = nullptr; } }
    ~Com() { reset(); }
};
bool retryable(HRESULT hr) {
    return hr == DXGI_ERROR_ACCESS_LOST || hr == DXGI_ERROR_DEVICE_REMOVED ||
           hr == DXGI_ERROR_DEVICE_RESET || hr == DXGI_ERROR_SESSION_DISCONNECTED ||
           hr == DXGI_ERROR_NOT_CURRENTLY_AVAILABLE || hr == DXGI_ERROR_MODE_CHANGE_IN_PROGRESS;
}
}

struct Duplication::State {
    Com<ID3D11Device> device;
    Com<ID3D11DeviceContext> context;
    Com<IDXGIOutputDuplication> duplicate;
    Com<ID3D11Texture2D> staging;
    WCHAR approved[128]{}, monitor[128]{}, output[32]{};
    LUID adapter{};
    UINT width = 0, height = 0;
    bool held = false, mapped = false, invalid = false;
    ULONGLONG last_check = 0;

    void release() {
        if (mapped) { context->Unmap(staging.ptr,0); mapped = false; }
        if (held) {
            if (FAILED(duplicate->ReleaseFrame())) invalid = true;
            held = false;
        }
    }
    void reset() {
        release();
        staging.reset();
        duplicate.reset();
        if (context.ptr) { context->ClearState(); context->Flush(); }
        context.reset();
        device.reset();
        width = height = 0;
        invalid = false;
    }
    ~State() { reset(); }

    bool same_screen() const {
        DISPLAY_DEVICEW info{};
        info.cb = sizeof(info);
        return EnumDisplayDevicesW(output,0,&info,EDD_GET_DEVICE_INTERFACE_NAME) &&
               (info.StateFlags & DISPLAY_DEVICE_ACTIVE) && !lstrcmpiW(info.DeviceID,monitor);
    }

    HRESULT connect() {
        Com<IDXGIFactory1> factory;
        HRESULT hr = CreateDXGIFactory1(__uuidof(IDXGIFactory1),reinterpret_cast<void**>(&factory.ptr));
        if (FAILED(hr)) return hr;
        for (UINT i = 0;; ++i) {
            Com<IDXGIAdapter1> gpu;
            hr = factory->EnumAdapters1(i,&gpu.ptr);
            if (FAILED(hr)) return hr;
            DXGI_ADAPTER_DESC1 desc{};
            if (FAILED(gpu->GetDesc1(&desc)) || (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE)) continue;
            if (*monitor && (desc.AdapterLuid.LowPart != adapter.LowPart ||
                             desc.AdapterLuid.HighPart != adapter.HighPart)) continue;
            for (UINT j = 0;; ++j) {
                Com<IDXGIOutput> port;
                hr = gpu->EnumOutputs(j,&port.ptr);
                if (hr == DXGI_ERROR_NOT_FOUND) break;
                if (FAILED(hr)) return hr;
                DXGI_OUTPUT_DESC d{};
                MONITORINFO mi{};
                mi.cbSize = sizeof(mi);
                if (FAILED(port->GetDesc(&d)) || !d.AttachedToDesktop ||
                    !GetMonitorInfoW(d.Monitor,&mi) || !(mi.dwFlags & MONITORINFOF_PRIMARY)) continue;
                // Only a single verified primary output. Never fall through to an unrelated screen.
                if (d.Rotation != DXGI_MODE_ROTATION_IDENTITY) return DXGI_ERROR_UNSUPPORTED;
                if (!*monitor) {
                    DISPLAY_DEVICEW info{};
                    info.cb = sizeof(info);
                    if (!EnumDisplayDevicesW(d.DeviceName,0,&info,EDD_GET_DEVICE_INTERFACE_NAME) ||
                        !*info.DeviceID || lstrcmpiW(approved,info.DeviceID)) return E_FAIL;
                    lstrcpynW(monitor,info.DeviceID,128);
                    lstrcpynW(output,d.DeviceName,32);
                    adapter = desc.AdapterLuid;
                }
                if (lstrcmpiW(output,d.DeviceName) || !same_screen()) return E_ACCESSDENIED;
                hr = D3D11CreateDevice(gpu.ptr,D3D_DRIVER_TYPE_UNKNOWN,nullptr,
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,nullptr,0,D3D11_SDK_VERSION,
                    &device.ptr,nullptr,&context.ptr);
                if (FAILED(hr)) return hr;
                Com<IDXGIOutput1> out;
                hr = port->QueryInterface(__uuidof(IDXGIOutput1),reinterpret_cast<void**>(&out.ptr));
                if (FAILED(hr)) return hr;
                return out->DuplicateOutput(device.ptr,&duplicate.ptr);
            }
        }
    }

    Capture fault(HRESULT hr) {
        reset();
        return retryable(hr) ? Capture::rebuild : Capture::failed;
    }
    Capture next(Image& out) {
        if (mapped || held) return fault(E_UNEXPECTED);
        if (invalid) return fault(DXGI_ERROR_ACCESS_LOST);
        if (!duplicate.ptr) {
            HRESULT hr = connect();
            if (FAILED(hr)) return fault(hr);
        }
        const auto tick = GetTickCount64();
        if (tick-last_check >= 500) {
            if (!same_screen()) return fault(E_ACCESSDENIED);
            last_check = tick;
        }
        DXGI_OUTDUPL_FRAME_INFO info{};
        Com<IDXGIResource> frame;
        HRESULT hr = duplicate->AcquireNextFrame(8,&info,&frame.ptr);
        if (hr == DXGI_ERROR_WAIT_TIMEOUT) return Capture::idle;
        if (FAILED(hr)) return fault(hr);
        held = true;
        if (info.ProtectedContentMaskedOut) return fault(E_ACCESSDENIED);
        if (staging.ptr && !info.LastPresentTime.QuadPart) { release(); return Capture::idle; }
        Com<ID3D11Texture2D> texture;
        hr = frame->QueryInterface(__uuidof(ID3D11Texture2D),reinterpret_cast<void**>(&texture.ptr));
        if (FAILED(hr)) return fault(hr);
        D3D11_TEXTURE2D_DESC d{};
        texture->GetDesc(&d);
        if (d.Format != DXGI_FORMAT_B8G8R8A8_UNORM || d.SampleDesc.Count != 1 ||
            d.Width > 4096 || d.Height > 4096 || d.Width*d.Height > 4096*2160) return fault(E_FAIL);
        if (!staging.ptr || d.Width != width || d.Height != height) {
            if (!same_screen()) return fault(E_ACCESSDENIED);
            staging.reset();
            d.Usage = D3D11_USAGE_STAGING;
            d.BindFlags = d.MiscFlags = 0;
            d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            hr = device->CreateTexture2D(&d,nullptr,&staging.ptr);
            if (FAILED(hr)) return fault(hr);
            width = d.Width; height = d.Height;
        }
        context->CopyResource(staging.ptr,texture.ptr);
        release();
        if (invalid) return fault(DXGI_ERROR_ACCESS_LOST);
        D3D11_MAPPED_SUBRESOURCE map{};
        // Keep the session pump responsive even if a driver stops completing copies.
        context->Flush();
        const auto deadline = GetTickCount64()+120;
        do {
            hr = context->Map(staging.ptr,0,D3D11_MAP_READ,D3D11_MAP_FLAG_DO_NOT_WAIT,&map);
            if (hr != DXGI_ERROR_WAS_STILL_DRAWING) break;
            Sleep(1);
        } while (GetTickCount64() < deadline);
        if (hr == DXGI_ERROR_WAS_STILL_DRAWING) return fault(DXGI_ERROR_DEVICE_RESET);
        if (FAILED(hr)) return fault(hr);
        mapped = true;
        out = {static_cast<const uint8_t*>(map.pData),width,height,map.RowPitch,GetTickCount64()};
        return Capture::image;
    }
};

namespace {
bool primary(wchar_t (&id)[128]) {
    DISPLAY_DEVICEW adapter{};
    adapter.cb = sizeof(adapter);
    for (DWORD i = 0; EnumDisplayDevicesW(nullptr,i,&adapter,0); ++i) {
        if (!(adapter.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE)) continue;
        DISPLAY_DEVICEW info{};
        info.cb = sizeof(info);
        if (!EnumDisplayDevicesW(adapter.DeviceName,0,&info,EDD_GET_DEVICE_INTERFACE_NAME) ||
            !*info.DeviceID) return false;
        lstrcpynW(id,info.DeviceID,128);
        return true;
    }
    return false;
}
} // namespace
bool Duplication::pin_primary() { return primary(approved); }
bool Duplication::still_primary() const {
    wchar_t id[128]{};
    return primary(id) && !lstrcmpiW(approved,id);
}
void Duplication::invalidate() { if (state) state->reset(); }
bool Duplication::open() {
    if (state || !*approved) return false;
    state = new(std::nothrow) State;
    if (!state) return false;
    // Pin the primary chosen before the card. No duplication can be opened
    // on a newly attached primary during the approval interval.
    lstrcpynW(state->approved,approved,128);
    return true;
}
Capture Duplication::acquire(Image& image) { return state ? state->next(image) : Capture::failed; }
void Duplication::release() { if (state) state->release(); }
void Duplication::close() { delete state; state = nullptr; }
} // namespace odesk::screen
