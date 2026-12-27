// Interactive Windows 05A only. No CLI or signaling action can grant approval.
#ifndef WINVER
#define WINVER 0x0a00
#endif
#include "adapters/screen/dxgi.hpp"
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <wtsapi32.h>
#include <dwmapi.h>
#include <atomic>
#include <wchar.h>
#include <new>
#include <stdlib.h>
#include <string.h>

namespace odesk::screen {
namespace {
bool console_desktop() {
    DWORD session = 0;
    if (!ProcessIdToSessionId(GetCurrentProcessId(),&session) ||
        session != WTSGetActiveConsoleSessionId() || GetSystemMetrics(SM_REMOTESESSION)) return false;
    HDESK input = OpenInputDesktop(0,FALSE,DESKTOP_READOBJECTS);
    if (!input) return false;
    wchar_t name[64]{}, self[64]{};
    DWORD length = 0;
    bool ok = GetUserObjectInformationW(input,UOI_NAME,name,sizeof(name),&length) &&
        GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()),UOI_NAME,self,sizeof(self),&length) &&
        !lstrcmpiW(name,L"Default") && !lstrcmpiW(name,self);
    CloseDesktop(input);
    return ok;
}
void fill(HDC dc, RECT box, COLORREF c) {
    SetDCBrushColor(dc,c);
    FillRect(dc,&box,static_cast<HBRUSH>(GetStockObject(DC_BRUSH)));
}
void label(HDC dc, RECT box, const wchar_t* text, COLORREF color, bool center = false) {
    SetTextColor(dc,color);
    DrawTextW(dc,text,-1,&box,DT_VCENTER|DT_SINGLELINE|DT_NOPREFIX|(center ? DT_CENTER : DT_LEFT));
}
uint8_t clamp(int n) { return uint8_t(n < 0 ? 0 : n > 255 ? 255 : n); }
constexpr int panel_width = 428;
constexpr RECT allow{252,105,408,145}, deny{112,105,240,145}, stop{304,11,416,49};
constexpr COLORREF green = RGB(6,145,104), dark = RGB(16,55,45);
}

