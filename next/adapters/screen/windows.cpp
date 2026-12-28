// Interactive Windows 05A only. No CLI or signaling action can grant approval.
#ifndef WINVER
#define WINVER 0x0a00
#endif
#include "adapters/screen/dxgi.hpp"
#include "adapters/screen/presenter.hpp"
#include <wtsapi32.h>
#include <dwmapi.h>
#include <atomic>
#include <wchar.h>
#include <new>
#include <stdio.h>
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
constexpr RECT allow{266,105,408,145}, deny{20,105,118,145}, stop{304,11,416,49};
constexpr RECT watch{130,105,254,145};
constexpr COLORREF green = RGB(6,145,104), dark = RGB(16,55,45);
}

struct Platform::Impl {
    Duplication dxgi;
    Source source{};
    bool files=false;
    unsigned sound=0;
    std::atomic<unsigned> audio_state{0};
    unsigned painted_audio=0;
    std::atomic<Decision> action{Decision::pending};
    std::atomic<bool> requested{false}, showing{false};
    std::atomic<bool> layout_changed{false};
    std::atomic<ULONGLONG> pulse{0};
    HANDLE thread = nullptr, ready = nullptr, shown = nullptr;
    HWND panel = nullptr, preview = nullptr;
    PictureMenu* picture=nullptr;
    unsigned dpi = 96;
    bool sharing = false;
    Decision pressed = Decision::pending, raw_press = Decision::pending;
    Held held;
    bool released = true;
    Decision choice(POINT pt) const {
        if (sharing) return Decision::pending;
        if (PtInRect(&allow,pt)) return source.control ? Decision::allow_control : Decision::allow_view;
        if (source.control && PtInRect(&watch,pt)) return Decision::allow_view;
        return Decision::pending;
    }
    uint8_t* rgb = nullptr;
    Presenter* renderer=nullptr;
    HWND marker=nullptr;
    bool remote_cursor=false;
    POINT hotspot{-1,-1};
    void position_pointer(Pointer hint) {
        if (!remote_cursor && hint.mode==Pointer::hidden) return;
        RECT r{};
        if (!GetClientRect(preview,&r) || message || !visible_w || !visible_h) hint={};
        const auto v=Viewport::fit(r.right,r.bottom,visible_w,visible_h);
        if (hint.mode==Pointer::separate && v.width && v.height) {
            if (!marker) {
                marker=CreateWindowExW(0,L"STATIC",L"",WS_CHILD|WS_DISABLED|SS_OWNERDRAW,
                    0,0,11,11,preview,nullptr,GetModuleHandleW(nullptr),nullptr);
                if (marker) {
                    auto region=CreateEllipticRgn(0,0,11,11);
                    if (region && !SetWindowRgn(marker,region,FALSE)) DeleteObject(region);
                }
            }
            const LONG x=LONG(v.left+pixel(hint.x,v.width)),y=LONG(v.top+pixel(hint.y,v.height));
            if (marker && (x!=hotspot.x || y!=hotspot.y || !IsWindowVisible(marker) ||
                           GetTopWindow(preview)!=marker)) {
                SetWindowPos(marker,HWND_TOP,x-5,y-5,11,11,SWP_NOACTIVATE|SWP_SHOWWINDOW);
                hotspot={x,y};
            }
        } else if (marker && IsWindowVisible(marker)) ShowWindow(marker,SW_HIDE);
        const bool remote=hint.mode==Pointer::embedded || (marker && IsWindowVisible(marker));
        if (remote!=remote_cursor) {
            remote_cursor=remote;
            POINT at{};
            if (GetCursorPos(&at) && WindowFromPoint(at)==preview &&
                ScreenToClient(preview,&at) && PtInRect(&r,at))
                SetCursor(remote ? nullptr : LoadCursorW(nullptr,MAKEINTRESOURCEW(32512)));
        }
    }
    bool software=false, fullscreen=false, details=false, resample=true, rebind=false;
    unsigned visible_w=0,visible_h=0;
    WINDOWPLACEMENT saved{sizeof(WINDOWPLACEMENT)};
    DWORD style=0;
    ULONGLONG next_display=0,next_title=0;
    void reset_renderer() {
        delete renderer;
        renderer=nullptr;
    }
    void toggle(HWND hwnd) {
        if (!fullscreen) {
            MONITORINFO mi{sizeof(MONITORINFO)};
            if (!GetWindowPlacement(hwnd,&saved) ||
                !GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&mi)) return;
            style=DWORD(GetWindowLongPtrW(hwnd,GWL_STYLE));
            const RECT r=mi.rcMonitor;
            SetWindowLongPtrW(hwnd,GWL_STYLE,style & ~WS_OVERLAPPEDWINDOW);
            SetWindowPos(hwnd,nullptr,r.left,r.top,r.right-r.left,r.bottom-r.top,
                         SWP_NOZORDER|SWP_NOACTIVATE|SWP_FRAMECHANGED);
        } else {
            SetWindowLongPtrW(hwnd,GWL_STYLE,style);
            SetWindowPlacement(hwnd,&saved);
            SetWindowPos(hwnd,nullptr,0,0,0,0,SWP_NOZORDER|SWP_NOSIZE|SWP_NOMOVE|SWP_FRAMECHANGED);
        }
        fullscreen=!fullscreen;
        resample=true;
    }
    unsigned width = 0, height = 0;
    bool drawing = true, painted = false;
    const wchar_t* message = nullptr;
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
            label(dc,{16,2,298,31},action.load() == Decision::allow_control ?
                  files ? L"Odesk   正在被控 · 键鼠和文件" :
                  (source.actor == 3 ? L"Odesk   正在被控 · Web 点击" : L"Odesk   正在被控 · 可操作键鼠") :
                  L"Odesk   正在共享主屏 · 仅观看",dark);
            swprintf(text,128,L"设备  %02X%02X %02X%02X %02X%02X",f[0],f[1],f[2],f[3],f[4],f[5]);
            if (sound && action.load()==Decision::allow_control) {
                painted_audio=audio_state.load();
                const auto fault=audio::Fault(painted_audio>>2);
                const auto status=fault==audio::Fault::mute ? L"静音失败，已停发系统声" :
                    fault==audio::Fault::unavailable ? L"系统声音设备不可用" :
                    fault==audio::Fault::cable ? L"虚拟麦克风不可用" :
                    (painted_audio&3)==3 ? L"系统声和麦克风" :
                    (painted_audio&2) ? L"接收麦克风" :
                    (painted_audio&1) ? L"共享系统声" : L"音频未传输";
                swprintf(text,128,L"%ls · %02X%02X%02X%02X%02X%02X",status,f[0],f[1],f[2],f[3],f[4],f[5]);
            }
            label(dc,{16,29,299,57},text,green);
            fill(dc,stop,RGB(182,49,45));
            label(dc,stop,L"停止共享",RGB(255,255,255),true);
        } else {
            const auto tick = GetTickCount64();
            unsigned sec = source.deadline > tick ? unsigned((source.deadline-tick+999)/1000) : 0;
            swprintf(text,128,source.control && files ? L"请求操作并传输指定文件      %u 秒" :
                     source.control ? L"Odesk   请求操作这台电脑      %u 秒" :
                     L"Odesk   请求观看这台电脑的主屏      %u 秒",sec);
            label(dc,{20,8,410,40},text,dark);
            const wchar_t* actor = source.actor == 0 ? L"Windows" : source.actor == 1 ? L"macOS" :
                                   source.actor == 3 ? L"Web" : L"Linux";
            swprintf(text,128,L"%ls · %ls    %02X%02X %02X%02X %02X%02X",
                     source.lan ? L"局域网 IP" : L"设备 ID",actor,f[0],f[1],f[2],f[3],f[4],f[5]);
            label(dc,{20,41,410,71},text,green);
            const auto policy=sound&4 ? ((sound&2)?L"允许键鼠、系统声、静音本机和接收麦克风":L"允许操作将共享系统声并静音本机") :
                (sound&3)==3 ? L"允许键鼠、共享系统声和接收对方麦克风" :
                (sound&2) ? L"允许键鼠及接收对方麦克风" : L"允许操作将共享屏幕、键鼠及系统声";
            label(dc,{20,69,410,96},source.control && sound ? policy : source.control ?
                  (source.actor == 3 ? L"请核对指纹。允许后将共享主屏并允许点击。" :
                                       L"请核对设备指纹。允许操作将共享主屏和键鼠。") :
                  L"确认设备指纹后再允许。对方不能操作键鼠。",dark);
            fill(dc,deny,RGB(221,235,228));
            label(dc,deny,L"拒绝",dark,true);
            fill(dc,allow,green);
            label(dc,allow,source.control ? L"本次允许操作" : L"仅允许本次观看",RGB(255,255,255),true);
            if (source.control) {
                fill(dc,watch,RGB(221,235,228));
                label(dc,watch,L"仅观看",dark,true);
            }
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
            self->layout_changed.store(true);
            if (!self->dxgi.still_primary()) self->halt();
            [[fallthrough]];
        case WM_DPICHANGED:
            self->dpi = GetDpiForWindow(hwnd);
            if (!self->place()) self->halt();
            InvalidateRect(hwnd,nullptr,FALSE);
            return 0;
        case WM_KILLFOCUS: case WM_CANCELMODE:
            self->pressed = self->raw_press = Decision::pending;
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
                    self->raw_press = self->choice(point);
                }
            }
            break;
        }
        case WM_LBUTTONDOWN: case WM_LBUTTONUP: {
            POINT point{MulDiv(short(LOWORD(l)),96,int(self->dpi)),MulDiv(short(HIWORD(l)),96,int(self->dpi))};
            if (PtInRect(self->sharing ? &stop : &deny,point)) { self->halt(); return 0; }
            INPUT_MESSAGE_SOURCE origin{};
            auto choice = self->choice(point);
            bool physical = choice != Decision::pending &&
                GetCurrentInputMessageSource(&origin) && origin.deviceType == IMDT_MOUSE &&
                origin.originId == IMO_HARDWARE && GetForegroundWindow() == hwnd;
            if (msg == WM_LBUTTONDOWN) {
                self->pressed = physical ? choice : Decision::pending;
            } else {
                if (physical && self->pressed == choice && self->raw_press == choice && self->on_screen() &&
                    GetTickCount64() < self->source.deadline && console_desktop()) {
                    auto expected = Decision::pending;
                    self->action.compare_exchange_strong(expected,choice);
                }
                self->pressed = self->raw_press = Decision::pending;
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
        ULONGLONG redraw = 0, check_primary = 0;
        while (!self.stopped()) {
            MSG msg{};
            for (unsigned i = 0; i < 48 && PeekMessageW(&msg,nullptr,0,0,PM_REMOVE); ++i) {
                if (msg.message == WM_QUIT) self.halt();
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            const auto tick = GetTickCount64();
            if (!console_desktop() || (!self.sharing && tick >= self.source.deadline)) self.halt();
            // Keep checking while capture is closed for recovery. A replacement
            // at the same resolution need not cause WM_DISPLAYCHANGE.
            if (tick >= check_primary) {
                if (!self.dxgi.still_primary()) self.halt();
                check_primary = tick + 500;
            }
            if (self.stopped()) break;
            if (!self.sharing && self.requested.load()) {
                self.sharing = true;
                if (!self.place()) self.halt();
                redraw = 0;
            }
            if (tick >= redraw || (self.sharing && self.painted_audio!=self.audio_state.load())) {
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
        if (self && self->picture && msg==WM_KEYDOWN && !(l & (1L<<30))) {
            auto& menu=*self->picture;
            if (w>='1' && w<='3') menu.choose(Scene(w-'1'));
            else if (w==VK_F2) menu.retry=true;
            else if (w==VK_F4 && menu.persistent) menu.remember=!menu.remember;
            else if (w==VK_F6 && menu.persistent) menu.clear=true;
            self->next_title=0;
        }
        if (self && msg==WM_KEYDOWN && (w==VK_F11 || w==VK_F3 || w==VK_ESCAPE)) {
            if (l & (1L<<30)) return 0;
            if (w==VK_F3) { self->details=!self->details; self->next_title=0; }
            else if (w==VK_F11 || self->fullscreen) self->toggle(hwnd);
            else self->drawing=false;
            return 0;
        }
        if (self && msg==WM_CLOSE) {
            self->drawing = false;
            return 0;
        }
        if (self && msg==WM_DPICHANGED && !self->fullscreen) {
            const auto& r=*reinterpret_cast<const RECT*>(l);
            SetWindowPos(hwnd,nullptr,r.left,r.top,r.right-r.left,r.bottom-r.top,SWP_NOZORDER|SWP_NOACTIVATE);
        }
        if (self && (msg==WM_DISPLAYCHANGE || msg==WM_DPICHANGED || msg==WM_MOVE)) self->resample=true;
        if (self && msg==WM_SIZE && w!=SIZE_MINIMIZED) {
            if (self->renderer && !self->message) self->renderer->fit(hwnd);
            InvalidateRect(hwnd,nullptr,FALSE);
        }
        if (msg==WM_ERASEBKGND) return 1;
        if (self && msg==WM_SETCURSOR && LOWORD(l)==HTCLIENT && self->remote_cursor) {
            SetCursor(nullptr);
            return TRUE;
        }
        if (msg==WM_DRAWITEM) {
            auto* item=reinterpret_cast<DRAWITEMSTRUCT*>(l);
            if (self && item && item->hwndItem==self->marker) {
                FillRect(item->hDC,&item->rcItem,static_cast<HBRUSH>(GetStockObject(WHITE_BRUSH)));
                auto inner=item->rcItem;
                InflateRect(&inner,-2,-2);
                FillRect(item->hDC,&inner,static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)));
            }
            return TRUE;
        }
        if (self && msg == WM_PAINT && self->message) {
            PAINTSTRUCT ps{};
            HDC dc = BeginPaint(hwnd,&ps);
            RECT r{};
            GetClientRect(hwnd,&r);
            fill(dc,r,RGB(240,249,245));
            SetBkMode(dc,TRANSPARENT);
            label(dc,r,self->message,dark,true);
            EndPaint(hwnd,&ps);
            return 0;
        }
        if (self && msg == WM_PAINT) {
            PAINTSTRUCT ps{};
            HDC dc = BeginPaint(hwnd,&ps);
            RECT r{};
            GetClientRect(hwnd,&r);
            FillRect(dc,&r,static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)));
            if (self->renderer || !self->rgb || !r.right || !r.bottom) { EndPaint(hwnd,&ps); return 0; }
            auto v=Viewport::fit(r.right,r.bottom,self->visible_w,self->visible_h);
            BITMAPINFO bmp{};
            auto& h = bmp.bmiHeader;
            h.biSize = sizeof(h); h.biWidth = LONG(self->width); h.biHeight = -LONG(self->height);
            h.biPlanes = 1; h.biBitCount = 32; h.biCompression = BI_RGB;
            int rows = StretchDIBits(dc,v.left,v.top,v.width,v.height,0,0,self->visible_w,self->visible_h,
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
    if (p) { release_inputs(); dismiss(); capture_close(); close_view(); delete p; }
}
bool Platform::init(const char* mode, bool) {
    if (strcmp(mode,"watch") || !console_desktop()) return false;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    p = new(std::nothrow) Impl;
    if (p && menu.supported && !wall) p->picture=&menu;
    return p != nullptr;
}
bool Platform::prompt(const Source& c) {
    if (p->thread || !p->dxgi.pin_primary() || !console_desktop()) return false;
    p->source = c;
    p->sound=sound.allow;
    p->files=files;
    p->ready = CreateEventW(nullptr,TRUE,FALSE,nullptr);
    p->shown = CreateEventW(nullptr,TRUE,FALSE,nullptr);
    if (!p->ready || !p->shown) return false;
    p->thread = CreateThread(nullptr,0,Impl::worker,p,0,nullptr);
    return p->thread && WaitForSingleObject(p->ready,2000) == WAIT_OBJECT_0 && !p->stopped();
}
Decision Platform::decision() const {
    if (p && p->sound) p->audio_state.store(unsigned(sound.live)+2*unsigned(sound.available)+4*unsigned(sound.fault));
    auto last = p->pulse.load();
    return last && GetTickCount64()-last > 600 ? Decision::stop : p->action.load();
}
bool Platform::indicate() {
    if (decision() != Decision::allow_view && decision() != Decision::allow_control) return false;
    p->requested.store(true);
    return WaitForSingleObject(p->shown,1000) == WAIT_OBJECT_0 && visible();
}
bool Platform::visible() const {
    auto d = decision();
    return p->showing.load() && (d == Decision::allow_view || d == Decision::allow_control);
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
    const auto result=p->dxgi.acquire(img);
    pointer=p->dxgi.pointer;
    return result;
}
bool Platform::release() { return p->dxgi.release(); }
void Platform::refresh() { p->dxgi.invalidate(); }
void Platform::capture_close() { p->dxgi.close(); }

namespace {
bool emit(Event e, unsigned width, unsigned height, bool cleanup) {
    INPUT in[4]{};
    unsigned n = 0;
    auto mouse = [&](DWORD flags) -> MOUSEINPUT& {
        auto& i = in[n++];
        i.type = INPUT_MOUSE;
        i.mi.dwFlags = flags;
        return i.mi;
    };
    auto key = [&](unsigned vk, unsigned scan, DWORD flags) {
        auto& i = in[n++];
        i.type = INPUT_KEYBOARD;
        i.ki.wVk = WORD(vk);
        i.ki.wScan = WORD(scan);
        i.ki.dwFlags = flags;
    };
    if (e.key == unicode_text) {
        auto unit = [&](unsigned u) {
            key(0,u,KEYEVENTF_UNICODE);
            key(0,u,KEYEVENTF_UNICODE|KEYEVENTF_KEYUP);
        };
        if (e.value < 65536) unit(e.value);
        else {
            unsigned v = e.value-65536;
            unit(0xd800+(v>>10));
            unit(0xdc00+(v&1023));
        }
    } else if (keyboard(e.key)) {
        if (e.down && (GetAsyncKeyState(int(e.key))&0x8000)) return false;
        const bool ext = (e.key >= VK_PRIOR && e.key <= VK_DOWN) ||
                         e.key == VK_INSERT || e.key == VK_DELETE;
        key(e.key,MapVirtualKeyW(e.key,MAPVK_VK_TO_VSC),
            (ext ? KEYEVENTF_EXTENDEDKEY : 0) | (e.down ? 0 : KEYEVENTF_KEYUP));
    } else {
        if (!cleanup && e.relative) {
            // Do not warp to an absolute position before firing a button.
            // Keep the same local UI protection as for absolute input.
            POINT pt{};
            if (!GetCursorPos(&pt)) return false;
            DWORD pid=0;
            GetWindowThreadProcessId(WindowFromPoint(pt),&pid);
            const bool outside=pt.x<0 || pt.y<0 || pt.x>=LONG(width) || pt.y>=LONG(height);
            if ((outside || pid==GetCurrentProcessId()) && e.key!=move &&
                (e.down || e.key==wheel || e.key==horizontal)) return false;
            if (e.key==move) {
                auto& m=mouse(MOUSEEVENTF_MOVE|MOUSEEVENTF_MOVE_NOCOALESCE);
                m.dx=e.dx();
                m.dy=e.dy();
            }
        } else if (!cleanup) {
            int w = GetSystemMetrics(SM_CXVIRTUALSCREEN), h = GetSystemMetrics(SM_CYVIRTUALSCREEN);
            int x = int(pixel(e.point.x,width)), y = int(pixel(e.point.y,height));
            int vx = x-GetSystemMetrics(SM_XVIRTUALSCREEN), vy = y-GetSystemMetrics(SM_YVIRTUALSCREEN);
            if (vx < 0 || vy < 0 || vx >= w || vy >= h) return false;
            DWORD pid = 0;
            GetWindowThreadProcessId(WindowFromPoint({x,y}),&pid);
            if (pid == GetCurrentProcessId()) {
                // Do not let the peer aim at the local stop/approval surface.
                if (e.key == move || e.key == wheel || e.key == horizontal) return true;
                if (e.down) return false;
            } else {
                auto& m = mouse(MOUSEEVENTF_MOVE|MOUSEEVENTF_ABSOLUTE|MOUSEEVENTF_VIRTUALDESK);
                m.dx = LONG(normalize(unsigned(vx),unsigned(w)));
                m.dy = LONG(normalize(unsigned(vy),unsigned(h)));
            }
        }
        if (e.key == wheel || e.key == horizontal)
            mouse(e.key == wheel ? MOUSEEVENTF_WHEEL : MOUSEEVENTF_HWHEEL).mouseData =
                DWORD(e.down ? int(e.value) : -int(e.value));
        else if (e.key != move) {
            if (e.key == left_button) mouse(e.down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP);
            else if (e.key == right_button) mouse(e.down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP);
            else if (e.key == middle_button) mouse(e.down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP);
            else return false;
        }
    }
    if (!n) return false;
    UINT sent = SendInput(n,in,sizeof(INPUT));
    if (sent < n && (sent&1) && e.key == unicode_text) SendInput(1,in+sent,sizeof(INPUT));
    return sent == n;
}
}
bool Platform::release_inputs() {
    return p->released = p->held.clear([](Event e){ return emit(e,0,0,true); });
}
bool Platform::current_layout(unsigned w, unsigned h) {
    if (!p->dxgi.still_primary()) { p->halt(); return false; }
    if (!p->layout_changed.load() && GetSystemMetrics(SM_CXSCREEN) == int(w) &&
        GetSystemMetrics(SM_CYSCREEN) == int(h)) return true;
    p->layout_changed.store(true);
    return false;
}
bool Platform::inject(Event e, unsigned w, unsigned h) {
    if (!visible() || decision() != Decision::allow_control || !console_desktop()) return false;
    if (e.key == release_all) return release_inputs();
    if (p->layout_changed.load()) return false;
    return p->held.apply(e,[=](Event event){ return emit(event,w,h,false); });
}

bool Platform::show(Notice status) {
    if (!p->preview) {
        WNDCLASSW wc{};
        wc.lpfnWndProc = Impl::preview_proc;
        wc.hInstance = GetModuleHandleW(nullptr);
        wc.hCursor = LoadCursorW(nullptr,MAKEINTRESOURCEW(32512));
        wc.lpszClassName = L"Odesk05AView";
        if (!RegisterClassW(&wc)) return false;
        p->preview = CreateWindowW(wc.lpszClassName,L"Odesk · 仅观看",WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN,
            CW_USEDEFAULT,CW_USEDEFAULT,800,500,nullptr,nullptr,wc.hInstance,p);
        if (!p->preview) { UnregisterClassW(wc.lpszClassName,wc.hInstance); return false; }
        SetWindowDisplayAffinity(p->preview,WDA_EXCLUDEFROMCAPTURE);
        ShowWindow(p->preview,SW_SHOWNOACTIVATE);
    }
    switch (status) {
        case Notice::live: case Notice::view_only: p->message = nullptr; return true;
        case Notice::approval: p->message = L"等待对方确认，按 Esc 取消"; break;
        case Notice::first: p->message = L"已获准，正在等待画面，按 Esc 取消"; break;
        case Notice::refreshing: p->message = L"正在重新获取画面，按 Esc 取消"; break;
        case Notice::silent: p->message = L"正在等待远端设备响应，按 Esc 取消"; break;
        case Notice::first_timeout: p->message = L"等待画面超时，请重新连接"; break;
        case Notice::rejected: p->message = L"本次连接未获批准"; break;
        case Notice::stopped: p->message = L"对方已结束共享"; break;
        case Notice::offline: p->message = L"对方未响应，请重新连接"; break;
        case Notice::expired: p->message = L"本次连接已超时"; break;
        case Notice::media_error: p->message = L"画面恢复失败，请重新连接"; break;
        case Notice::incompatible: p->message = L"双方没有可用的画面格式，请选择自动后重试"; break;
        default: p->message = L"连接已断开，请检查网络后重新连接"; break;
    }
    if (p->renderer) ShowWindow(p->renderer->child,SW_HIDE);
    p->position_pointer({});
    InvalidateRect(p->preview,nullptr,FALSE);
    return UpdateWindow(p->preview) && p->drawing;
}
bool Platform::display(const Picture& pic) {
    if (!p->preview || IsIconic(p->preview) || !pic.y || !pic.u || !pic.v ||
        !events.width || !events.height || pic.width<events.width || pic.height<events.height ||
        pic.width-events.width>1 || pic.height-events.height>1 ||
        ((pic.width|pic.height)&1) || pic.stride<pic.width || pic.chroma<pic.width/2) return false;
    if (p->rebind || p->visible_w!=events.width || p->visible_h!=events.height) {
        p->reset_renderer();
        p->rebind=false;
        p->visible_w=events.width;
        p->visible_h=events.height;
        p->next_title=0;
    }
    if (!p->software) {
        if (!p->renderer) {
            p->renderer=new(std::nothrow) Presenter;
            if (p->renderer && !p->renderer->open(p->preview,pic,p->visible_w,p->visible_h,refresh_hz))
                p->reset_renderer();
        }
        if (p->renderer && p->renderer->draw(p->preview,pic)) {
            if (p->message) { p->message=nullptr; InvalidateRect(p->preview,nullptr,FALSE); }
            return true;
        }
        p->reset_renderer();
        p->software=true;
        fprintf(stderr,"09C DXGI presentation unavailable, using GDI\n");
    }
    if (!p->rgb || p->width != pic.width || p->height != pic.height) {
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
    p->message = nullptr;
    p->painted = false;
    InvalidateRect(p->preview,nullptr,FALSE);
    return !IsIconic(p->preview) && UpdateWindow(p->preview) && p->drawing && p->painted &&
           GdiFlush() && SUCCEEDED(DwmFlush()) && !IsIconic(p->preview);
}
bool Platform::watching() {
    MSG msg{};
    while (PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)) {
        if (msg.message == WM_QUIT) return false;
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    if (!p->preview) return false;
    foreground=GetForegroundWindow()==p->preview;
    RECT r{};
    DWORD cloaked=0;
    events.hidden=IsIconic(p->preview) || !IsWindowVisible(p->preview) ||
        !GetClientRect(p->preview,&r) || r.right<2 || r.bottom<2 ||
        (SUCCEEDED(DwmGetWindowAttribute(p->preview,DWMWA_CLOAKED,&cloaked,sizeof(cloaked))) && cloaked);
    const auto now=GetTickCount64();
    const auto screen=MonitorFromWindow(p->preview,MONITOR_DEFAULTTONEAREST);
    if (!events.hidden && (p->resample || now>=p->next_display)) {
        if (auto value=GetDpiForWindow(p->preview)) dpi=value;
        MONITORINFOEXW info{};
        info.cbSize=sizeof(info);
        DEVMODEW mode{};
        mode.dmSize=sizeof(mode);
        unsigned hz=60;
        if (GetMonitorInfoW(screen,&info) && EnumDisplaySettingsW(info.szDevice,ENUM_CURRENT_SETTINGS,&mode)
            && mode.dmDisplayFrequency>=10 && mode.dmDisplayFrequency<=500) hz=mode.dmDisplayFrequency;
        if (monitor!=uintptr_t(screen) || refresh_hz!=hz) {
            monitor=uintptr_t(screen); refresh_hz=hz;
            p->rebind=true;
            p->software=false;
            p->next_title=0;
        }
        p->next_display=now+1000;
        p->resample=false;
    }
    p->position_pointer(events.hidden ? Pointer{} : pointer);
    if (now>=p->next_title) {
        wchar_t text[160]{};
        if (p->details && measured)
            swprintf(text,160,L"Odesk · 仅观看   %u × %u   %u Hz   解码 %u fps   呈现 %u fps   %ls",
                     p->visible_w,p->visible_h,refresh_hz,decoded_fps,presented_fps,p->software?L"GDI":L"DXGI");
        else if (p->picture && events.width) {
            char info[256]{};
            menu.describe(info,measured,presented_fps);
            wchar_t label[128]{};
            MultiByteToWideChar(CP_UTF8,0,info,-1,label,128);
            swprintf(text,160,L"仅观看 %ls   1 普通  2 性能  3 游戏  %ls%ls F3 状态 F11 全屏",
                label,menu.state==Pending::unknown?L"F2 核实 ":L"",
                menu.persistent?(menu.remember?L"F4 将记住 F6 清除":L"F4 记住下次选择 F6 清除"):L"");
        }
        else swprintf(text,160,L"Odesk · 仅观看    F3 状态    F11 全屏    Esc %ls",p->fullscreen?L"退出全屏":L"断开");
        SetWindowTextW(p->preview,text);
        p->next_title=now+500;
    }
    return p->drawing;
}
void Platform::close_view() {
    if (p->preview) p->position_pointer({});
    p->marker=nullptr;
    p->reset_renderer();
    if (p->preview) {
        DestroyWindow(p->preview);
        p->preview = nullptr;
        UnregisterClassW(L"Odesk05AView",GetModuleHandleW(nullptr));
    }
    free(p->rgb);
    p->rgb = nullptr;
}
bool Platform::clean() const {
    return p->released && !p->thread && !p->ready && !p->shown && !p->panel && !p->preview &&
           !p->renderer && !p->rgb && p->dxgi.idle();
}
} // namespace odesk::screen
