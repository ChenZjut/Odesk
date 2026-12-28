#pragma once
#include <stdint.h>

namespace odesk::audio {
// Outgoing and incoming are always relative to the local endpoint.
enum : unsigned { send=1, receive=2, quiet=4 };
enum class Fault { none, permission, changed, unavailable, cable, mute, echo };
struct Choices {
    unsigned allow=0,channels=2;
    uint32_t input=0;
    bool playing=true, share=false, live=false, available=false;
    Fault fault=Fault::none;
    bool processing_ok(bool enabled) {
        if (enabled) return true;
        share=live=false;
        fault=Fault::echo;
        return false;
    }
    bool input_ok(bool authorized,uint32_t current) {
        if (share && authorized && input && current==input) return true;
        share=live=false;
        fault=authorized?Fault::changed:Fault::permission;
        return false;
    }
};
constexpr unsigned samples=960; // 20 ms at 48 kHz
struct Block {
    float pcm[samples*2]{};
    unsigned channels=1;
};
} // namespace odesk::audio
