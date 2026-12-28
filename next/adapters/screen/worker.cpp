#include "adapters/screen/worker.hpp"
#include "adapters/screen/media_clock.hpp"
#include <string.h>
#include <stdio.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>
#else
#include <unistd.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <signal.h>
#include <spawn.h>
#include <poll.h>
#include <errno.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif
extern char** environ;
#endif

namespace odesk::video {
struct Worker::Impl {
    TextureRef local{};
    uint64_t remote=0;
#ifdef _WIN32
    HANDLE process{}, map{}, request{}, reply{}, parent{};
    uint8_t* page{};
    ~Impl() {
        if (process) {
            if (page) { memset(page,0,sizeof(Job)); SetEvent(request); }
            if (WaitForSingleObject(process,80)!=WAIT_OBJECT_0) {
                TerminateProcess(process,1);
                WaitForSingleObject(process,80);
            }
            CloseHandle(process);
        }
        if (page) UnmapViewOfFile(page);
        if (map) CloseHandle(map);
        if (request) CloseHandle(request);
        if (reply) CloseHandle(reply);
        if (parent) CloseHandle(parent);
    }
    bool start() {
        wchar_t path[1024]{},cmd[1100]{};
        const DWORD n=GetModuleFileNameW(nullptr,path,1000);
        if (!n || n>=1000) return false;
        auto* slash=wcsrchr(path,L'\\');
        if (!slash) return false;
        memcpy(slash+1,L"codec_worker.exe",sizeof(L"codec_worker.exe"));
        SECURITY_ATTRIBUTES attr{sizeof(attr),nullptr,TRUE};
        map=CreateFileMappingW(INVALID_HANDLE_VALUE,&attr,PAGE_READWRITE,0,sizeof(Job)+max_raw,nullptr);
        request=CreateEventW(&attr,FALSE,FALSE,nullptr);
        reply=CreateEventW(&attr,FALSE,FALSE,nullptr);
        if (!map || !request || !reply) return false;
        page=static_cast<uint8_t*>(MapViewOfFile(map,FILE_MAP_ALL_ACCESS,0,0,0));
        if (!page) return false;
        if (!DuplicateHandle(GetCurrentProcess(),GetCurrentProcess(),GetCurrentProcess(),
                             &parent,SYNCHRONIZE,TRUE,0)) return false;
        HANDLE pass[]{map,request,reply,parent};
        STARTUPINFOEXW si{};
        si.StartupInfo.cb=sizeof(si);
        SIZE_T size=0;
        InitializeProcThreadAttributeList(nullptr,1,0,&size);
        auto list=static_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(HeapAlloc(GetProcessHeap(),0,size));
        if (!list) return false;
        PROCESS_INFORMATION pi{};
        if (InitializeProcThreadAttributeList(list,1,0,&size)) {
            si.lpAttributeList=list;
            if (UpdateProcThreadAttribute(list,0,PROC_THREAD_ATTRIBUTE_HANDLE_LIST,pass,sizeof(pass),nullptr,nullptr)) {
                swprintf(cmd,1100,L"\"%ls\" serve %llu %llu %llu %llu",path,
                    (unsigned long long)map,(unsigned long long)request,(unsigned long long)reply,
                    (unsigned long long)parent);
                if (CreateProcessW(path,cmd,nullptr,nullptr,TRUE,CREATE_NO_WINDOW|EXTENDED_STARTUPINFO_PRESENT,
                                   nullptr,nullptr,&si.StartupInfo,&pi)) {
                    process=pi.hProcess;
                    CloseHandle(pi.hThread);
                }
            }
            DeleteProcThreadAttributeList(list);
        }
        HeapFree(GetProcessHeap(),0,list);
        return process!=nullptr;
    }
    bool exchange(Job& j,const uint8_t* src,uint8_t* dst,unsigned timeout) {
        Job wire=j;
        if (j.texture.handle) {
            if (!remote) {
                HANDLE duplicate=nullptr;
                if (!DuplicateHandle(GetCurrentProcess(),reinterpret_cast<HANDLE>(j.texture.handle),
                                     process,&duplicate,0,FALSE,DUPLICATE_SAME_ACCESS)) return false;
                remote=uintptr_t(duplicate);
                local=j.texture;
            }
            if (local.handle!=j.texture.handle || local.low!=j.texture.low || local.high!=j.texture.high)
                return false;
            wire.texture.handle=remote;
        } else if (remote) return false;
        memcpy(page,&wire,sizeof(wire));
        if (j.size) memcpy(page+sizeof(j),src,j.size);
        HANDLE wait[]{reply,process};
        if (!SetEvent(request) || WaitForMultipleObjects(2,wait,FALSE,timeout)!=WAIT_OBJECT_0) return false;
        Job result{};
        memcpy(&result,page,sizeof(result));
        if (!result.size || result.key>1 || (j.encode ? result.size>max_au : result.size!=j.raw())) return false;
        if (dst) memcpy(dst,page+sizeof(j),result.size);
        j.size=result.size; j.key=result.key;
        return true;
    }
#else
    int fd=-1;
    pid_t pid=-1;
    ~Impl() {
        if (fd>=0) close(fd);
        if (pid>0) {
            if (waitpid(pid,nullptr,WNOHANG)==0) kill(pid,SIGKILL);
            while (waitpid(pid,nullptr,0)<0 && errno==EINTR) {}
        }
    }
    bool start() {
        char path[4096]{};
#ifdef __APPLE__
        uint32_t n=sizeof(path)-32;
        if (_NSGetExecutablePath(path,&n)) return false;
#else
        const auto n=readlink("/proc/self/exe",path,sizeof(path)-32);
        if (n<=0 || size_t(n)>=sizeof(path)-32) return false;
#endif
        auto* slash=strrchr(path,'/');
        if (!slash || strlen(path)>sizeof(path)-32) return false;
        memcpy(slash+1,"codec_worker",sizeof("codec_worker"));
        int pair[2];
        if (socketpair(AF_UNIX,SOCK_STREAM,0,pair)) return false;
        fd=pair[0];
#ifdef __APPLE__
        int one=1;
        if (setsockopt(fd,SOL_SOCKET,SO_NOSIGPIPE,&one,sizeof(one))) { close(pair[1]); return false; }
#endif
        posix_spawn_file_actions_t a;
        if (posix_spawn_file_actions_init(&a)) { close(pair[1]); return false; }
        char arg[]="serve";
        char* argv[]{path,arg,nullptr};
        pid_t child=-1;
        const bool ok=pair[0]>2 && pair[1]>2 &&
            !posix_spawn_file_actions_addclose(&a,fd) &&
            !posix_spawn_file_actions_adddup2(&a,pair[1],0) &&
            !posix_spawn_file_actions_adddup2(&a,pair[1],1) &&
            !posix_spawn_file_actions_addclose(&a,pair[1]) &&
            !posix_spawn(&child,path,&a,nullptr,argv,environ);
        if (ok) pid=child;
        posix_spawn_file_actions_destroy(&a);
        close(pair[1]);
        return ok;
    }
    bool transfer(bool write, void* data,unsigned bytes,uint64_t end) {
        auto* p=static_cast<uint8_t*>(data);
        while (bytes) {
            const auto now=screen::media_now();
            pollfd f{fd,short(write ? POLLOUT : POLLIN),0};
            if (now>=end || poll(&f,1,int(end-now))<=0) return false;
            int flags=MSG_DONTWAIT;
#ifdef MSG_NOSIGNAL
            flags |= MSG_NOSIGNAL;
#endif
            const auto n=write ? send(fd,p,bytes,flags) : recv(fd,p,bytes,MSG_DONTWAIT);
            if (n<0 && (errno==EAGAIN || errno==EINTR)) continue;
            if (n<=0) return false;
            bytes-=unsigned(n); p+=n;
        }
        return true;
    }
    bool exchange(Job& j,const uint8_t* src,uint8_t* dst,unsigned timeout) {
        const auto end=screen::media_now()+timeout;
        Job r{};
        if (!transfer(true,&j,sizeof(j),end) || !transfer(true,const_cast<uint8_t*>(src),j.size,end) ||
            !transfer(false,&r,sizeof(r),end) || !r.size || r.key>1 ||
            (j.encode ? r.size>max_au : r.size!=j.raw())) return false;
        j.size=r.size; j.key=r.key;
        return transfer(false,dst,j.size,end);
    }
#endif
};
Worker::~Worker() { stop(); }
void Worker::stop() { delete impl; impl=nullptr; }
const uint8_t* Worker::borrowed() const {
#ifdef _WIN32
    return impl ? impl->page+sizeof(Job) : nullptr;
#else
    return nullptr;
#endif
}
bool Worker::process(Job& j,const uint8_t* src,uint8_t* dst) {
    if (!j.valid() || (!src && !j.texture.handle) || (j.encode && !dst)) return false;
#ifndef _WIN32
    if (!dst || j.texture.handle) return false;
#endif
    const bool first=!impl;
    if (first) impl=new Impl;
    if ((!first || impl->start()) && impl->exchange(j,src,dst,first ? 1800 : 250)) return true;
    stop();
    return false;
}
} // namespace odesk::video
