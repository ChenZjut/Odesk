#include "screen_capturer_factory.h"

#include "screen_capturer_win.h"

namespace odesk {

ScreenCapturer* ScreenCapturerFactory::Create() {
  return new ScreenCapturerWin();
}

}  // namespace odesk
