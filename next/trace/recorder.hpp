#pragma once

#include "ports/observation.hpp"
#include <stdio.h>

namespace odesk::trace {
// Serial owner supplies a process-local monotonic clock and a live resource gauge.
struct Meter {
    uint64_t now_us = 0;
    unsigned resources = 0;
};
struct Keys {
    Id frame = 0, q = 0, input = 0, task = 0, parent = 0;
    Step operation = Step::input_sent;
};

// One bounded diagnostic capture. No disk I/O or formatting on the session path.
class Recorder final : public Observer {
public:
    explicit Recorder(const Meter& source) : meter(source), start(source.now_us) {}
    Recorder(const Recorder&) = delete;
    Recorder& operator=(const Recorder&) = delete;

    void observe(Step, Owner, Cause = Cause::none, Id frame = 0) override;
    void mark(Step, Owner, Keys = {}, Cause = Cause::none);
    void queue(Owner, unsigned items, unsigned bytes, unsigned age_ms);
    void budget(Owner, unsigned low, unsigned high, unsigned assigned, Cause);
    void route(Owner, Id path, Cause);
    // A partial capture must never be exported as a successful measurement.
    bool write(FILE*, unsigned series) const;
    bool complete() const { return !invalid; }

private:
    enum Field { parent, a, s, g, r, p, d, q, t, frame, input, fields };
    struct Alias { Id raw; unsigned scope; Field domain; };
    struct Row {
        uint64_t us;
        unsigned handles[fields];
        unsigned value, resources;
        Step step;
        Cause cause;
    };
    const Meter& meter;
    const uint64_t start;
    Id path_id = 1;
    Row rows[256]{};
    Alias aliases[512]{};
    unsigned used = 0, names = 0;
    bool invalid = false;
    unsigned alias(Field, Id raw, unsigned scope = 0);
    void append(Step, Owner, Keys, Cause, unsigned);
};
} // namespace odesk::trace
