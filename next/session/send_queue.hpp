#pragma once
#include "session/cadence.hpp"

namespace odesk::screen {

// Stored by the owner of one authenticated channel, never carried over a
// handoff. The transport owns the encoded bytes after write; keep only tokens.
struct Flight {
    unsigned epoch = 0, serial = 0;
    uint64_t stamp = 0, sent = 0, deadline = 0;
    unsigned bytes = 0;
    FrameCost cost{};
    bool barrier = false, sample = false;
    bool matches(unsigned layout, unsigned sequence, uint64_t timestamp) const {
        return epoch == layout && serial == sequence && stamp == timestamp;
    }
};

class SendWindow {
    static constexpr unsigned capacity = 4;
    Flight pending[capacity]{};
    unsigned head = 0, used = 0, total = 0;
public:
    unsigned size() const { return used; }
    unsigned bytes() const { return total; }
    const Flight& front() const { return pending[head]; }
    void invalidate_samples() {
        for (auto& f : pending) f.sample = false;
    }
    void resume(uint64_t until) {
        for (auto& f : pending) f.deadline = until;
    }
    bool expired(uint64_t now) const { return used && now >= front().deadline; }
    bool room(unsigned depth, unsigned bps, unsigned bytes = 0) const {
        if (!bps || !depth || used >= lower(depth,capacity)) return false;
        // A large random access unit may run alone. It still passes through
        // the fragment pacer. Never queue four large IDRs behind one another.
        if (!used) return true;
        const auto limit = lower(65536,higher(8192,bps/64)); // 125 ms
        return !front().barrier && total < limit && bytes <= limit-total;
    }
    bool push(Flight f) {
        if (!f.bytes || !f.epoch || !f.serial || used == capacity || f.bytes > UINT32_MAX-total) return false;
        if (used) {
            const auto& prev = pending[(head+used-1)%capacity];
            if (front().barrier || f.barrier || prev.epoch != f.epoch ||
                prev.serial+1 != f.serial || f.stamp <= prev.stamp) return false;
        }
        pending[(head+used++)%capacity] = f;
        total += f.bytes;
        return true;
    }
    bool retire(unsigned epoch, unsigned serial, uint64_t stamp, Flight& out) {
        if (!used || !front().matches(epoch,serial,stamp)) return false;
        out = front();
        total -= out.bytes;
        head = (head+1)%capacity;
        --used;
        return true;
    }
};

// Single owned I420 slot. Re-sample before admitting stale work, keeping the
// last real change when the source explicitly reports an unchanged desktop.
struct CaptureSlot {
    unsigned width = 0, height = 0;
    uint64_t stamp = 0, ready = 0;
    bool changed = false;
    bool stale(uint64_t now,unsigned age=100) const { return stamp && now >= ready && now-ready >= age; }
};

// Some encoders only support a rate change via a fresh process + IDR.
// Coalesce recovery steps, but never retain a setting above a reduced grant.
class EncoderRate {
    unsigned current=0;
    uint64_t changed=0, rising=0;
public:
    unsigned select(uint64_t ms,unsigned approved,bool restart) {
        const unsigned next=approved/8000*8000;
        if (!restart && next>current && current) {
            if (!rising) rising=ms;
            if (ms-changed<3000 || (next-current<current/4 && ms-rising<3000)) return current;
        }
        rising=0;
        if (restart || next!=current) changed=ms;
        return current=next;
    }
};

struct Dispatch {
    // Yield between batches, including intra pictures and repairs. Keep
    // fragments small on a thin uplink so the pacer cannot starve a release.
    static unsigned fragment(bool relay, unsigned bps) {
        return relay ? lower(2048,higher(512,bps/1000)) : 4096;
    }
    static constexpr unsigned control_slots = 128;
    static constexpr unsigned normal_slots = control_slots-1;
    static constexpr unsigned control_high_water = 8192;
    static constexpr unsigned motion_high_water = 2048;
};
} // namespace odesk::screen
