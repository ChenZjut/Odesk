#include "session/coordinator.hpp"

namespace odesk {
bool Coordinator::begin(Id attempt, Id target) {
    if (attempt <= last_attempt || !target || current.stage != Stage::idle) return false;
    last_attempt = attempt;
    owner = {attempt, 0, 0, 0, 0};
    current = {Stage::pending, target, host.can_reuse_trust(target)};
    emit(Step::attempt, owner);
    return true;
}

bool Coordinator::admit(Owner grant) {
    if (current.stage != Stage::pending || grant.attempt != owner.attempt ||
        !grant.session || !grant.generation || !grant.permission || !grant.display) {
        emit(Step::ignored, grant, grant == owner ? Cause::duplicate : Cause::stale);
        return false;
    }
    if (!host.attach_notice_and_stop(grant)) {
        stop(grant.attempt, Cause::notice_failed);
        return false;
    }
    if (!transport.open(grant)) {
        host.detach(grant);
        stop(grant.attempt, Cause::transport_failed);
        return false;
    }
    owner = grant;
    current.stage = Stage::connecting;
    emit(Step::admitted, owner);
    return true;
}

bool Coordinator::ready(Owner source, bool& signal, Step step, Id frame_id) {
    if (current.stage != Stage::connecting || source != owner || signal) {
        emit(Step::ignored, source, source == owner && signal ? Cause::duplicate : Cause::stale, frame_id);
        return false;
    }
    signal = true;
    if (input && frame) {
        current.stage = Stage::ready;
        host.record_success(source);
    }
    emit(step, source, Cause::none, frame_id);
    return true;
}

bool Coordinator::input_ready(Owner source) { return ready(source, input, Step::input_ready); }
bool Coordinator::presented(Owner source, Id frame_id) { return ready(source, frame, Step::presented, frame_id); }

bool Coordinator::closed(Owner source) {
    if (source.session && source == owner) return stop(source.attempt, Cause::remote_close);
    emit(Step::ignored, source, Cause::stale);
    return false;
}

bool Coordinator::stop(Id attempt, Cause cause) {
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
    emit(Step::stopped, previous, cause);
    return true;
}
} // namespace odesk
