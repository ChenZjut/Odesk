/*
 * @Author: DI JUNKUN
 * @Date: 2026-03-20
 * Copyright (c) 2026 by DI JUNKUN, All Rights Reserved.
 */

#ifndef _WGC_PLUGIN_API_H_
#define _WGC_PLUGIN_API_H_

#include "screen_capturer.h"

namespace odesk {
class ScreenCapturer;
}

#if defined(_WIN32) && defined(ODESK_WGC_PLUGIN_BUILD)
#define ODESK_WGC_PLUGIN_API __declspec(dllexport)
#else
#define ODESK_WGC_PLUGIN_API
#endif

extern "C" {
using OdeskWgcReadFrameRate = int (*)(const void* context);
ODESK_WGC_PLUGIN_API odesk::ScreenCapturer*
OdeskCreateWgcCapturer();
ODESK_WGC_PLUGIN_API void OdeskDestroyWgcCapturer(
    odesk::ScreenCapturer* capturer);
// Optional extensions; they do not change ScreenCapturer's virtual ABI.
ODESK_WGC_PLUGIN_API odesk::ScreenCapturer*
OdeskCreateWgcCapturerWithFrameRate(OdeskWgcReadFrameRate read_rate,
                                        const void* context);
ODESK_WGC_PLUGIN_API int OdeskSetWgcCursorCapture(
    odesk::ScreenCapturer* capturer, bool enabled);
ODESK_WGC_PLUGIN_API bool OdeskWgcFrameCapturesCursor();
ODESK_WGC_PLUGIN_API bool OdeskWgcFrameIsRepeat();
ODESK_WGC_PLUGIN_API void OdeskSetWgcPointerRefresh(
    odesk::ScreenCapturer* capturer, bool enabled);
}

#endif