struct Platform::Impl {
    Duplication dxgi;
    Source source{};
    std::atomic<Decision> action{Decision::pending};
    std::atomic<bool> requested{false}, showing{false};
    std::atomic<bool> layout_changed{false};
    std::atomic<ULONGLONG> pulse{0};
    HANDLE thread = nullptr, ready = nullptr, shown = nullptr;
    HWND panel = nullptr, preview = nullptr;
    unsigned dpi = 96;
    bool sharing = false, pressed = false;
    bool raw_press = false;
    uint8_t* rgb = nullptr;
    unsigned width = 0, height = 0;
    bool drawing = true, painted = false;
    int px(int n) const { return MulDiv(n,int(dpi),96); }
    void halt() { action.store(Decision::stop); }
    bool stopped() const { return action.load() == Decision::stop; }
    bool place() {
        RECT area{};
        if (!SystemParametersInfoW(SPI_GETWORKAREA,0,&area,0)) return false;
        const int w = px(panel_width), h = px(sharing ? 60 : 165);
        return area.right-area.left >= w+16 && area.bottom-area.top >= h+16 &&
            SetWindowPos(panel,HWND_TOPMOST,area.right-w-8,area.top+8,w,h,SWP_SHOWWINDOW|SWP_NOACTIVATE);
    }
    bool on_screen() const {
        DWORD cloaked = 0;
        RECT r{};
        if (!IsWindowVisible(panel) || !IsWindowEnabled(panel) || IsIconic(panel) ||
            !(GetWindowLongPtrW(panel,GWL_EXSTYLE)&WS_EX_TOPMOST) ||
            FAILED(DwmGetWindowAttribute(panel,DWMWA_CLOAKED,&cloaked,sizeof(cloaked))) ||
            cloaked || !GetWindowRect(panel,&r)) return false;
        POINT button{r.left+px(355),r.top+px(sharing ? 30 : 125)};
        return MonitorFromPoint(button,MONITOR_DEFAULTTONULL) && WindowFromPoint(button) == panel;
    }
    void paint() {
        PAINTSTRUCT ps{};
        HDC dc = BeginPaint(panel,&ps);
        if (!dc) { halt(); return; }
        SetMapMode(dc,MM_ANISOTROPIC);
        SetWindowExtEx(dc,96,96,nullptr);
        SetViewportExtEx(dc,int(dpi),int(dpi),nullptr);
        HFONT font = CreateFontW(-16,0,0,0,FW_MEDIUM,FALSE,FALSE,FALSE,DEFAULT_CHARSET,0,0,
                                 CLEARTYPE_QUALITY,0,L"Microsoft YaHei UI");
        if (!font) halt();
        auto old = SelectObject(dc,font);
        SetBkMode(dc,TRANSPARENT);
        fill(dc,{0,0,panel_width,165},RGB(244,251,247));
        fill(dc,{0,0,5,165},green);
        wchar_t text[128]{};
        const auto* f = source.fingerprint;
        if (sharing) {
            label(dc,{16,2,298,31},L"Odesk   正在共享主屏 · 仅观看",dark);
            swprintf(text,128,L"设备  %02X%02X %02X%02X %02X%02X",f[0],f[1],f[2],f[3],f[4],f[5]);
            label(dc,{16,29,299,57},text,green);
            fill(dc,stop,RGB(182,49,45));
            label(dc,stop,L"停止共享",RGB(255,255,255),true);
        } else {
            const auto tick = GetTickCount64();
            unsigned sec = source.deadline > tick ? unsigned((source.deadline-tick+999)/1000) : 0;
            swprintf(text,128,L"Odesk   请求观看这台电脑的主屏      %u 秒",sec);
            label(dc,{20,8,410,40},text,dark);
            const wchar_t* actor = source.actor == 0 ? L"Windows" : source.actor == 1 ? L"macOS" : L"Linux";
            swprintf(text,128,L"%ls · %ls    %02X%02X %02X%02X %02X%02X",
                     source.lan ? L"局域网 IP" : L"设备 ID",actor,f[0],f[1],f[2],f[3],f[4],f[5]);
            label(dc,{20,41,410,71},text,green);
            label(dc,{20,69,410,96},L"确认设备指纹后再允许。对方不能操作键鼠。",dark);
            fill(dc,deny,RGB(221,235,228));
            label(dc,deny,L"拒绝",dark,true);
            fill(dc,allow,green);
            label(dc,allow,L"仅允许本次观看",RGB(255,255,255),true);
        }
        SelectObject(dc,old);
        DeleteObject(font);
        EndPaint(panel,&ps);
    }

