#pragma once

#include "ports/ports.hpp"
#include "session/view.hpp"

namespace odesk {
// 03A: one foreground attempt, serialized by the caller. No timers or wire policy.
class Coordinator {
public:
    Coordinator(Host& h, Transport& t) : host(h), transport(t) {}
    Coordinator(const Coordinator&) = delete;
    Coordinator& operator=(const Coordinator&) = delete;
    ~Coordinator() { stop(owner.attempt); }

    bool begin(Id attempt, Id target);
    bool admit(Owner grant);
    bool input_ready(Owner source);
    bool presented(Owner source);
    bool stop(Id attempt);
    bool closed(Owner source);
    View view() const { return current; }
    Owner active() const { return owner; }

private:
    bool ready(Owner source, bool& signal);
    Host& host;
    Transport& transport;
    Id last_attempt = 0;
    View current;
    Owner owner{};
    bool input = false;
    bool frame = false;
};
} // namespace odesk
