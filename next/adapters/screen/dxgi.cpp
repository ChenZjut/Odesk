#include "adapters/screen/dxgi.hpp"
#include "adapters/screen/media_clock.hpp"
#include "adapters/screen/d3d.hpp"
#include <new>

namespace odesk::screen {
namespace {
template<class T> using Com=video::Resource<T>;
bool retryable(HRESULT hr) {
    return hr == DXGI_ERROR_ACCESS_LOST || hr == DXGI_ERROR_DEVICE_REMOVED ||
           hr == DXGI_ERROR_DEVICE_HUNG || hr == DXGI_ERROR_DRIVER_INTERNAL_ERROR ||
           hr == DXGI_ERROR_DEVICE_RESET || hr == DXGI_ERROR_SESSION_DISCONNECTED ||
           hr == DXGI_ERROR_NOT_CURRENTLY_AVAILABLE || hr == DXGI_ERROR_MODE_CHANGE_IN_PROGRESS;
}

// One active monitor on the primary output. Index zero can be an inactive
// display left by a driver. Never approve an ambiguous mirror or a partial ID.
bool primary(wchar_t (&id)[128], wchar_t (&name)[32]) {
    DISPLAY_DEVICEW adapter{};
    adapter.cb = sizeof(adapter);
    for (DWORD i = 0; EnumDisplayDevicesW(nullptr,i,&adapter,0); ++i) {
        if (!(adapter.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE)) continue;
        if (!(adapter.StateFlags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP) ||
            (adapter.StateFlags & DISPLAY_DEVICE_MIRRORING_DRIVER) ||
            !*adapter.DeviceName || adapter.DeviceName[31]) return false;
        DISPLAY_DEVICEW info{};
        info.cb = sizeof(info);
        bool found = false;
        for (DWORD j = 0; EnumDisplayDevicesW(adapter.DeviceName,j,&info,EDD_GET_DEVICE_INTERFACE_NAME); ++j) {
            if (!(info.StateFlags & DISPLAY_DEVICE_ACTIVE)) continue;
            if (found || !*info.DeviceID || info.DeviceID[127] || lstrlenW(info.DeviceID) >= 127) return false;
            lstrcpynW(id,info.DeviceID,128);
            found = true;
        }
        lstrcpynW(name,adapter.DeviceName,32);
        return found;
    }
    return false;
}
}

struct Duplication::State {
    Com<ID3D11Device> device;
    Com<ID3D11DeviceContext> context;
    Com<IDXGIOutputDuplication> duplicate;
    Com<ID3D11Texture2D> staging, texture;
    Duplication& session;
    UINT width = 0, height = 0, refresh = 60;
    bool held = false, mapped = false, invalid = false;

    explicit State(Duplication& owner) : session(owner) {}

