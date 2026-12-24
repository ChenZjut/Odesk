/*
 * @Author: DI JUNKUN
 * @Date: 2026-12-10
 * Copyright (c) 2026 by DI JUNKUN, All Rights Reserved.
 */

#ifndef _BULK_DATA_CHANNEL_H_
#define _BULK_DATA_CHANNEL_H_

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <map>
#include <mutex>
#include <string_view>

namespace minirtc {

inline bool IsBulkDataChannel(std::string_view name) {
  return name == "file" || name == "clipboard_files";
}

inline constexpr unsigned kBulkWindowSegments = 4096;
inline constexpr unsigned kInitialBulkBytesPerSecond = 256 * 1024;

// Each KCP sender still estimates its own delivery rate. A single bucket
// bounds the sum of new segments and repairs leaving this connection.
class BulkPacer {
 public:
  using Clock = std::chrono::steady_clock;
  struct Share {
    unsigned bytes_per_second;
    size_t overhead;
    bool pause_new;
  };

  // Inputs are wire bitrates. Lend unused video capacity to files without
  // subtracting borrowed bandwidth from the next encoder allocation.
  int64_t Allocate(int64_t target_bps, int64_t audio_bps, int64_t control_bps,
                   int64_t video_bps, bool idle, int64_t queue_ms,
                   bool pressure, size_t overhead,
                   Clock::time_point now = Clock::now(), int relay_budget_bps = 0,
                   bool receiving_video = false) {
    const bool bounded = relay_budget_bps > 0;
    if (bounded) target_bps = std::min<int64_t>(target_bps, relay_budget_bps);
    const int64_t priority_bps = audio_bps + control_bps;
    const int64_t available = std::max<int64_t>(0, target_bps - priority_bps);
    bool pause = queue_ms >= 50 || pressure || (bounded && available < kMinRate * 8);
    {
      std::lock_guard lock(mutex_);
      if (!bounded) {
        draining_ = false;
        resume_at_ = {};
      } else {
        // A short 10 fps frame can take 50+ ms to drain. Let files
        // progress in its tail instead of extending the hold every frame.
        if (pressure || queue_ms >= 100)
          resume_at_ = now + std::chrono::milliseconds(200);
        draining_ = queue_ms >= 50 || (draining_ && queue_ms >= 20);
        pause = pause || draining_ || now < resume_at_;
      }
    }
    // Steady Opus/RED traffic is independent of video GCC. Let KCP probe
    // on delivery and RTT only when control traffic is quiet and at least
    // half the estimated path remains available after priority traffic.
    const bool allow_probe = idle && queue_ms == 0 && control_bps < 32000 &&
                             priority_bps <= target_bps / 2;
    // Reserve a small progress rate only while a file is backlogged. When
    // screen updates stop, GCC may be application-limited for many seconds.
    // Healthy constrained relay: reserve at most 1/8 of the target, up to
    // 32 KiB/s. Respect the allocator's combined 50% priority ceiling.
    int64_t floor = std::min<int64_t>(available, kMinRate * 8);
    if (bounded && queue_ms < 20) {
      const int64_t headroom = target_bps / 2 - priority_bps;
      floor = std::max(floor, std::min<int64_t>(
          {target_bps / 8, 32 * 1024 * 8, headroom}));
    }
    // A viewer uploading a file has little local video traffic. The reverse
    // desktop stream still uses the same TURN egress, so don't borrow its share.
    const int64_t spare = bounded && receiving_video
        ? floor : std::max(floor, available - video_bps);
    constexpr unsigned kMaxRate = 512u * 1024 * 1024;
    const unsigned rate = pause ? kMinRate
        : bounded && queue_ms >= 20 ? kMinRate
        : allow_probe && !bounded ? kMaxRate
        : static_cast<unsigned>(std::min<int64_t>(kMaxRate,
                                      spare / (queue_ms >= 20 ? 16 : 8)));
    SetBudget(rate, pause, overhead, now);
    std::lock_guard lock(mutex_);
    return !pause && !active_.empty() &&
                   now - last_demand_ < std::chrono::milliseconds(bounded ? 500 : 250)
               ? floor : 0;
  }

