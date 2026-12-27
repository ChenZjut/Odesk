#include "desktop/view.hpp"

namespace odesk {
const char* describe(View view) {
    switch (view.stage) {
    case Stage::idle: return "offline";
    case Stage::pending: return "awaiting approval";
    case Stage::connecting: return "waiting for frame and input";
    case Stage::ready: return "ready";
    }
    return "unavailable";
}
}