    void release() {
        texture.reset();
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
        session.pointer={};
        invalid = false;
    }
    ~State() { reset(); }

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
            if (session.gpu_bound && (desc.AdapterLuid.LowPart != session.gpu_low ||
                                      desc.AdapterLuid.HighPart != session.gpu_high)) continue;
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
                if (lstrcmpiW(session.output,d.DeviceName) || !session.still_primary()) return E_ACCESSDENIED;
                hr = video::capture_device(gpu.ptr,&device.ptr);
                if (FAILED(hr)) return hr;
                device->GetImmediateContext(&context.ptr);
                Com<IDXGIOutput1> out;
                hr = port->QueryInterface(__uuidof(IDXGIOutput1),reinterpret_cast<void**>(&out.ptr));
                if (FAILED(hr)) return hr;
                hr = out->DuplicateOutput(device.ptr,&duplicate.ptr);
                if (SUCCEEDED(hr)) {
                    DXGI_OUTDUPL_DESC mode{};
                    duplicate->GetDesc(&mode);
                    const auto hz = mode.ModeDesc.RefreshRate;
                    const auto fps = hz.Denominator ?
                        (uint64_t(hz.Numerator)+hz.Denominator/2)/hz.Denominator : 0;
                    refresh = !fps ? 60 : fps<120 ? unsigned(fps) : 120;
                    session.gpu_low = desc.AdapterLuid.LowPart;
                    session.gpu_high = desc.AdapterLuid.HighPart;
                    session.gpu_bound = true;
                }
                return hr;
            }
        }
    }

    Capture fault(HRESULT hr) {
        const bool lost=hr==DXGI_ERROR_DEVICE_RESET || hr==DXGI_ERROR_DEVICE_REMOVED ||
            hr==DXGI_ERROR_DEVICE_HUNG || hr==DXGI_ERROR_DRIVER_INTERNAL_ERROR;
        if (lost) video::forget_device(device.ptr);
        reset();
        if (lost) return Capture::device_lost;
        return retryable(hr) ? Capture::rebuild : Capture::failed;
    }
    Capture next(Image& out) {
        if (mapped || held) return fault(E_UNEXPECTED);
        if (invalid) return fault(DXGI_ERROR_ACCESS_LOST);
        if (!duplicate.ptr) {
            HRESULT hr = connect();
            if (FAILED(hr)) return fault(hr);
        }
        DXGI_OUTDUPL_FRAME_INFO info{};
        Com<IDXGIResource> frame;
        // The subscription clock already schedules polls. Never hold up
        // input, withdrawal or a different subscriber waiting for a change.
        HRESULT hr = duplicate->AcquireNextFrame(0,&info,&frame.ptr);
        if (hr == DXGI_ERROR_WAIT_TIMEOUT) return Capture::idle;
        if (FAILED(hr)) return fault(hr);
        held = true;
        if (info.ProtectedContentMaskedOut) return fault(E_ACCESSDENIED);
        if (info.LastMouseUpdateTime.QuadPart || !width) {
            // DXGI gives the sprite origin. Sample the actual hotspot and
            // never publish coordinates outside the approved primary display.
            CURSORINFO cursor{};
            cursor.cbSize=sizeof(cursor);
            const unsigned w=width ? width : unsigned(GetSystemMetrics(SM_CXSCREEN));
            const unsigned h=height ? height : unsigned(GetSystemMetrics(SM_CYSCREEN));
            session.pointer={};
            if (GetCursorInfo(&cursor) && (cursor.flags & CURSOR_SHOWING) &&
                unsigned(cursor.ptScreenPos.x)<w && unsigned(cursor.ptScreenPos.y)<h) {
                if (info.PointerPosition.Visible)
                    session.pointer={Pointer::separate,normalize(unsigned(cursor.ptScreenPos.x),w),
                                      normalize(unsigned(cursor.ptScreenPos.y),h)};
                else session.pointer={Pointer::embedded};
            }
        }
        if (width && !info.LastPresentTime.QuadPart) { release(); return invalid ? Capture::rebuild : Capture::idle; }
        hr = frame->QueryInterface(__uuidof(ID3D11Texture2D),reinterpret_cast<void**>(&texture.ptr));
        if (FAILED(hr)) return fault(hr);
        D3D11_TEXTURE2D_DESC d{};
        texture->GetDesc(&d);
        if (d.Format != DXGI_FORMAT_B8G8R8A8_UNORM || d.SampleDesc.Count != 1 ||
            d.Width > 4096 || d.Height > 4096 || d.Width*d.Height > 4096*2160) return fault(E_FAIL);
        if (d.Width != width || d.Height != height) {
            if (!session.still_primary()) return fault(E_ACCESSDENIED);
            staging.reset();
            width=d.Width; height=d.Height;
        }
        out={nullptr,width,height,0,media_now(),refresh,texture.ptr,this,
             [](void* state,Image& image){ return static_cast<State*>(state)->read(image); }};
        // Bounded motion hint also works when the local user scrolls. Missing
        // metadata never authorizes dropping an actual desktop presentation.
        if (info.TotalMetadataBufferSize) {
            DXGI_OUTDUPL_MOVE_RECT moves[32]{};
            UINT needed=0;
            if (SUCCEEDED(duplicate->GetFrameMoveRects(sizeof(moves),moves,&needed))) {
                for (unsigned i=0;i<needed/sizeof(moves[0]) && i<32;++i) {
                    const auto& r=moves[i].DestinationRect;
                    if ((moves[i].SourcePoint.y!=r.top || moves[i].SourcePoint.x!=r.left) &&
                        r.right-r.left>=LONG(width/4) && r.bottom-r.top>=LONG(height/4))
                        out.scroll=true;
                }
            }
        }
        return Capture::image;
    }
    Capture read(Image& out) {
        if (!held || !texture.ptr || texture.ptr!=out.native) return fault(E_UNEXPECTED);
        HRESULT hr;
        if (!staging.ptr) {
            D3D11_TEXTURE2D_DESC d{};
            texture->GetDesc(&d);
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
        out = {static_cast<const uint8_t*>(map.pData),width,height,map.RowPitch,out.time_ms,refresh};
        return Capture::image;
    }
};

bool Duplication::pin_primary() {
    if (state) return false;
    gpu_bound = false;
    if (primary(approved,output)) return true;
    *approved = *output = 0;
    return false;
}
bool Duplication::still_primary() const {
    wchar_t id[128]{}, name[32]{};
    return *approved && primary(id,name) && !lstrcmpiW(approved,id) && !lstrcmpiW(output,name);
}
void Duplication::invalidate() { if (state) state->reset(); }
bool Duplication::open() {
    if (state || !still_primary()) return false;
    state = new(std::nothrow) State(*this);
    return state != nullptr;
}
Capture Duplication::acquire(Image& image) { return state ? state->next(image) : Capture::failed; }
bool Duplication::release() {
    if (!state) return false;
    state->release();
    if (!state->invalid) return true;
    state->reset();
    return false;
}
void Duplication::close() { delete state; state = nullptr; }
} // namespace odesk::screen
