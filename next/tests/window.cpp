// No desktop capture, approval or OS input injection. Only our own HWND receives messages.
#include "adapters/screen/platform.hpp"
#include <stdio.h>
#include <string.h>
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
using namespace odesk::screen;
#define CHECK(expr) do { if (!(expr)) { fprintf(stderr,"09C window line %d\n",__LINE__); return 1; } } while(0)
int main() {
    Platform view;
    view.menu.supported=view.menu.persistent=true;
    if (!view.init("watch",false)) {
        puts("09C window SKIP: no interactive console");
        return 0;
    }
    CHECK(view.show(Notice::first) && view.watching());
    HWND hwnd=FindWindowExW(nullptr,nullptr,L"Odesk05AView",nullptr);
    while (hwnd && GetWindowThreadProcessId(hwnd,nullptr)!=GetCurrentThreadId())
        hwnd=FindWindowExW(nullptr,hwnd,L"Odesk05AView",nullptr);
    CHECK(hwnd && !view.events.allowed() && !view.events.hidden && view.monitor);
    static uint8_t pixels[1920*1080*3/2];
    memset(pixels,128,sizeof(pixels));
    for (unsigned i=0;i<4;++i) {
        unsigned w=i==0?1280:i==1?1920:640,h=w*9/16;
        memset(pixels,128,w*h*3/2);
        memset(pixels,i%2?60:180,w*h/2);
        view.events.configure(false,w,h-(i==2));
        CHECK(view.display({pixels,pixels+w*h,pixels+5*w*h/4,w,h,w,w/2}));
        CHECK(view.show(Notice::live));
        if (i==1) {
            ShowWindow(hwnd,SW_SHOWMINNOACTIVE);
            CHECK(view.watching() && view.events.hidden);
            CHECK(view.show(Notice::refreshing));
            ShowWindow(hwnd,SW_SHOWNOACTIVATE);
            CHECK(view.watching() && !view.events.hidden);
        }
    }
    view.pointer={Pointer::separate,32768,32768};
    CHECK(view.watching());
    HWND marker=GetTopWindow(hwnd);
    RECT dot{};
    CHECK(marker && IsWindowVisible(marker) && GetWindowRect(marker,&dot) && dot.right-dot.left==11);
    view.pointer={Pointer::embedded};
    CHECK(view.watching() && !IsWindowVisible(marker));
    view.pointer={};
    CHECK(view.watching() && !IsWindowVisible(marker));
    view.measured=true;
    SendMessageW(hwnd,WM_KEYDOWN,VK_F4,0);
    SendMessageW(hwnd,WM_KEYDOWN,'2',0);
    CHECK(view.menu.remember && view.menu.change && view.menu.selected==Scene::performance);
    SendMessageW(hwnd,WM_KEYDOWN,VK_F6,0);
    CHECK(view.menu.clear);
    view.decoded_fps=30;
    view.presented_fps=29;
    SendMessageW(hwnd,WM_KEYDOWN,VK_F3,0);
    CHECK(view.watching());
    wchar_t name[200]{};
    CHECK(GetWindowTextW(hwnd,name,200) && wcsstr(name,L"29 fps"));
    printf("09C native window %s %u Hz\n",wcsstr(name,L"DXGI")?"DXGI":"GDI",view.refresh_hz);
    SendMessageW(hwnd,WM_KEYDOWN,VK_F11,0);
    CHECK(view.watching() && !(GetWindowLongPtrW(hwnd,GWL_STYLE)&WS_CAPTION));
    SendMessageW(hwnd,WM_KEYDOWN,VK_ESCAPE,0);
    CHECK(view.watching() && (GetWindowLongPtrW(hwnd,GWL_STYLE)&WS_CAPTION));
    SendMessageW(hwnd,WM_CLOSE,0,0);
    CHECK(!view.watching());
    view.close_view();
    CHECK(view.clean() && !IsWindow(hwnd));
    puts("09C window resize, crop, minimize, fullscreen, stats and cleanup passed");
}
