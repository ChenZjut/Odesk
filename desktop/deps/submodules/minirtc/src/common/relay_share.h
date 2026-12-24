#ifndef MINIRTC_COMMON_RELAY_SHARE_H_
#define MINIRTC_COMMON_RELAY_SHARE_H_

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <map>
#include <mutex>

namespace minirtc {

// A login can only withdraw its own lease. The server already accounts for
// sessions across hosts, so combine valid advice by minimum, not by summing
// or dividing again. Only publication and expiry take the lock.
class RelayBudgetSource {
 public:
  using Clock = std::chrono::steady_clock;
  RelayBudgetSource() = default;
  RelayBudgetSource(const RelayBudgetSource&) = delete;
  RelayBudgetSource& operator=(const RelayBudgetSource&) = delete;
  ~RelayBudgetSource() { Set(0); }

  void Set(int bps, Clock::time_point now = Clock::now()) {
    if (bps != 0 && (bps < 64000 || bps > 20000000)) return;
    std::lock_guard<std::mutex> lock(mutex_);
    if (bps) leases_[this] = {bps, now + std::chrono::seconds(15)};
    else leases_.erase(this);
    Refresh(now);
  }

  static int Current(Clock::time_point now) {
    if (now.time_since_epoch().count() >= next_expiry_.load(std::memory_order_acquire)) {
      std::lock_guard<std::mutex> lock(mutex_);
      Refresh(now);
    }
    return minimum_.load(std::memory_order_relaxed);
  }

 private:
  struct Lease { int bps; Clock::time_point until; };
  static void Refresh(Clock::time_point now) {
    auto next = Clock::time_point::max();
    int minimum = 0;
    for (auto it = leases_.begin(); it != leases_.end();) {
      if (it->second.until <= now) {
        it = leases_.erase(it);
        continue;
      }
      next = std::min(next, it->second.until);
      if (!minimum || it->second.bps < minimum) minimum = it->second.bps;
      ++it;
    }
    minimum_.store(minimum, std::memory_order_relaxed);
    next_expiry_.store(next.time_since_epoch().count(), std::memory_order_release);
  }
  inline static std::mutex mutex_;
  inline static std::map<const RelayBudgetSource*, Lease> leases_;
  inline static std::atomic<Clock::rep> next_expiry_{Clock::duration::max().count()};
  inline static std::atomic<int> minimum_{0};
};

// One slot per sending transport, never per track or file. Native CC and
// Web media queues serialize their own slot.
class RelayShare {
 public:
  RelayShare() = default;
  RelayShare(const RelayShare&) = delete;
  RelayShare& operator=(const RelayShare&) = delete;
  ~RelayShare() { Update(0, false); }

  using Clock = RelayBudgetSource::Clock;
  int Update(int pool_bps, bool sending, Clock::time_point now = Clock::now()) {
    const bool join = pool_bps > 0 && sending;
    if (active_ != join) {
      if (join) participants_.fetch_add(1, std::memory_order_relaxed);
      else participants_.fetch_sub(1, std::memory_order_relaxed);
      active_ = join;
    }
    if (pool_bps <= 0) return 0;
    // Price a potential first frame even when this connection is still idle.
    const int count = participants_.load(std::memory_order_relaxed) + (join ? 0 : 1);
    const int local = std::max(1, pool_bps / std::max(1, count));
    const int server = RelayBudgetSource::Current(now);
    return server > 0 ? std::min(local, server) : local;
  }

 private:
  inline static std::atomic<int> participants_{0};
  bool active_ = false;
};
}  // namespace minirtc

#endif
