#pragma once
#include "ports/scene.hpp"

namespace odesk::screen {
// One instance per approved subscription. A rejected newer command also
// fences older commands. Reading a snapshot never reapplies a request.
struct SceneHost {
    unsigned latest=0, revision=0;
    Scene current=Scene::office, last=Scene::office;
    Feedback set(unsigned q,Scene mode,bool allowed) {
        if (!q || mode>Scene::game || q<latest) return Feedback::refused;
        if (q==latest) return last==mode && revision==q ? Feedback::applied : Feedback::refused;
        latest=q;
        last=mode;
        if (!allowed) return Feedback::refused;
        revision=q;
        current=mode;
        return Feedback::applied;
    }
};

struct SceneClient {
    unsigned q=0, epoch=0;
    Scene wanted=Scene::office;
    Pending state=Pending::ready;
    Effect confirmed{};
    uint64_t deadline=0;
    bool remember=false, refused=false, save=false;
    enum Action { none, send, query };
    void select(Scene mode,bool persist) {
        ++q;
        wanted=mode;
        remember=persist;
        save=refused=false;
        state=Pending::waiting;
    }
    void bind(unsigned layout) {
        if (!layout || layout<=epoch) return;
        const bool changed=epoch!=0;
        epoch=layout;
        confirmed.serial=0;
        // A new layout has its own correlation fields. Never replay an
        // in-flight write or its remember bit on a changed surface.
        if (state!=Pending::waiting) {
            if (changed) {
                remember=save=refused=false;
                state=Pending::checking;
                deadline=0;
            } else select(confirmed.scene,false);
        }
    }
    Action poll(uint64_t ms,bool retry=false) {
        if (!epoch || !q) return none;
        if (state==Pending::waiting) {
            state=Pending::sending;
            deadline=ms+3000;
            return send;
        }
        if ((state==Pending::sending && ms>=deadline) ||
            (state==Pending::checking && !deadline) || (retry && state==Pending::unknown)) {
            if (state==Pending::unknown) ++q; // fence a delayed snapshot from the expired query
            state=Pending::checking;
            remember=false;
            deadline=ms+2000;
            return query;
        }
        if (state==Pending::checking && ms>=deadline) state=Pending::unknown;
        return none;
    }
    bool receive(uint64_t ms,unsigned layout,unsigned id,Feedback type,Effect actual) {
        if (!epoch || layout!=epoch || id!=q || !actual.valid() ||
            actual.serial<=confirmed.serial || actual.revision>q ||
            actual.revision<confirmed.revision ||
            (actual.revision==confirmed.revision && actual.scene!=confirmed.scene)) return false;
        if (type==Feedback::sample) {
            if ((state!=Pending::ready && state!=Pending::refused) ||
                actual.revision!=confirmed.revision) return false;
        } else if (type==Feedback::snapshot) {
            if (state!=Pending::checking || !deadline || ms>=deadline) return false;
            state=refused ? Pending::refused : Pending::ready;
        } else {
            if (state!=Pending::sending || ms>=deadline) return false;
            if (type==Feedback::refused) {
                refused=true;
                remember=false;
                state=Pending::checking;
                deadline=0;
                return true;
            }
            if (type!=Feedback::applied || actual.revision!=q || actual.scene!=wanted) return false;
            save=remember;
            remember=false;
            state=Pending::ready;
        }
        confirmed=actual;
        return true;
    }
};
} // namespace odesk::screen