    static LRESULT CALLBACK panel_proc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
        auto* self = reinterpret_cast<Impl*>(GetWindowLongPtrW(hwnd,GWLP_USERDATA));
        if (msg == WM_NCCREATE) {
            self = static_cast<Impl*>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams);
            self->panel = hwnd;
            SetWindowLongPtrW(hwnd,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(self));
        }
        if (!self) return DefWindowProcW(hwnd,msg,w,l);
        switch (msg) {
        case WM_PAINT: self->paint(); return 0;
        case WM_ERASEBKGND: return 1;
        case WM_CLOSE: case WM_DESTROY: case WM_ENDSESSION: case WM_WTSSESSION_CHANGE:
            self->halt(); return 0;
        case WM_KEYDOWN:
            if (w == VK_ESCAPE) self->halt();
            return 0;
        case WM_DISPLAYCHANGE:
            if (!self->dxgi.still_primary()) self->halt();
            self->layout_changed.store(true);
            [[fallthrough]];
        case WM_DPICHANGED:
            self->dpi = GetDpiForWindow(hwnd);
            if (!self->place()) self->halt();
            InvalidateRect(hwnd,nullptr,FALSE);
            return 0;
        case WM_KILLFOCUS: case WM_CANCELMODE:
            self->pressed = self->raw_press = false;
            break;
        case WM_INPUT: {
            RAWINPUT input{};
            UINT size = sizeof(input);
            if (GetRawInputData(reinterpret_cast<HRAWINPUT>(l),RID_INPUT,&input,&size,
                                sizeof(RAWINPUTHEADER)) == size &&
                input.header.dwType == RIM_TYPEMOUSE && input.header.hDevice &&
                (input.data.mouse.usButtonFlags & RI_MOUSE_LEFT_BUTTON_DOWN)) {
                POINT point{};
                if (GetCursorPos(&point) && ScreenToClient(hwnd,&point)) {
                    point.x = MulDiv(point.x,96,int(self->dpi));
                    point.y = MulDiv(point.y,96,int(self->dpi));
                    self->raw_press = PtInRect(&allow,point);
                }
            }
            break;
        }
        case WM_LBUTTONDOWN: case WM_LBUTTONUP: {
            POINT point{MulDiv(short(LOWORD(l)),96,int(self->dpi)),MulDiv(short(HIWORD(l)),96,int(self->dpi))};
            if (PtInRect(self->sharing ? &stop : &deny,point)) { self->halt(); return 0; }
            INPUT_MESSAGE_SOURCE origin{};
            bool physical = !self->sharing && PtInRect(&allow,point) &&
                GetCurrentInputMessageSource(&origin) && origin.deviceType == IMDT_MOUSE &&
                origin.originId == IMO_HARDWARE && GetForegroundWindow() == hwnd;
            if (msg == WM_LBUTTONDOWN) {
                self->pressed = physical;
            } else {
                if (physical && self->pressed && self->raw_press && self->on_screen() &&
                    GetTickCount64() < self->source.deadline && console_desktop()) {
                    auto expected = Decision::pending;
                    self->action.compare_exchange_strong(expected,Decision::allow_view);
                }
                self->pressed = self->raw_press = false;
            }
            return 0;
        }
        }
        return DefWindowProcW(hwnd,msg,w,l);
    }

    static DWORD WINAPI worker(void* arg) {
        auto& self = *static_cast<Impl*>(arg);
        WNDCLASSW wc{};
        wc.lpfnWndProc = panel_proc;
        wc.hInstance = GetModuleHandleW(nullptr);
        wc.hCursor = LoadCursorW(nullptr,MAKEINTRESOURCEW(32512));
        wc.lpszClassName = L"Odesk05AConsent";
        if (console_desktop() && RegisterClassW(&wc)) {
            self.panel = CreateWindowExW(WS_EX_TOPMOST|WS_EX_TOOLWINDOW,wc.lpszClassName,L"Odesk",
                WS_POPUP,0,0,panel_width,165,nullptr,nullptr,wc.hInstance,&self);
        }
        RAWINPUTDEVICE mouse{1,2,RIDEV_INPUTSINK,self.panel};
        if (self.panel) self.dpi = GetDpiForWindow(self.panel);
        if (!self.panel || !RegisterRawInputDevices(&mouse,1,sizeof(mouse)) ||
            !WTSRegisterSessionNotification(self.panel,NOTIFY_FOR_THIS_SESSION) || !self.place()) self.halt();
        if (!self.stopped()) {
            SetWindowDisplayAffinity(self.panel,WDA_EXCLUDEFROMCAPTURE);
            SetForegroundWindow(self.panel);
            UpdateWindow(self.panel);
        }
        ULONGLONG redraw = 0;
        while (!self.stopped()) {
            MSG msg{};
            for (unsigned i = 0; i < 48 && PeekMessageW(&msg,nullptr,0,0,PM_REMOVE); ++i) {
                if (msg.message == WM_QUIT) self.halt();
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            const auto tick = GetTickCount64();
            if (!console_desktop() || (!self.sharing && tick >= self.source.deadline)) self.halt();
            if (self.stopped()) break;
            if (!self.sharing && self.requested.load()) {
                self.sharing = true;
                if (!self.place()) self.halt();
                redraw = 0;
            }
            if (tick >= redraw) {
                InvalidateRect(self.panel,nullptr,FALSE);
                UpdateWindow(self.panel);
                redraw = self.sharing ? ~ULONGLONG(0) : tick+500;
            }
            if (!self.on_screen()) { self.halt(); break; }
            self.pulse.store(tick);
            SetEvent(self.ready);
            if (self.sharing) { self.showing.store(true); SetEvent(self.shown); }
            MsgWaitForMultipleObjects(0,nullptr,FALSE,80,QS_ALLINPUT);
        }
        self.showing.store(false);
        SetEvent(self.ready);
        SetEvent(self.shown);
        if (self.panel) {
            WTSUnRegisterSessionNotification(self.panel);
            DestroyWindow(self.panel);
            self.panel = nullptr;
        }
        UnregisterClassW(wc.lpszClassName,wc.hInstance);
        return 0;
    }

    static LRESULT CALLBACK preview_proc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
        auto* self = reinterpret_cast<Impl*>(GetWindowLongPtrW(hwnd,GWLP_USERDATA));
        if (msg == WM_NCCREATE) {
            self = static_cast<Impl*>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams);
            SetWindowLongPtrW(hwnd,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(self));
        }
        if (self && (msg == WM_CLOSE || (msg == WM_KEYDOWN && w == VK_ESCAPE))) {
            self->drawing = false;
            return 0;
        }
        if (self && msg == WM_PAINT && self->rgb) {
            PAINTSTRUCT ps{};
            HDC dc = BeginPaint(hwnd,&ps);
            RECT r{};
            GetClientRect(hwnd,&r);
            FillRect(dc,&r,static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)));
            int x = r.right, y = MulDiv(x,self->height,self->width);
            if (y > r.bottom) { y = r.bottom; x = MulDiv(y,self->width,self->height); }
            BITMAPINFO bmp{};
            auto& h = bmp.bmiHeader;
            h.biSize = sizeof(h); h.biWidth = LONG(self->width); h.biHeight = -LONG(self->height);
            h.biPlanes = 1; h.biBitCount = 32; h.biCompression = BI_RGB;
            int rows = StretchDIBits(dc,(r.right-x)/2,(r.bottom-y)/2,x,y,0,0,self->width,self->height,
                                     self->rgb,&bmp,DIB_RGB_COLORS,SRCCOPY);
            if (!rows || rows == int(GDI_ERROR)) self->drawing = false;
            else self->painted = true;
            EndPaint(hwnd,&ps);
            return 0;
        }
        return DefWindowProcW(hwnd,msg,w,l);
    }
};

