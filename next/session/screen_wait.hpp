#pragma once
#include "ports/screen_state.hpp"

namespace odesk::screen {
enum class Action { none, refresh, check_control, view_only, end };

// Monotonic milliseconds. Approval, first paint, peer liveness and a known
// unfinished picture have independent clocks. Heartbeats never unmask pixels.
struct Wait {
    uint64_t first_until = 0, last_peer = 0, picture_due = 0, silent_until = 0;
    bool painted = false, asked = false, checked = false, readonly = false;
    Notice notice = Notice::approval;
    void admit(uint64_t t) {
        first_until = t+20000;
        last_peer = t;
        notice = Notice::first;
    }
    void progress(uint64_t t) { last_peer = t; }
    void fragment(uint64_t t) {
        progress(t);
        if (painted && !picture_due) picture_due = t+15000;
    }
    void show(uint64_t t) {
        progress(t);
        painted = true;
        asked = false;
        picture_due = silent_until = 0;
        notice = readonly ? Notice::view_only : Notice::live;
    }
    bool blocked() const { return notice != Notice::live || readonly; }
    Action stop(Notice reason) { notice = reason; return Action::end; }
    Action poll(uint64_t t, bool needs_control) {
        if (!first_until) return Action::none;
        if (!painted && t >= first_until) return stop(Notice::first_timeout);
        if (painted && ((silent_until && t >= silent_until) || t-last_peer >= 15000))
            return stop(Notice::offline);
        if (painted && picture_due && t >= picture_due) return stop(Notice::media_error);
        if (painted && t-last_peer >= 5000 && !silent_until) {
            silent_until = last_peer+15000;
            notice = Notice::silent;
        }
        if (painted && picture_due && t+12000 >= picture_due && !silent_until)
            notice = Notice::refreshing;
        if (!asked && ((!painted && t+15000 >= first_until) || silent_until ||
                      notice == Notice::refreshing)) {
            asked = true;
            if (!painted) notice = Notice::refreshing;
            return Action::refresh;
        }
        if (painted && needs_control && !readonly && !blocked()) {
            if (t >= first_until) {
                readonly = true;
                notice = Notice::view_only;
                return Action::view_only;
            }
            if (t+15000 >= first_until && !checked) {
                checked = true;
                return Action::check_control;
            }
        }
        return Action::none;
    }
    void resume(uint64_t t, uint64_t hidden_for) {
        // A paused viewer may still have a partially buffered frame.
        if (picture_due) picture_due += hidden_for;
        if (silent_until) silent_until += hidden_for;
        last_peer = t;
    }
};
} // namespace odesk::screen
