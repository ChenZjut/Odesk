#ifndef MINIRTC_LOW_BANDWIDTH_LIMIT_H_
#define MINIRTC_LOW_BANDWIDTH_LIMIT_H_

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <string_view>

namespace minirtc {

inline bool LowBandwidthLimitEnabled(bool bounded_relay = false) {
  static const int mode = [] {
    const char* value = std::getenv("MINIRTC_LOW_BANDWIDTH_PIXELS");
    if (value && std::string_view(value) == "0") return 0;
    if (value && std::string_view(value) == "1") return 1;
    return -1;
  }();
  return mode < 0 ? bounded_relay : mode == 1;
}

// One per screen stream. Use the allocated media rate, never bytes sent:
// a motionless desktop may send almost nothing on an excellent connection.
class LowBandwidthLimit {
 public:
  int Limit(int max_pixels) const {
    return pixels_ ? std::min(max_pixels, pixels_) : max_pixels;
  }
  bool active() const { return pixels_ != 0; }

  void Update(int media_bps, int64_t now_ms, bool bounded_relay = false,
              bool can_upgrade = true, bool queue_busy = false) {
    // Never count time spent paused or on the previous route as recovery.
    if (media_bps <= 0 || bounded_relay != relay_ || now_ms < last_ms_ ||
        now_ms - last_ms_ > 2500) {
      severe_ms_ = weak_ms_ = recovery_ms_ = queue_ms_ = -1;
    }
    last_ms_ = now_ms;
    relay_ = bounded_relay;
    if (media_bps <= 0) return;
    // Independent timers preserve a sustained weak interval even if the
    // media budget repeatedly crosses the lower threshold.
    const auto held = [now_ms](bool condition, int64_t& since, int delay_ms) {
      if (!condition) {
        since = -1;
        return false;
      }
      if (since < 0 || now_ms < since) since = now_ms;
      return now_ms - since >= delay_ms;
    };
    // Even a healthy 30 fps frame takes over 20 ms to drain. A single
    // sample after each encode must not lock the stream at a lower tier.
    const bool backlogged = held(queue_busy, queue_ms_, 250);
    const bool severe = held(media_bps < (relay_ ? 600000 : 400000), severe_ms_, 1500);
    const bool weak = held(media_bps < (relay_ ? 1200000 : 800000), weak_ms_, 1500);
    const int upgrade = pixels_ == k540 ? (relay_ ? 750000 : 500000)
                                       : (relay_ ? 1450000 : 950000);
    if (severe || (weak && !active())) {
      pixels_ = severe ? k540 : k720;
      recovery_ms_ = -1;
    } else if (held(active() && can_upgrade && !backlogged && media_bps >= upgrade,
                    recovery_ms_, 5000) && !queue_busy) {
      pixels_ = pixels_ == k540 ? k720 : 0;
      recovery_ms_ = -1;
    }
  }

 private:
  static constexpr int k540 = 960 * 540;
  static constexpr int k720 = 1280 * 720;
  int pixels_ = 0;
  bool relay_ = false;
  int64_t last_ms_ = -1;
  int64_t queue_ms_ = -1;
  int64_t weak_ms_ = -1;
  int64_t severe_ms_ = -1;
  int64_t recovery_ms_ = -1;
};

}  // namespace minirtc
#endif
