#pragma once

#include <string_view>

namespace odesk::portable_host {

enum class Service { missing, stopped, stopping, helper, active, unknown };
enum class Decision { proceed, wait, ask, exit, warn };

inline bool AllowMultiple(const char* option) {
  return option && std::string_view(option) == "1";
}

constexpr Decision Decide(Service service, bool interactive) {
  switch (service) {
    case Service::missing:
    case Service::stopped:
    case Service::helper: return Decision::proceed;
    case Service::stopping: return Decision::wait;
    case Service::active: return interactive ? Decision::ask : Decision::exit;
    case Service::unknown: return interactive ? Decision::warn : Decision::exit;
  }
  return Decision::exit;
}

// Only an exclusive lease or an explicit opt-in to coexistence suppresses
// monitoring. A helper can become a standalone host after startup.
constexpr bool NeedsServiceWatch(bool reserved, bool coexist) {
  return !reserved && !coexist;
}

inline bool watch_service = false;

}  // namespace odesk::portable_host
