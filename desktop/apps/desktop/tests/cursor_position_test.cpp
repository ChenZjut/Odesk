#include <iostream>
#include <vector>

#include <remote_action.h>

#include "captured_cursor_image.h"
#include "cursor_image.h"
#include "cursor_position.h"
#include "cursor_presentation.h"
#include "display_info.h"

namespace {

bool Expect(bool condition, const char* message) {
  if (condition) return true;
  std::cerr << message << '\n';
  return false;
}

}  // namespace

int main() {
  const std::vector<odesk::DisplayInfo> displays = {
      odesk::DisplayInfo("Test Display", 0, 0, 1920, 1080)};
  odesk::CursorState normalized_cursor{};
  bool ok = Expect(
      odesk::NormalizeCursorPosition(960.0, 540.0, displays, 0,
                                         &normalized_cursor) &&
          normalized_cursor.position_valid &&
          normalized_cursor.x == 0.5f && normalized_cursor.y == 0.5f,
      "cursor position should use continuous display extents");
  odesk::CursorImageCache<int> images;
  for (int id = 1; id <= 64; ++id) images.Insert(id, id);
  ok &= Expect(images.Touch(1), "the existing cursor image should be reusable");
  images.Insert(65, 65);
  ok &= Expect(images.Find(1) && !images.Find(2) && images.Find(65),
               "eviction must follow wire reference order");
  images.Clear();
  ok &= Expect(!images.Find(1) && !images.Find(65),
               "a new connection must start with an empty cursor cache");
  ok &= Expect(odesk::StraightCursorChannel(64, 128) == 128 &&
                   odesk::StraightCursorChannel(32, 128) == 64 &&
                   odesk::StraightCursorChannel(255, 0) == 0,
               "premultiplied cursor channels must convert to straight RGBA");

  using Mode = odesk::CursorRenderMode;
  using Shape = odesk::RemoteCursorShape;
  odesk::CursorPresentation presentation;
  auto suppressed = [&](bool enabled) {
    presentation.Observe(normalized_cursor, 100);
    const auto shape = enabled ? presentation.Resolve(101, odesk::HostPlatform::Windows)
                               : Shape::default_cursor;
    return odesk::CursorPresentation::SuppressCursor(normalized_cursor, shape);
  };
  normalized_cursor.shape = Shape::pointer;
  normalized_cursor.visible = true;
  normalized_cursor.render_mode = Mode::embedded;
  ok &= Expect(suppressed(true),
               "embedded must take priority over the compatibility visible flag");
  ok &= Expect(suppressed(false),
               "embedded must suppress the local pointer with remote cursor disabled");
  normalized_cursor.render_mode = Mode::hidden;
  ok &= Expect(suppressed(true),
               "hidden must suppress a cached cursor image");
  ok &= Expect(!suppressed(false),
               "a hidden remote cursor must not hide the local pointer when disabled");
  normalized_cursor.render_mode = Mode::separate;
  ok &= Expect(!suppressed(true),
               "visible separate cursor should use its bitmap or semantic fallback");
  return ok ? 0 : 1;
}
