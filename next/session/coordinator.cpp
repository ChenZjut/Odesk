#include "session/coordinator.hpp"

namespace odesk {
bool Coordinator::begin(Id attempt, Id target) {
    if (attempt <= last_attempt || !target || current.stage != Stage::idle) return false;
    last_attempt = attempt;
    owner = {attempt, 0, 0, 0, 0};
    current = {Stage::pending, target, host.can_reuse_trust(target)};
    return true;
}

bool Coordinator::admit(Owner grant) {
    if (current.stage != Stage::pending || grant.attempt != owner.attempt ||
        !grant.session || !grant.generation || !grant.permission || !grant.display) return false;
    if (!host.attach_notice_and_stop(grant)) {
        stop(grant.attempt);
        return false;
    }
    if (!transport.open(grant)) {
        host.detach(grant);
        stop(grant.attempt);
        return false;
    }
    owner = grant;
    current.stage = Stage::connecting;
    return true;
}

bool Coordinator::ready(Owner source, bool& signal) {
    if (current.stage != Stage::connecting || source != owner || signal) return false;
    signal = true;
    if (input && frame) {
        current.stage = Stage::ready;
        host.record_success(source);
    }
    return true;
}

bool Coordinator::input_ready(Owner source) { return ready(source, input); }
bool Coordinator::presented(Owner source) { return ready(source, frame); }

bool Coordinator::closed(Owner source) {
    return source.session && source == owner && stop(source.attempt);
}

bool Coordinator::stop(Id attempt) {
    if (!attempt || attempt != owner.attempt) return false;
    const auto previous = owner;
    // Invalidate callbacks before releasing either port.
    current = {};
    owner = {};
    frame = input = false;
    if (previous.session) {
        transport.close(previous);
        host.detach(previous);
    }
    return true;
}
} // namespace odesk
