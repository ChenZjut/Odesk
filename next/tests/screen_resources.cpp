// Snapshot only after the native attempt and all its owners have been destroyed.
// This target has no screen capture, keyboard, or mouse API.
#include <stdio.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#define PSAPI_VERSION 2
#include <windows.h>
#include <psapi.h>
#else
#include <fcntl.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach/mach.h>
#endif
#endif

void report_resources() {
    unsigned handles = 0, kib = 0;
#ifdef _WIN32
    DWORD count = 0;
    PROCESS_MEMORY_COUNTERS mem{};
    if (GetProcessHandleCount(GetCurrentProcess(),&count)) handles = count;
    if (GetProcessMemoryInfo(GetCurrentProcess(),&mem,sizeof(mem))) kib = unsigned(mem.WorkingSetSize/1024);
#else
    for (int fd = 0; fd < 4096; ++fd) if (fcntl(fd,F_GETFD) >= 0) ++handles;
#ifdef __APPLE__
    mach_task_basic_info_data_t info{};
    mach_msg_type_number_t words = MACH_TASK_BASIC_INFO_COUNT;
    if (task_info(mach_task_self(),MACH_TASK_BASIC_INFO,reinterpret_cast<task_info_t>(&info),&words) == KERN_SUCCESS)
        kib = unsigned(info.resident_size/1024);
#else
    FILE* stats = fopen("/proc/self/statm","r");
    unsigned long pages = 0, resident = 0;
    if (stats) {
        if (fscanf(stats,"%lu %lu",&pages,&resident) == 2)
            kib = unsigned(resident*sysconf(_SC_PAGESIZE)/1024);
        fclose(stats);
    }
#endif
#endif
    printf("closed %u %u\n",handles,kib);
}
