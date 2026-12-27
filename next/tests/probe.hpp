#pragma once
#include "trace/recorder.hpp"

namespace odesk::test {
struct Probe final : Transport, Host {
    trace::Meter meter;
    Owner expected;
    explicit Probe(Owner owner) : expected(owner) {}
    bool notice = true, local_stop = true, allow_open = true;
    Owner attached{}, live{}, retiring{};
    int opens = 0, closes = 0, writes = 0, errors = 0;

    bool can_reuse_trust(Id target) const override { return target == 1; }
    bool attach_notice_and_stop(Owner who) override {
        if (attached.session) ++errors;
        if (!notice || !local_stop) return false;
        attached = who;
        return true;
    }
    bool open(Owner who) override {
        if (attached != who || live.session) ++errors;
        if (!allow_open) return false;
        live = who;
        ++meter.resources;
        ++opens;
        return true;
    }
    void close(Owner who) override {
        if (who != live || retiring.session) ++errors;
        retiring = who; // Completion is separate from revoking the foreground.
        live = {};
    }
    void complete(Owner who) {
        if (retiring == who) {
            retiring = {};
            --meter.resources;
            ++closes;
        }
    }
    void detach(Owner who) override {
        if (who != attached || live.session) ++errors;
        attached = {};
    }
    void record_success(Owner who) override {
        if (live != who || attached != who || who != expected) ++errors;
        ++writes;
    }
    bool clean() const {
        return !errors && !attached.session && !live.session && !retiring.session && opens == closes;
    }
};
bool observations();
} // namespace odesk::test
