#pragma once
#include "ports/screen_state.hpp"

namespace odesk::screen {
enum class Action { none, refresh, check_control, view_only, end };

// Monotonic milliseconds. Approval, first paint, peer liveness and a known
// unfinished picture have independent clocks. Heartbeats never unmask pixels.
struct Wait {
    uint64_t first_until = 0, last_peer = 0, picture_due = 0, silent_until = 0;
    bool painted = false, asked = false, checked = false, readonly = false, ended = false;
    Notice notice = Notice::approval;
    static uint64_t after(uint64_t t, uint64_t delay) {
        return t > UINT64_MAX-delay ? UINT64_MAX : t+delay;
    }
    void admit(uint64_t t) {
        *this = {};
        first_until = after(t,20000);
        last_peer = t;
        notice = Notice::first;
    }
    Action stop(Notice reason) {
        if (!ended) notice = reason;
        ended = true;
        return Action::end;
    }
    // Check the *prior* deadlines before accepting an event. A delayed
    // heartbeat or final fragment cannot revive an expired picture.
    bool expired(uint64_t t) {
        if (ended) return true;
        if (!first_until) return false;
        if (t < last_peer) stop(Notice::interrupted);
        else if (!painted && t >= first_until) stop(Notice::first_timeout);
        else if (painted && ((silent_until && t >= silent_until) || t-last_peer >= 15000))
            stop(Notice::offline);
        else if (painted && picture_due && t >= picture_due) stop(Notice::media_error);
        return ended;
    }
    bool progress(uint64_t t) {
        if (expired(t)) return false;
        last_peer = t;
        return true;
    }
    bool fragment(uint64_t t) {
        if (!progress(t)) return false;
        if (painted && !picture_due) picture_due = after(t,15000);
        return true;
    }
    bool show(uint64_t t) {
        if (!progress(t)) return false;
        painted = true;
        asked = false;
        picture_due = silent_until = 0;
        notice = readonly ? Notice::view_only : Notice::live;
        return true;
    }
    bool blocked() const { return notice != Notice::live || readonly; }
    Action poll(uint64_t t, bool needs_control) {
        if (expired(t)) return Action::end;
        if (!first_until) return Action::none;
        if (painted && t-last_peer >= 5000 && !silent_until) {
            silent_until = after(last_peer,15000);
            notice = Notice::silent;
        }
        const bool stalled = painted && picture_due && picture_due-t <= 12000;
        if (stalled && !silent_until) notice = Notice::refreshing;
        if (!asked && ((!painted && first_until-t <= 15000) || silent_until || stalled)) {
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
            if (first_until-t <= 15000 && !checked) {
                checked = true;
                return Action::check_control;
            }
        }
        return Action::none;
    }
    void resume(uint64_t t, uint64_t hidden_for) {
        // A paused viewer may still have a partially buffered frame.
        if (ended) return;
        if (picture_due) picture_due = after(picture_due,hidden_for);
        if (silent_until) silent_until = after(silent_until,hidden_for);
        last_peer = t;
    }
};
} // namespace odesk::screen
