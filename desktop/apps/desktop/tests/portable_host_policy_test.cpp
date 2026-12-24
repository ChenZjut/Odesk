#include "platform/windows/service/portable_host_policy.h"

int main() {
  using namespace odesk::portable_host;
  if (AllowMultiple(nullptr) || AllowMultiple("") || AllowMultiple("0") ||
      AllowMultiple("true") || AllowMultiple("01") || !AllowMultiple("1")) return 1;
  if (Decide(Service::active, true) != Decision::ask ||
      Decide(Service::active, false) != Decision::exit) return 2;
  if (Decide(Service::unknown, true) != Decision::warn ||
      Decide(Service::unknown, false) != Decision::exit) return 3;
  for (int mode = 0; mode < 2; ++mode) {
    const bool interactive = mode != 0;
    if (Decide(Service::stopping, interactive) != Decision::wait) return 4;
    if (Decide(Service::missing, interactive) != Decision::proceed ||
        Decide(Service::stopped, interactive) != Decision::proceed ||
        Decide(Service::helper, interactive) != Decision::proceed) return 5;
  }
  if (!NeedsServiceWatch(false, false) || NeedsServiceWatch(true, false) ||
      NeedsServiceWatch(false, true) || NeedsServiceWatch(true, true)) return 6;
  return 0;
}