Platform::~Platform() {
    if (p) { dismiss(); capture_close(); close_view(); delete p; }
}
bool Platform::init(const char* mode, bool) {
    if (strcmp(mode,"watch") || !console_desktop()) return false;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    p = new(std::nothrow) Impl;
    return p != nullptr;
}
bool Platform::prompt(const Source& c) {
    if (p->thread || !p->dxgi.pin_primary() || !console_desktop()) return false;
    p->source = c;
    p->ready = CreateEventW(nullptr,TRUE,FALSE,nullptr);
    p->shown = CreateEventW(nullptr,TRUE,FALSE,nullptr);
    if (!p->ready || !p->shown) return false;
    p->thread = CreateThread(nullptr,0,Impl::worker,p,0,nullptr);
    return p->thread && WaitForSingleObject(p->ready,2000) == WAIT_OBJECT_0 && !p->stopped();
}
Decision Platform::decision() const {
    auto last = p->pulse.load();
    return last && GetTickCount64()-last > 600 ? Decision::stop : p->action.load();
}
bool Platform::indicate() {
    if (decision() != Decision::allow_view) return false;
    p->requested.store(true);
    return WaitForSingleObject(p->shown,1000) == WAIT_OBJECT_0 && visible();
}
bool Platform::visible() const {
    return p->showing.load() && decision() == Decision::allow_view;
}
void Platform::dismiss() {
    p->halt();
    if (p->thread) {
        WaitForSingleObject(p->thread,INFINITE);
        CloseHandle(p->thread);
        p->thread = nullptr;
    }
    if (p->ready) { CloseHandle(p->ready); p->ready = nullptr; }
    if (p->shown) { CloseHandle(p->shown); p->shown = nullptr; }
}
bool Platform::capture_open() { return visible() && p->dxgi.open(); }
Capture Platform::acquire(Image& img) {
    if (!visible() || !console_desktop()) return Capture::failed;
    if (p->layout_changed.exchange(false)) {
        // A static desktop can stay idle after a mode switch. Force a fresh
        // duplication and encoder generation even if no dirty rectangle arrives.
        p->dxgi.invalidate();
        return Capture::rebuild;
    }
    return p->dxgi.acquire(img);
}
void Platform::release() { p->dxgi.release(); }
void Platform::capture_close() { p->dxgi.close(); }

