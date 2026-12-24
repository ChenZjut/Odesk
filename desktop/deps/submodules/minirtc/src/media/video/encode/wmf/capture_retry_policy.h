#pragma once

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>

namespace minirtc::wmf {

// A new D3D11 device on the same physical adapter is common after DXGI
// recovery. It must not reset the cooldown for a failed hardware encoder.
class CaptureRetryPolicy {
 public:
  using Clock = std::chrono::steady_clock;
  bool Select(uint64_t adapter, bool amd) {
    if (adapter && adapter == adapter_ && amd == amd_) return false;
    *this = {};
    adapter_ = adapter;
    amd_ = amd;
    return true;
  }
  void Failed(Clock::time_point now) {
    using namespace std::chrono;
    // A minute on hardware is a new incident. A successful probe followed
    // immediately by another failure must not reset the backoff.
    if (!pending_ && now - adopted_ >= seconds(60)) {
      count_ = 0;
      step_ = 0;
    }
    // Retain the rolling one-minute oscillation guard across probe adoption.
    const bool oscillating = count_ == recent_.size() &&
                             now - recent_[next_] <= seconds(60);
    recent_[next_] = now;
    next_ = (next_ + 1) % recent_.size();
    if (count_ < recent_.size()) ++count_;
    const int delay = amd_ ? std::min(300, 15 << step_) : std::min(60, 10 << step_);
    step_ = std::min(5, step_ + 1);
    due_ = now + seconds(oscillating ? 300 : delay);
    pending_ = true;
  }
  void Adopted(Clock::time_point now) {
    pending_ = false;
    adopted_ = now;
  }
  bool pending() const { return pending_; }
  bool Ready(Clock::time_point now) const { return pending_ && now >= due_; }
  int DelaySeconds(Clock::time_point now) const {
    return static_cast<int>(std::chrono::duration_cast<std::chrono::seconds>(due_ - now).count());
  }

 private:
  uint64_t adapter_ = 0;
  Clock::time_point due_{}, adopted_{};
  std::array<Clock::time_point, 3> recent_{};
  std::size_t next_ = 0, count_ = 0;
  int step_ = 0;
  bool amd_ = false, pending_ = false;
};

inline bool RetryAmdAvcAt30(bool amd, bool desktop_avc, int fps, bool rejected_type) {
  return amd && desktop_avc && fps > 30 && rejected_type;
}
}  // namespace minirtc::wmf
