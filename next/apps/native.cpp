#include "adapters/webrtc/runtime.h"
#include "desktop/view.hpp"
#include <stdio.h>

int main() {
    for (int i = 0; i < 2; ++i) {
        if (!odesk_rtc_acquire()) return 1;
        if (odesk_rtc_acquire()) return 2;
        if (!odesk_rtc_release()) return 3;
        if (odesk_rtc_release()) return 4;
    }
    printf("Odesk 1.0 dev | desktop | %s | libwebrtc runtime released twice\n",
           odesk::describe({}));
    return 0;
}
