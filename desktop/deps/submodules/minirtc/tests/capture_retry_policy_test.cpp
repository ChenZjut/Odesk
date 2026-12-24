#include "media/video/encode/wmf/capture_retry_policy.h"

int main() {
  using namespace minirtc::wmf;
  using namespace std::chrono_literals;
  CaptureRetryPolicy retry;
  auto now = CaptureRetryPolicy::Clock::time_point{} + 100s;
  if (!retry.Select(1, true) || retry.pending()) return 1;
  for (int delay : {15, 30, 60, 120, 240, 300, 300}) {
    retry.Failed(now);
    if (retry.Select(1, true) || retry.DelaySeconds(now) != delay) return 2;
    now += std::chrono::seconds(delay);
    if (retry.Ready(now - 1ms) || !retry.Ready(now)) return 3;
  }
  retry.Adopted(now);
  if (retry.Ready(now + 1h)) return 4;
  now += 61s;
  retry.Failed(now);
  if (retry.DelaySeconds(now) != 15) return 5;
  if (!retry.Select(2, false) || retry.pending()) return 6;
  for (int delay : {10, 20, 40, 60}) {
    retry.Failed(now);
    if (retry.DelaySeconds(now) != delay) return 7;
    now += std::chrono::seconds(delay);
  }
  retry.Select(3, true);
  for (int i = 0; i < 4; ++i) {
    retry.Adopted(now);
    now += 1s;
    retry.Failed(now);
  }
  if (retry.DelaySeconds(now) != 300) return 8;
  // Four recent failures can straddle the end of the first minute.
  retry.Select(4, true);
  for (auto elapsed : {0s, 50s, 55s, 61s, 65s}) {
    retry.Adopted(now + elapsed);
    retry.Failed(now + elapsed);
  }
  if (retry.DelaySeconds(now + 65s) != 300) return 10;
  if (!RetryAmdAvcAt30(true, true, 60, true) ||
      RetryAmdAvcAt30(false, true, 60, true) || RetryAmdAvcAt30(true, false, 60, true) ||
      RetryAmdAvcAt30(true, true, 30, true) || RetryAmdAvcAt30(true, true, 60, false))
    return 9;
  return 0;
}
