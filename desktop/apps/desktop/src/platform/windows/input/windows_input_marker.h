#ifndef ODESK_COMMON_WINDOWS_INPUT_MARKER_H_
#define ODESK_COMMON_WINDOWS_INPUT_MARKER_H_

#include <cstdint>

namespace odesk {

// SendInput copies dwExtraInfo into KBDLLHOOKSTRUCT. Tag Odesk-generated
// keyboard input so the controller hook can ignore only its own injections
// while still accepting input from accessibility tools or remote sessions.
inline constexpr std::uintptr_t kInjectedKeyboardInputMarker = 0x4353444B;
inline constexpr std::uintptr_t kInjectedMouseInputMarker = 0x4353444D;

}  // namespace odesk

#endif  // ODESK_COMMON_WINDOWS_INPUT_MARKER_H_
