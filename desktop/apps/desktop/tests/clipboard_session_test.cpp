#include <chrono>
#include <string>
#include <vector>

#include "gui/features/clipboard/clipboard_text_channels.h"

int main() {
  namespace clip = odesk::web_clipboard;
  using Channels = odesk::ClipboardTextChannels;
  using namespace std::chrono_literals;
  const auto hello = clip::Frame(clip::kHello, 0, clip::kVersion);
  if (!clip::IsHello(hello.data(), hello.size())) return 1;
  for (const auto& bad : {hello.substr(0, 15), hello + "a",
                          clip::Frame(clip::kHello, 1, clip::kVersion),
                          clip::Frame(clip::kHello, 0, clip::kVersion + 1),
                          clip::Frame(clip::kHello, 0, clip::kVersion, 1),
                          clip::Frame(clip::kClear, 0, clip::kVersion)}) {
    if (clip::IsHello(bad.data(), bad.size())) return 2;
  }
  if (Channels::PasteTimeout(1) != 1250ms ||
      Channels::PasteTimeout(odesk::kMaxClipboardBytes) != 2250ms ||
      Channels::PasteTimeout(Channels::kMaxTextBytes) != 5s) return 3;

  Channels channels;
  channels.SetSupport("viewer", true, true);
  const auto first = channels.StartWrite("viewer", 1);
  if (!first) return 4;
  // Split a UTF-8 code point across the boundary.
  const auto text = std::string(clip::kChunkBytes - clip::kHeaderBytes - 1, 'x') +
                    "\xe4\xb8\xad\xf0\x9f\x98\x80";
  std::vector<std::string> frames;
  if (channels.Send("viewer", text, [&](std::string_view packet) {
        frames.emplace_back(packet);
        return true;
      }, first->id) != Channels::SendResult::Sent || frames.size() != 2) return 5;
  if (!channels.Receive("viewer", frames[0], 1, 0, {3, 4}).text.empty()) return 6;
  channels.Forget("viewer");
  if (first->state != Channels::WriteState::Rejected ||
      !channels.Receive("viewer", frames[1], 1, 0, {}).text.empty()) return 7;
  channels.SetSupport("viewer", true, true);
  const auto next = channels.StartWrite("viewer", 2);
  if (!next || next->id == first->id) return 8;
  channels.Acknowledge("viewer", first->id, true);
  if (next->state != Channels::WriteState::Pending) return 9;
  if (!channels.Receive("viewer", frames[0], 1, 0, {5, 6}).text.empty()) return 10;
  auto value = channels.Receive("viewer", frames[1], 1, 0, {});
  if (value.text != text || value.local.change != 5 || value.local.revision != 6 ||
      value.connection.expired()) return 11;
  channels.Forget("viewer");
  if (!value.connection.expired()) return 12;
  return 0;
}
