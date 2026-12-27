#pragma once

#include "trace/recorder.hpp"
#include "wire/delivery.hpp"

namespace odesk {
// Composition adapter. The recorder never receives frames, key codes or payloads.
class ObservedOperation {
    trace::Recorder& log;
    const Owner owner;
    const trace::Keys keys;
    wire::Ticket ticket;
public:
    ObservedOperation(trace::Recorder& recorder, Owner o, Id probe, const wire::Frame& sent)
        : log(recorder), owner(o), keys{0, sent[wire::F::q], probe, sent[wire::F::t], 0,
              sent.kind == wire::Kind::clipWrite ? Step::clip_write :
              sent.kind == wire::Kind::fileBlock ? Step::file_block :
              sent.kind == wire::Kind::key ? Step::input_sent : Step::ignored}, ticket{sent} {
        log.mark(keys.operation, owner, keys);
    }

    bool apply(const wire::Link& link, const wire::Frame& reply) {
        using namespace wire;
        if (!ticket.apply(link, reply)) {
            log.mark(Step::ignored, owner, keys, matches(ticket.request, reply) ? Cause::duplicate : Cause::stale);
            return false;
        }
        constexpr Cause causes[] = {Cause::none, Cause::unsupported, Cause::stale, Cause::denied,
            Cause::expired, Cause::conflict, Cause::full, Cause::gap, Cause::busy, Cause::unverified};
        constexpr Step stages[] = {Step::ignored, Step::ack_received, Step::ack_accepted,
            Step::ack_completed, Step::ack_rejected, Step::ack_cancelled, Step::ack_unknown};
        static_assert(sizeof(causes)/sizeof(*causes) == unsigned(Reason::unverified) + 1);
        static_assert(sizeof(stages)/sizeof(*stages) == unsigned(Phase::unknown) + 1);
        log.mark(stages[unsigned(ticket.phase)], owner, keys, causes[reply[F::reason]]);
        return true;
    }

    void timeout() {
        const auto previous = ticket.phase;
        ticket.timeout();
        if (previous != ticket.phase) log.mark(Step::ack_unknown, owner, keys, Cause::timeout);
    }

    // Feedback is a separate observation at presentation, never synthesized from an ACK.
    void visible(Id frame) {
        auto marker = keys;
        marker.frame = frame;
        log.mark(Step::feedback, owner, marker);
    }
};
} // namespace odesk
