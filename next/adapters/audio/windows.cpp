// Windows host. Poll shared-mode WASAPI without waiting on the screen loop.
#define NOMINMAX
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <endpointvolume.h>
#include <initguid.h>
#include <functiondiscoverykeys_devpkey.h>
#include <ksmedia.h>
#include <new>
#include "adapters/audio/device.hpp"

namespace odesk::audio {
namespace {
template<class T> struct Ref {
    T* v=nullptr;
    void clear() { if (v) v->Release(); v=nullptr; }
    ~Ref() { clear(); }
    T* operator->() const { return v; }
    Ref()=default;
    Ref(const Ref&)=delete;
};
bool same(IMMDevice* a,IMMDevice* b) {
    LPWSTR x=nullptr,y=nullptr;
    bool ok=a && b && SUCCEEDED(a->GetId(&x)) && SUCCEEDED(b->GetId(&y)) && !wcscmp(x,y);
    CoTaskMemFree(x); CoTaskMemFree(y);
    return ok;
}
bool cable(IMMDevice* d) {
    Ref<IPropertyStore> props;
    PROPVARIANT name{};
    if (FAILED(d->OpenPropertyStore(STGM_READ,&props.v)) ||
        FAILED(props->GetValue(PKEY_Device_FriendlyName,&name))) return false;
    bool yes=name.vt==VT_LPWSTR && name.pwszVal &&
        (!wcscmp(name.pwszVal,L"CABLE Input (VB-Audio Virtual Cable)") ||
         !wcscmp(name.pwszVal,L"CABLE Input"));
    PropVariantClear(&name);
    return yes;
}
struct Mute {
    Ref<IMMDevice> endpoint;
    Ref<IAudioEndpointVolume> volume;
    bool restore=false;
    HANDLE lock=nullptr;
    ~Mute() { close(); }
    void close() {
        if (volume.v && restore && FAILED(volume->SetMute(FALSE,nullptr)))
            OutputDebugStringW(L"Odesk: unable to restore playback mute");
        restore=false;
        volume.clear();
        if (lock) CloseHandle(lock);
        lock=nullptr;
        endpoint.clear();
    }
    bool bind(IMMDevice* dev) {
        if (same(dev,endpoint.v)) return muted();
        close();
        if (!dev || cable(dev)) return false;
        lock=CreateMutexW(nullptr,FALSE,L"Local\\Odesk12APlaybackMute");
        if (!lock || GetLastError()==ERROR_ALREADY_EXISTS) { close(); return false; }
        BOOL value=FALSE;
        if (FAILED(dev->Activate(__uuidof(IAudioEndpointVolume),CLSCTX_ALL,nullptr,(void**)&volume.v))
            || FAILED(volume->GetMute(&value))) { close(); return false; }
        restore=!value;
        if (!muted()) { close(); return false; }
        dev->AddRef(); endpoint.v=dev;
        return true;
    }
    bool muted() {
        BOOL value=FALSE;
        return volume.v && SUCCEEDED(volume->GetMute(&value)) &&
            (value || SUCCEEDED(volume->SetMute(TRUE,nullptr)));
    }
};
struct Pipe {
    Ref<IMMDevice> endpoint;
    Ref<IAudioClient> client;
    Ref<IAudioCaptureClient> input;
    Ref<IAudioRenderClient> output;
    UINT32 capacity=0;
    unsigned channels=0,rate=0,phase=0,used=0;
    float stash[4*samples]{};
    ~Pipe() { close(); }
    void close() {
        if (client.v) client->Stop();
        input.clear(); output.clear(); client.clear(); endpoint.clear();
        phase=used=0;
    }
    bool start(IMMDevice* dev,bool capture) {
        dev->AddRef(); endpoint.v=dev;
        if (FAILED(dev->Activate(__uuidof(IAudioClient),CLSCTX_ALL,nullptr,(void**)&client.v))) return false;
        WAVEFORMATEX* f=nullptr;
        if (FAILED(client->GetMixFormat(&f))) return false;
        channels=f->nChannels; rate=f->nSamplesPerSec;
        const bool floating=f->wBitsPerSample==32 && (f->wFormatTag==WAVE_FORMAT_IEEE_FLOAT ||
            (f->wFormatTag==WAVE_FORMAT_EXTENSIBLE && f->cbSize>=22 &&
             reinterpret_cast<WAVEFORMATEXTENSIBLE*>(f)->SubFormat==KSDATAFORMAT_SUBTYPE_IEEE_FLOAT));
        const bool valid=floating && (channels==1 || channels==2 ||
            (capture && (channels==6 || channels==8))) && (rate==44100 || rate==48000 || rate==96000);
        bool ok=valid && SUCCEEDED(client->Initialize(AUDCLNT_SHAREMODE_SHARED,
            capture?AUDCLNT_STREAMFLAGS_LOOPBACK:0,800000,0,f,nullptr));
        CoTaskMemFree(f);
        if (!ok || FAILED(client->GetBufferSize(&capacity))) return false;
        if (capture) {
            if (FAILED(client->GetService(IID_PPV_ARGS(&input.v)))) return false;
        } else if (FAILED(client->GetService(IID_PPV_ARGS(&output.v)))) return false;
        return SUCCEEDED(client->Start());
    }
    bool read(Block& block) {
        if (!input.v) return false;
        for (int i=0;i<10;++i) {
            BYTE* bytes=nullptr;
            UINT32 count=0;
            DWORD flags=0;
            HRESULT hr=input->GetBuffer(&bytes,&count,&flags,nullptr,nullptr);
            if (hr==AUDCLNT_S_BUFFER_EMPTY) break;
            if (FAILED(hr)) { close(); return false; }
            if (flags&AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY) used=phase=0;
            for (UINT32 j=0;j<count;++j) {
                phase+=48000;
                while (phase>=rate) {
                    phase-=rate;
                    if (used==2*samples) {
                        memmove(stash,stash+samples*2,sizeof(stash)/2);
                        used=samples;
                    }
                    auto dst=stash+2*used++;
                    if (flags&AUDCLNT_BUFFERFLAGS_SILENT) dst[0]=dst[1]=0;
                    else mix(reinterpret_cast<float*>(bytes)+j*channels,channels,dst);
                }
            }
            if (FAILED(input->ReleaseBuffer(count))) { close(); return false; }
        }
        if (used<samples) return false;
        block.channels=channels==1?1:2;
        if (channels==1) for (unsigned i=0;i<samples;++i) block.pcm[i]=stash[i*2];
        else memcpy(block.pcm,stash,sizeof(block.pcm));
        used-=samples;
        memmove(stash,stash+2*samples,used*2*sizeof(float));
        return true;
    }
};
} // namespace

struct Device::Impl {
    bool init=SUCCEEDED(CoInitializeEx(nullptr,COINIT_MULTITHREADED));
    Ref<IMMDeviceEnumerator> devices;
    Pipe source,sink;
    Mute mute;
    uint64_t check=0, volume_check=0;
    unsigned previous=0;
    ~Impl() {
        source.close(); sink.close(); mute.close(); devices.clear();
        if (init) CoUninitialize();
    }
    bool connect(unsigned wanted,Choices& c) {
        if (!devices.v && FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator),nullptr,
            CLSCTX_ALL,IID_PPV_ARGS(&devices.v)))) return false;
        Ref<IMMDevice> current;
        devices->GetDefaultAudioEndpoint(eRender,eConsole,&current.v);
        if ((wanted&quiet) && !mute.bind(current.v)) {
            source.close(); c.fault=Fault::mute;
        } else if (wanted&send) {
            if (!same(current.v,source.endpoint.v)) {
                source.close();
                if (!current.v || cable(current.v) || !source.start(current.v,true)) {
                    source.close();
                    c.fault=Fault::unavailable;
                }
            }
        }
        if (wanted&receive) {
            DWORD state=0;
            if (sink.endpoint.v && (FAILED(sink.endpoint->GetState(&state)) ||
                state!=DEVICE_STATE_ACTIVE || same(sink.endpoint.v,current.v))) sink.close();
            if (!sink.output.v) {
                Ref<IMMDeviceCollection> list;
                UINT n=0;
                if (SUCCEEDED(devices->EnumAudioEndpoints(eRender,DEVICE_STATE_ACTIVE,&list.v)))
                    list->GetCount(&n);
                for (UINT i=0;i<n && !sink.output.v;++i) {
                    Ref<IMMDevice> d;
                    if (SUCCEEDED(list->Item(i,&d.v)) && cable(d.v) && !same(d.v,current.v) &&
                        !sink.start(d.v,false)) sink.close();
                }
                if (!sink.output.v) c.fault=Fault::cable;
            }
        }
        return true;
    }
};
Device::~Device() { close(); }
void Device::close() { delete p; p=nullptr; }
unsigned Device::configure(bool host,unsigned wanted,Choices& c,uint64_t now) {
    if (!host || !wanted) { close(); return 0; }
    if (!p) p=new(std::nothrow) Impl;
    if (!p) return 0;
    if (!(wanted&quiet)) p->mute.close();
    if (!(wanted&send)) p->source.close();
    if (!(wanted&receive)) p->sink.close();
    if (p->previous!=wanted || now>=p->check) {
        p->previous=wanted; p->check=now+500;
        c.fault=Fault::none;
        if (!p->connect(wanted,c)) c.fault=Fault::unavailable;
    }
    c.channels=p->source.channels==1?1:2;
    if (p->mute.volume.v && now>=p->volume_check) {
        p->volume_check=now+20;
        if (!p->mute.muted()) { c.fault=Fault::mute; p->source.close(); }
    }
    return (p->source.input.v?send:0u)|(p->sink.output.v?receive:0u);
}
bool Device::capture(Block& b) { return p && p->source.read(b); }
bool Device::render(const Block& b) {
    if (!p || !p->sink.output.v || b.channels!=1) return false;
    auto& s=p->sink;
    BYTE* bytes=nullptr;
    UINT32 used=0,count=s.rate/50;
    if (FAILED(s.client->GetCurrentPadding(&used))) { s.close(); return false; }
    if (used+count>s.capacity || used>count*2) return false;
    if (FAILED(s.output->GetBuffer(count,&bytes))) { s.close(); return false; }
    for (unsigned i=0;i<count;++i)
        for (unsigned j=0;j<s.channels;++j)
            reinterpret_cast<float*>(bytes)[i*s.channels+j]=b.pcm[i*samples/count];
    if (SUCCEEDED(s.output->ReleaseBuffer(count,0))) return true;
    s.close(); return false;
}
} // namespace odesk::audio
