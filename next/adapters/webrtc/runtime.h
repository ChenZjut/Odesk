#pragma once

#ifdef __cplusplus
extern "C" {
#endif
// Dedicated smoke process. Acquire and release must occur on the same thread.
int odesk_rtc_acquire(void);
int odesk_rtc_release(void);
#ifdef __cplusplus
}
#endif
