#pragma once

#include <algorithm>
#include <chrono>
#include <cstddef>
#include <cstdint>

namespace odesk::updater {

// Probe only after observing real throughput. Four simultaneous 1 MiB
// requests on a 3 Mbit/s uplink make the first durable checkpoint much later.
struct DownloadPolicy {
  using Clock = std::chrono::steady_clock;
  std::size_t limit = 1;
  Clock::time_point since = Clock::now();
  std::uint64_t previous_bytes = 0;
  double baseline = 0;
  std::size_t previous_limit = 1;
  bool settled = false;

  void Single() {
    limit = 1;
    settled = true;
  }

  void Observe(Clock::time_point now, std::uint64_t bytes, std::uint64_t remaining) {
    if (settled || now - since < std::chrono::seconds(2)) return;
    // A failed range can take the aggregate back below the previous sample.
    const double rate = (bytes - std::min(bytes, previous_bytes)) /
                        std::chrono::duration<double>(now - since).count();
    previous_bytes = bytes;
    since = now;
    if (baseline > 0 && rate < baseline * 1.10) {
      limit = previous_limit;
      settled = true;
    } else if (limit >= 8 || (baseline > 0 && rate <= baseline * 1.20) ||
               remaining < rate * 3) {
      settled = true;
    } else if (rate >= 512 * 1024) {
      baseline = rate;
      previous_limit = limit;
      limit = limit == 1 ? 2 : limit + 2;
    }
  }

  static constexpr std::uint64_t kSessionBytesPerSecond = 12 * 1024;

  // Allow a full GET as well as a range job to finish on a shared uplink.
  // Leave margin for framing and competing traffic. The manifest size is
  // bounded to 2 GiB. The separate inactivity and cancellation checks remain.
  static constexpr std::chrono::seconds Timeout(std::uint64_t bytes) {
    constexpr auto slow_rate = kSessionBytesPerSecond * 2 / 3;
    return std::max(std::chrono::seconds(1800),
                    std::chrono::seconds(300 + (bytes + slow_rate - 1) / slow_rate));
  }

  static std::uint64_t BackgroundRate(bool busy, std::size_t connections) {
    // libcurl applies a receive cap per handle, including handles draining
    // after a session starts. Zero removes the limit.
    return busy ? kSessionBytesPerSecond / std::max<std::size_t>(1, connections) : 0;
  }
};
}  // namespace odesk::updater
