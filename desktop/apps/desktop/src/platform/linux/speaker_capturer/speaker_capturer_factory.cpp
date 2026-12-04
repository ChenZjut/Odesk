#include "speaker_capturer_factory.h"

#include "speaker_capturer_linux.h"

namespace odesk {

SpeakerCapturer* SpeakerCapturerFactory::Create() {
  return new SpeakerCapturerLinux();
}

}  // namespace odesk