bool Platform::display(const Picture& pic) {
    if (!p->preview) {
        WNDCLASSW wc{};
        wc.lpfnWndProc = Impl::preview_proc;
        wc.hInstance = GetModuleHandleW(nullptr);
        wc.hCursor = LoadCursorW(nullptr,MAKEINTRESOURCEW(32512));
        wc.lpszClassName = L"Odesk05AView";
        if (!RegisterClassW(&wc)) return false;
        p->preview = CreateWindowW(wc.lpszClassName,L"Odesk · 仅观看",WS_OVERLAPPEDWINDOW,
            CW_USEDEFAULT,CW_USEDEFAULT,800,500,nullptr,nullptr,wc.hInstance,p);
        if (!p->preview) return false;
        SetWindowDisplayAffinity(p->preview,WDA_EXCLUDEFROMCAPTURE);
        ShowWindow(p->preview,SW_SHOWNORMAL);
    }
    if (p->width != pic.width || p->height != pic.height) {
        free(p->rgb);
        p->width = pic.width;
        p->height = pic.height;
        p->rgb = static_cast<uint8_t*>(malloc(pic.width*pic.height*4));
        if (!p->rgb) return false;
    }
    auto* out = p->rgb;
    for (unsigned y = 0; y < pic.height; ++y) for (unsigned x = 0; x < pic.width; ++x) {
        unsigned offset = y/2*pic.chroma+x/2;
        int v = pic.v[offset]-128, u = pic.u[offset]-128, a = 298*(pic.y[y*pic.stride+x]-16)+128;
        *out++ = clamp((a+516*u)>>8);
        *out++ = clamp((a-100*u-208*v)>>8);
        *out++ = clamp((a+409*v)>>8);
        *out++ = 255;
    }
    p->painted = false;
    InvalidateRect(p->preview,nullptr,FALSE);
    return !IsIconic(p->preview) && UpdateWindow(p->preview) && p->drawing && p->painted;
}
bool Platform::watching() const {
    MSG msg{};
    while (PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)) {
        if (msg.message == WM_QUIT) return false;
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    return p->drawing;
}
void Platform::close_view() {
    if (p->preview) {
        DestroyWindow(p->preview);
        p->preview = nullptr;
        UnregisterClassW(L"Odesk05AView",GetModuleHandleW(nullptr));
    }
    free(p->rgb);
    p->rgb = nullptr;
}
bool Platform::clean() const {
    return !p->thread && !p->ready && !p->shown && !p->panel && !p->preview && !p->rgb && p->dxgi.idle();
}
} // namespace odesk::screen
