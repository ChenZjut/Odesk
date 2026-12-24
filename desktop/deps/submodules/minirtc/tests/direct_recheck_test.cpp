#include "ice/ice_utils.h"

int main() {
  using namespace minirtc;
  const std::string upgrade = std::string(kRelayUpgradeAttribute) + "\r\n";
  const std::string capability = std::string(kDirectRecheckAttribute) + "\r\n";
  const std::string media = "m=video 9 UDP/TLS/RTP/SAVPF 96\r\n";
  const auto extracted = PreserveUdpPunchCapability(upgrade + capability + media, media);
  if (!SupportsDirectRecheck(extracted) || SupportsLateCheck(extracted) ||
      SupportsUdpPunch(extracted)) return 1;
  if (SupportsDirectRecheck(PreserveUdpPunchCapability(media, media + capability))) return 2;
  for (const std::string& conflict : {capability, std::string("a=x-minirtc-direct-recheck:2\r\n")}) {
    if (SupportsDirectRecheck(PreserveUdpPunchCapability(
            capability + media + conflict, media + capability))) return 3;
  }
  const auto legacy = std::string(kUdpPunchAttribute) + "\r\n" + kLateCheckAttribute + "\r\n";
  if (!SupportsLateCheck(legacy) || SupportsDirectRecheck(legacy)) return 4;
  if (DirectRecheckDelayMs(true, 0) != 35000 || DirectRecheckDelayMs(true, 1) != 90000 ||
      DirectRecheckDelayMs(false, 0) != 60000 || DirectRecheckDelayMs(false, 1) != 180000)
    return 5;
  return 0;
}
