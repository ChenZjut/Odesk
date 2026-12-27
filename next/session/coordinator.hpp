#pragma once

#include "ports/ports.hpp"
#include "ports/observation.hpp"
#include "session/view.hpp"

namespace odesk {
// 03A: one foreground attempt, serialized by the caller. No timers or wire policy.
class Coordinator {
public:
    Coordinator(Host& h, Transport& t, Observer* o = nullptr) : host(h), transport(t), observer(o) {}
    Coordinator(const Coordinator&) = delete;
    Coordinator& operator=(const Coordinator&) = delete;
    ~Coordinator() { stop(owner.attempt); }

    bool begin(Id attempt, Id target);
    bool admit(Owner grant);
    bool input_ready(Owner source);
    bool presented(Owner source, Id frame_id = 0);
    bool stop(Id attempt, Cause cause = Cause::local_stop);
    bool closed(Owner source);
    View view() const { return current; }
    Owner active() const { return owner; }

private:
    bool ready(Owner source, bool& signal, Step step, Id frame_id = 0);
    void emit(Step step, Owner source, Cause cause = Cause::none, Id frame_id = 0) {
        if (observer) observer->observe(step, source, cause, frame_id);
    }
    Host& host;
    Transport& transport;
    Observer* observer;
    Id last_attempt = 0;
    View current;
    Owner owner{};
    bool input = false;
    bool frame = false;
};
} // namespace odesk
