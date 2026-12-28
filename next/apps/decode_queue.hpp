#pragma once
#include "adapters/screen/codec.hpp"
#include "session/presentation.hpp"
#include <stdlib.h>
#include <string.h>

namespace odesk::screen {
// A single decoded picture may borrow decoder/IPC planes. Do not advance the
// decoder until it has been presented or retired on failure. Queue only AUs.
struct Received {
    Unit unit{};
    unsigned epoch=0, serial=0, width=0, height=0;
    bool restart=false, decoded=false;
    uint64_t arrival=0;
    Picture picture{};
};
class DecodeQueue {
    Received items[Presentation::capacity]{};
    unsigned head=0, used=0;
public:
    DecodeQueue()=default;
    DecodeQueue(const DecodeQueue&)=delete;
    DecodeQueue& operator=(const DecodeQueue&)=delete;
    ~DecodeQueue() { clear(); }
    unsigned size() const { return used; }
    Received& front() { return items[head]; }
    bool full() const {
        // Never stack a second frame behind a large keyframe or layout barrier.
        return used==Presentation::capacity ||
               (used && (items[head].restart || items[head].unit.size>=65536));
    }
    bool push(Received item) {
        if (full() || !item.unit.bytes || !item.unit.size || item.unit.size>max_bytes) return false;
        auto* data=static_cast<uint8_t*>(malloc(item.unit.size));
        if (!data) return false;
        memcpy(data,item.unit.bytes,item.unit.size);
        item.unit.bytes=data;
        items[(head+used)%Presentation::capacity]=item;
        ++used;
        return true;
    }
    void pop() {
        if (!used) return;
        free(front().unit.bytes);
        front()={};
        head=(head+1)%Presentation::capacity;
        --used;
    }
    void clear() { while (used) pop(); }
};
} // namespace odesk::screen
