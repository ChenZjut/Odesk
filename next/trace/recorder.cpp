#include "trace/recorder.hpp"

namespace odesk::trace {
namespace {
constexpr const char* steps[] = {
    "attempt", "admitted", "input_ready", "presented", "stopped", "ignored",
    "retry", "media_arrived", "decoded", "input_sent", "ack_received", "ack_accepted",
    "ack_completed", "ack_rejected", "ack_cancelled", "ack_unknown", "feedback",
    "network_lost", "network_back", "signaling_ready", "resumed", "route_changed",
    "queued_items", "queue_B", "oldest_ms", "floor_bps", "ceiling_bps", "grant_bps", "released",
    "clip_write", "file_block"
};
constexpr const char* causes[] = {
    "none", "local_stop", "remote_close", "cancelled", "notice_failed", "transport_failed",
    "denied", "timeout", "revoked", "network", "stale", "duplicate", "unsupported",
    "expired", "conflict", "full", "gap", "busy", "unverified", "congestion"
};
static_assert(sizeof(steps) / sizeof(*steps) == unsigned(Step::count));
static_assert(sizeof(causes) / sizeof(*causes) == unsigned(Cause::count));
} // namespace

unsigned Recorder::alias(Field domain, Id raw, unsigned scope) {
    if (!raw) return 0;
    for (unsigned i = 0; i < names; ++i) {
        const auto& item = aliases[i];
        if (item.domain == domain && item.scope == scope && item.raw == raw) return i + 1;
    }
    if (names == sizeof(aliases) / sizeof(*aliases)) {
        invalid = true;
        return 0;
    }
    aliases[names++] = {raw, scope, domain};
    return names;
}

void Recorder::append(Step step, Owner owner, Keys k, Cause why, unsigned value) {
    if (invalid || !owner.attempt || unsigned(step) >= unsigned(Step::count) ||
        unsigned(why) >= unsigned(Cause::count) || used == sizeof(rows) / sizeof(*rows) ||
        meter.now_us < start || (used && meter.now_us - start < rows[used-1].us)) {
        invalid = true;
        return;
    }
    Row& row = rows[used++];
    row.us = meter.now_us - start;
    row.step = step;
    row.cause = why;
    row.resources = meter.resources;
    row.value = value;
    auto& h = row.handles;
    h[parent] = alias(a, k.parent);
    h[a] = alias(a, owner.attempt);
    h[s] = alias(s, owner.session);
    h[g] = alias(g, owner.generation, h[s]);
    h[r] = alias(r, owner.session ? path_id : 0, h[g]);
    h[p] = alias(p, owner.permission, h[s]);
    h[d] = alias(d, owner.display, h[s]);
    h[t] = alias(t, k.task);
    // Q is local to an operation kind and object, never a global sequence.
    h[q] = alias(q, k.q, unsigned(k.operation) * 513u + (h[t] ? h[t] : h[s]));
    h[frame] = alias(frame, k.frame, h[g]);
    h[input] = alias(input, k.input, h[g]);
}

void Recorder::observe(Step step, Owner o, Cause why, Id frame_id) {
    mark(step, o, {frame_id}, why);
}
void Recorder::mark(Step step, Owner o, Keys keys, Cause why) {
    if (step >= Step::queued_items && step <= Step::grant_bps) invalid = true;
    append(step, o, keys, why, 0);
}
void Recorder::queue(Owner o, unsigned items, unsigned bytes, unsigned age_ms) {
    append(Step::queued_items, o, {}, Cause::none, items);
    append(Step::queue_bytes, o, {}, Cause::none, bytes);
    append(Step::oldest_ms, o, {}, Cause::none, age_ms);
}
void Recorder::budget(Owner o, unsigned low, unsigned high, unsigned assigned, Cause why) {
    if (low > assigned || assigned > high) invalid = true;
    append(Step::floor_bps, o, {}, why, low);
    append(Step::ceiling_bps, o, {}, why, high);
    append(Step::grant_bps, o, {}, why, assigned);
}
void Recorder::route(Owner o, Id path, Cause why) {
    if (!path || path == path_id) { invalid = true; return; }
    path_id = path;
    mark(Step::route_changed, o, {}, why);
}

bool Recorder::write(FILE* file, unsigned series) const {
    if (!file || !series || invalid || !used) return false;
    for (unsigned i = 0; i < used; ++i) {
        const Row& row = rows[i];
        if (fprintf(file, "%u,%llu,%u", series, static_cast<unsigned long long>(row.us), i+1) < 0)
            return false;
        for (auto id : row.handles) if (fprintf(file, ",%u", id) < 0) return false;
        if (fprintf(file, ",%s,%s,%u,%u\n", steps[unsigned(row.step)],
                    causes[unsigned(row.cause)], row.value, row.resources) < 0) return false;
    }
    return fflush(file) == 0;
}
} // namespace odesk::trace
