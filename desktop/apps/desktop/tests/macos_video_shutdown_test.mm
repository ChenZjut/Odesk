#import <Foundation/Foundation.h>
#import <dispatch/dispatch.h>

#include "platform/macos/gui/video_frame_scheduler.h"

// Use a marker on the scheduler's serial main queue so a passing test proves
// the earlier blocks actually ran. Bound the wait if the run loop stalls.
static bool DrainMainQueue() {
  __block bool done = false;
  dispatch_async(dispatch_get_main_queue(), ^{ done = true; });
  NSDate* deadline = [NSDate dateWithTimeIntervalSinceNow:2.0];
  while (!done && [deadline timeIntervalSinceNow] > 0) {
    [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode
                         beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
  }
  return done;
}

int main() {
  @autoreleasepool {
    int stale = 0, presented = 0;
    std::function<void()> late;
    {
      odesk::MacVideoFrameScheduler frames;
      frames.Start([&](double) { ++stale; });
      frames.SetEnabled(true);
      auto first = frames.Notifier();
      first();
      frames.Stop();
      frames.Stop();
      if (frames.IsRunning()) return 1;

      frames.Start([&](double) { ++presented; });
      frames.SetEnabled(true);
      first();
      late = frames.Notifier();
      late();
      late();
      if (!DrainMainQueue() || stale || presented != 1) return 2;
      late();  // Destroy with a frame already queued.
    }
    late();  // A decoder can still hold its copy after destruction.
    if (!DrainMainQueue() || stale || presented != 1) return 3;
  }
  return 0;
}
