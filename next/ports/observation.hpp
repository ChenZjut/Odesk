#pragma once

#include "ports/ports.hpp"

namespace odesk {
// Only local handles and closed vocabularies cross this port. No payload or diagnostic text.
enum class Step {
    attempt, admitted, input_ready, presented, stopped, ignored,
    retry, media_arrived, decoded, input_sent, ack_received, ack_accepted, ack_completed,
    ack_rejected, ack_cancelled, ack_unknown, feedback, network_lost, network_back,
    signaling_ready, resumed, route_changed, queued_items, queue_bytes, oldest_ms,
    floor_bps, ceiling_bps, grant_bps, released, clip_write, file_block, count
};
enum class Cause {
    none, local_stop, remote_close, cancelled, notice_failed, transport_failed, denied,
    timeout, revoked, network, stale, duplicate, unsupported, expired, conflict, full,
    gap, busy, unverified, congestion, count
};

struct Observer {
    virtual void observe(Step, Owner, Cause, Id frame) = 0;
protected:
    ~Observer() = default;
};
} // namespace odesk
