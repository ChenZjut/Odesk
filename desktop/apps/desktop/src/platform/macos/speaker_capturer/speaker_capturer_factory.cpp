#include "speaker_capturer_factory.h"

#include "speaker_capturer_macosx.h"

namespace odesk {

SpeakerCapturer* SpeakerCapturerFactory::Create() {
  return new SpeakerCapturerMacosx();
}

}  // namespace odesk