  void OnDelivery(Clock::time_point now = Clock::now()) {
    std::lock_guard lock(mutex_);
    last_delivery_ = now;
  }

  bool HasDemand(Clock::time_point now = Clock::now()) {
    std::lock_guard lock(mutex_);
    return !active_.empty() && now - last_demand_ < std::chrono::seconds(1);
  }

  struct Stats {
    unsigned limit_bytes_per_second;
    uint64_t spent_bytes_per_second;
    bool paused;
  };
  Stats Sample(Clock::time_point now = Clock::now()) {
    std::lock_guard lock(mutex_);
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
        now - sample_start_).count();
    const auto spent = ms > 0 ? spent_bytes_ * 1000 / ms : 0;
    sample_start_ = now;
    spent_bytes_ = 0;
    return {rate_, spent, pause_new_};
  }

  void SetBudget(unsigned bytes_per_second, bool pause_new, size_t overhead,
                 Clock::time_point now = Clock::now()) {
    std::lock_guard lock(mutex_);
    Refill(now);
    overhead_ = overhead;
    pause_new_ = pause_new;
    // Cut immediately. Start cold after idle and ramp once per time interval,
    // independently of the number of channels and the CCFB reporting rate.
    if (now - last_demand_ >= std::chrono::seconds(1)) {
      rate_ = kInitialBulkBytesPerSecond;
      last_growth_ = now;
    } else if (now - last_growth_ >= std::chrono::milliseconds(25)) {
      rate_ += rate_ / 2;
      last_growth_ = now;
    }
    // Multiple newly opened channels cannot multiply the cold-start rate
    // before we have evidence of delivery on this path.
    if (now - last_delivery_ >= std::chrono::seconds(1))
      rate_ = std::min(rate_, kInitialBulkBytesPerSecond);
    rate_ = std::clamp(rate_, kMinRate, std::max(kMinRate, bytes_per_second));
    tokens_ = std::min(tokens_, Capacity());
  }

  Share GetShare(uint32_t ssrc, unsigned delivery_rate, Clock::time_point now) {
    std::lock_guard lock(mutex_);
    last_demand_ = now;
    active_[ssrc] = now;
    // Two channels sharing 8 KiB/s need over 300 ms per full packet.
    const auto expiry = std::chrono::milliseconds(rate_ < 32768 ? 500 : 100);
    for (auto it = active_.begin(); it != active_.end();) {
      if (now - it->second >= expiry)
        it = active_.erase(it);
      else
        ++it;
    }
    const unsigned share = rate_ / static_cast<unsigned>(active_.size());
    return {std::min(delivery_rate, share), overhead_, pause_new_};
  }

  // Return the wait until sufficient credit is available. Do not reserve
  // future credit: a sudden cut must also apply to already queued repairs.
  std::chrono::microseconds Spend(size_t bytes, Clock::time_point now) {
    std::lock_guard lock(mutex_);
    Refill(now);
    if (tokens_ >= bytes) {
      tokens_ -= bytes;
      spent_bytes_ += bytes;
      return std::chrono::microseconds::zero();
    }
    return std::chrono::microseconds(
        1 + static_cast<int64_t>((bytes - tokens_) * 1000000 / rate_));
  }

 private:
  static constexpr unsigned kMinRate = 8192;  // Drain repairs even during a pause.
  double Capacity() const { return std::max(2048u, rate_ / 500); }
  void Refill(Clock::time_point now) {
    if (now <= last_refill_) return;
    tokens_ = std::min(Capacity(), tokens_ +
        std::chrono::duration<double>(now - last_refill_).count() * rate_);
    last_refill_ = now;
  }

  std::mutex mutex_;
  unsigned rate_ = kInitialBulkBytesPerSecond;
  size_t overhead_ = 28;
  bool pause_new_ = false;
  bool draining_ = false;
  double tokens_ = 1500;
  Clock::time_point last_refill_ = Clock::now();
  Clock::time_point sample_start_ = last_refill_;
  uint64_t spent_bytes_ = 0;
  Clock::time_point last_growth_ = last_refill_;
  Clock::time_point last_demand_{}, last_delivery_{};
  Clock::time_point resume_at_{};
  std::map<uint32_t, Clock::time_point> active_;
};

}  // namespace minirtc

#endif
