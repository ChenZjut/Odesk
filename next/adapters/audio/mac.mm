#include "adapters/audio/device.hpp"
#include <AVFoundation/AVFoundation.h>
#include <CoreAudio/CoreAudio.h>
#include <atomic>
#include <memory>
#include <new>

namespace odesk::audio {
namespace {
AudioDeviceID device(AudioObjectPropertySelector selector) {
    AudioObjectPropertyAddress property{selector,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    AudioDeviceID id=0;
    UInt32 size=sizeof(id);
    return AudioObjectGetPropertyData(kAudioObjectSystemObject,&property,0,nullptr,&size,&id)==noErr?id:0;
}
// The tap owns its queue until all callbacks finish. No access to a window,
// transport, or subsequent session from the real-time callback.
struct Buffer {
    float pcm[8*samples]{};
    unsigned phase=0;
    std::atomic<unsigned> read{0},write{0},pending{0};
    std::atomic<bool> overflow{false};
    void push(AVAudioPCMBuffer* block,unsigned hz) {
        auto src=block.floatChannelData;
        if (!src || !src[0]) return;
        unsigned w=write.load(std::memory_order_relaxed);
        const unsigned r=read.load(std::memory_order_acquire);
        for (unsigned i=0;i<block.frameLength;++i) {
            phase+=48000;
            while (phase>=hz) {
                phase-=hz;
                if (w-r>=8*samples) { overflow=true; return; }
                pcm[w++%(8*samples)]=clip(src[0][i]);
            }
        }
        write.store(w,std::memory_order_release);
    }
    bool take(Block& b) {
        auto r=read.load(std::memory_order_relaxed),w=write.load(std::memory_order_acquire);
        if (overflow.exchange(false)) { read=w; return false; }
        if (w-r<samples) return false;
        if (w-r>3*samples) r=w-samples;
        b.channels=1;
        for (unsigned i=0;i<samples;++i) b.pcm[i]=pcm[r++%(8*samples)];
        read.store(r,std::memory_order_release);
        return true;
    }
};
} // namespace
struct Device::Impl {
    AVAudioEngine* engine=nil;
    AVAudioPlayerNode* player=nil;
    AVAudioFormat* format=nil;
    std::shared_ptr<Buffer> data=std::make_shared<Buffer>();
    bool tapped=false;
    unsigned live=0;
    AudioDeviceID output=0;
    uint64_t next=0;
    Choices* policy=nullptr;
    ~Impl() {
        if (tapped) [engine.inputNode removeTapOnBus:0];
        [player stop];
        [engine stop];
    }
    bool start(unsigned mask) {
        engine=[[AVAudioEngine alloc] init];
        NSError* error=nil;
        if (mask&send) {
            // VPIO processes the microphone against the actual local playout
            // reference. Do not silently switch to unprocessed input.
            auto input=engine.inputNode;
            if (!policy->processing_ok([input setVoiceProcessingEnabled:YES error:&error] && [input isVoiceProcessingEnabled]))
                return false;
            auto f=[input outputFormatForBus:0];
            if (!f.channelCount || f.sampleRate<8000 || f.sampleRate>192000 ||
                f.commonFormat!=AVAudioPCMFormatFloat32 || [f isInterleaved]) return false;
            auto queue=data;
            const unsigned hz=unsigned(f.sampleRate);
            [input installTapOnBus:0 bufferSize:960 format:f
                block:^(AVAudioPCMBuffer* b,AVAudioTime*) { queue->push(b,hz); }];
            tapped=true;
        }
        if (mask&receive) {
            player=[[AVAudioPlayerNode alloc] init];
            format=[[AVAudioFormat alloc] initStandardFormatWithSampleRate:48000 channels:2];
            [engine attachNode:player];
            [engine connect:player to:engine.mainMixerNode format:format];
        }
        [engine prepare];
        if (![engine startAndReturnError:&error]) return false;
        if (player) [player play];
        live=mask;
        return true;
    }
};
Device::~Device() { close(); }
void Device::close() { delete p; p=nullptr; }
unsigned Device::configure(bool host,unsigned wanted,Choices& c,uint64_t now) {
    @autoreleasepool {
        if (host || !wanted) { close(); retry=0; return 0; }
        if (!p && now<retry) return 0;
        if (p && p->live==wanted && now<p->next) return p->live;
        if (wanted&send) {
            auto permission=[AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
            if (permission==AVAuthorizationStatusNotDetermined ||
                !c.input_ok(permission==AVAuthorizationStatusAuthorized,device(kAudioHardwarePropertyDefaultInputDevice)))
                wanted&=~send;
        }
        if (!wanted) { close(); retry=now+100; return 0; }
        auto out=device(kAudioHardwarePropertyDefaultOutputDevice);
        if (p && p->live==wanted && p->output==out && p->engine.running) {
            p->next=now+100;
            return p->live;
        }
        close();
        p=new(std::nothrow) Impl;
        if (!p) return 0;
        p->output=out; p->next=now+100; p->policy=&c;
        @try {
            if (out && p->start(wanted)) return p->live;
        } @catch (NSException*) { /* Hot removal while attaching or starting. */ }
        c.fault=(wanted&send)?Fault::echo:Fault::unavailable;
        if (wanted&send) c.share=false;
        retry=now+((wanted&send)?100:1000);
        close();
        return 0;
    }
}
bool Device::capture(Block& b) {
    if (!p || !(p->live&send)) return false;
    if (!p->policy->processing_ok([p->engine.inputNode isVoiceProcessingEnabled]) ||
        !p->policy->input_ok([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio]==
        AVAuthorizationStatusAuthorized,device(kAudioHardwarePropertyDefaultInputDevice))) {
        close(); return false;
    }
    return p->data->take(b);
}
bool Device::render(const Block& b) {
    @autoreleasepool {
        if (!p || !p->player || !p->engine.running || p->data->pending>=3) return false;
        auto block=[[AVAudioPCMBuffer alloc] initWithPCMFormat:p->format frameCapacity:samples];
        if (!block) return false;
        block.frameLength=samples;
        for (unsigned i=0;i<samples;++i)
            for (unsigned j=0;j<2;++j) block.floatChannelData[j][i]=b.pcm[2*i+j];
        auto queue=p->data;
        ++queue->pending;
        [p->player scheduleBuffer:block completionHandler:^{ --queue->pending; }];
        return true;
    }
}
} // namespace odesk::audio
