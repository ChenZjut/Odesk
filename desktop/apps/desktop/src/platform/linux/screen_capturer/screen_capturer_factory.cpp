#include "screen_capturer_factory.h"

#include "screen_capturer_linux.h"

namespace odesk {

ScreenCapturer* ScreenCapturerFactory::Create() {
  return new ScreenCapturerLinux();
}

}  // namespace odesk
