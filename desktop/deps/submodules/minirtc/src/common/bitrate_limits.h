#ifndef MINIRTC_BITRATE_LIMITS_H_
#define MINIRTC_BITRATE_LIMITS_H_

#include <algorithm>
#include <charconv>
#include <cstdint>
#include <cstdlib>
#include <string_view>

namespace minirtc {

inline constexpr int kDefaultMaxNetworkBitrateBps = 20'000'000;
inline constexpr int kDefaultMaxEncoderBitrateBps = 30'000'000;
// The fastest desktop tier can use ~100 Mbps of payload. Allow transport
// overhead and the encoder's existing 50% peak headroom independently.
inline constexpr int kMaxScreenNetworkBitrateBps = 125'000'000;
inline constexpr int kMaxScreenEncoderBitrateBps = 150'000'000;
inline constexpr int kMaxEncoderOvershootPercent = 50;
// Native per-stream media cap after FEC. This is 87% of 3 Mbps and
// does not include audio, control traffic, relay overhead or repairs.
inline constexpr int kRelayDefaultTargetBitrateBps = 2'600'000;
// Legacy relay floor, used only with the shared network budget disabled.
inline constexpr int kRelayMinBitrateBps = 1'200'000;

struct StartingBitrates {
  int direct_bps = 2'500'000;
  int relay_bps = 1'500'000;

  static bool IsValid(int bps) {
    return bps >= 300'000 && bps <= kDefaultMaxNetworkBitrateBps;
  }

  static StartingBitrates Normalize(int direct_bps, int relay_bps) {
    StartingBitrates rates;
    if (IsValid(direct_bps)) rates.direct_bps = direct_bps;
    if (IsValid(relay_bps)) rates.relay_bps = relay_bps;
    return rates;
  }

  static int Parse(std::string_view value, int fallback) {
    if (value.empty()) return fallback;
    int bps = 0;
    const auto result =
        std::from_chars(value.data(), value.data() + value.size(), bps);
    return result.ec == std::errc{} &&
                   result.ptr == value.data() + value.size() && IsValid(bps)
               ? bps : fallback;
  }
};

// An explicit zero restores legacy media-only limits. Standalone builds
// outside the desktop project keep the previous opt-in behavior.
inline int RelayNetworkBudgetBps() {
  static const int budget = [] {
    const char* value = std::getenv("MINIRTC_RELAY_NETWORK_BPS");
    if (value && std::string_view(value) == "0") return 0;
#ifdef MINIRTC_DEFAULT_RELAY_NETWORK_BPS
    constexpr int fallback = MINIRTC_DEFAULT_RELAY_NETWORK_BPS;
#else
    constexpr int fallback = 0;
#endif
    return value ? StartingBitrates::Parse(value, fallback) : fallback;
  }();
  return budget;
}

inline int RelayLimit(const char* value, int maximum, int fallback) {
  if (!value || !*value) return fallback;
  const std::string_view text(value);
  int limit = 0;
  const auto end = text.data() + text.size();
  const auto result = std::from_chars(text.data(), end, limit);
  return result.ec == std::errc{} && result.ptr == end && limit >= 0 &&
                 limit <= maximum ? limit : fallback;
}

inline int ClampEncoderTargetBitrate(int bitrate, int max_bitrate) {
  return std::min(bitrate, max_bitrate);
}

inline int EncoderPeakBitrate(int target_bitrate, int max_bitrate) {
  const int64_t peak_bitrate =
      static_cast<int64_t>(target_bitrate) *
      (100 + kMaxEncoderOvershootPercent) / 100;
  return static_cast<int>(
      std::min<int64_t>(peak_bitrate, static_cast<int64_t>(max_bitrate)));
}

inline int EncoderOvershootPercent(int target_bitrate, int max_bitrate) {
  if (target_bitrate <= 0 || target_bitrate >= max_bitrate) {
    return 0;
  }
  const int64_t allowed_percent =
      static_cast<int64_t>(max_bitrate - target_bitrate) * 100 /
      target_bitrate;
  return static_cast<int>(std::min<int64_t>(
      allowed_percent, static_cast<int64_t>(kMaxEncoderOvershootPercent)));
}

}  // namespace minirtc

#endif  // MINIRTC_BITRATE_LIMITS_H_
