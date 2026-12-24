#include "device_controller/keyboard_layout_mode.h"
#include "gui/features/input/macos_modifier_swap.h"

#include <string_view>

int main() {
  using namespace odesk;
  MacosModifierSwap swap;
  std::vector<Key> edges;
  const auto key = [&](unsigned vk, bool down, bool enabled = true, bool cancel = false,
                       bool alt = false) {
    RemoteAction action{};
    action.type = ControlType::keyboard;
    action.k = {vk, 0, false, down ? key_down : key_up};
    if (swap.RouteWindowsShortcut(action, enabled, cancel, edges, alt)) edges.push_back(action.k);
  };
  const auto snapshot = [&](unsigned vk) {
    RemoteAction state{};
    state.type = ControlType::keyboard_state;
    state.ks.pressed_count = 1;
    state.ks.pressed_keys[0] = {vk, 0, false};
    swap.RouteWindowsShortcut(state, true, false, edges);
    return state.ks.pressed_count ? state.ks.pressed_keys[0].key_value : 0;
  };
  for (const auto ctrl : {0x11u, 0xA2u, 0xA3u}) {
    edges.clear();
    key(ctrl, true);
    if (!edges.empty() || snapshot(ctrl) || !swap.SwapsCurrentChord()) return 1;
    swap.PreferClipboardControl();
    if (snapshot(ctrl) || !edges.empty()) return 2;  // still waiting for ACK
    key('V', true);
    if (edges.size() != 2 || edges[0].key_value != ctrl || edges[0].scan_code != 0x1D ||
        edges[0].extended != (ctrl == 0xA3) || edges[1].key_value != 'V' ||
        snapshot(ctrl) != ctrl) return 3;
    key('V', false);
    key(ctrl, false);
    if (edges.size() != 4 || edges.back().key_value != ctrl || edges.back().flag != key_up)
      return 4;
  }
  edges.clear();
  key(0xA2, true);
  key(0xA2, false, true, true);  // focus lost before the letter
  if (!edges.empty()) return 5;
  key(0x5B, true);
  key('V', true);
  key('V', false);
  key(0x5B, false);
  if (edges.size() != 4 || edges.front().key_value != 0xA2 || edges.back().key_value != 0xA2)
    return 6;
  edges.clear();
  key(0xA2, true);
  key('D', true, false);  // changing preferences must not change an active chord
  key('D', false);
  if (edges.size() != 3 || edges[0].key_value != 0x5B || snapshot(0xA2) != 0x5B)
    return 7;
  key('V', true);
  if (edges.size() != 6 || edges[3].key_value != 0xA2 || edges[4].key_value != 0x5B ||
      edges[4].flag != key_up || edges[5].key_value != 'V') return 8;
  key('V', false);
  key(0xA2, false);
  edges.clear();
  key(0x5B, true, false);
  key('V', true, false);
  if (edges.size() != 2 || edges[0].key_value != 0x5B) return 9;
  key('V', false, false);
  key(0x5B, false, false);
  edges.clear();
  key(0xA4, true);
  key(0xA2, true);
  key('V', true, true, false, true);
  if (edges.size() != 3 || edges[1].key_value != 0x5B || edges[2].key_value != 'V')
    return 16;  // Option+Control+V is not a clipboard alias.
  key('V', false);
  key(0xA2, false);
  key(0xA4, false);
  edges.clear();
  key(0xA2, true);
  for (char vk : std::string_view("CXV")) {
    key(vk, true);
    key(vk, false);
  }
  key(0xA2, false);
  if (edges.size() != 8 || edges.front().key_value != 0xA2 ||
      edges.back().key_value != 0xA2 || edges.back().flag != key_up) return 17;
  edges.clear();
  key(0xA2, true);
  swap.PreferClipboardControl();
  key(0xA2, false);  // Clipboard write rejected. No V or standalone Win.
  for (const auto& edge : edges)
    if (edge.key_value != 0xA2) return 18;
  edges.clear();
  key(0xA2, true);
  key(0xA2, false);
  if (edges.size() != 2 || edges[0].key_value != 0x5B || edges[1].key_value != 0x5B ||
      edges[0].flag != key_down || edges[1].flag != key_up) return 19;

  MacImePunctuation ime;
  for (char ch : std::string_view(",.;:?!<>[]{}\\|+_"))
    if (!ime.Commit(ch)) return 10;
  if (ime.Commit('A') || ime.Commit('1') || ime.Commit(' ') || ime.Commit(0xff0c)) return 11;
  ime.PhysicalDown('N', false);
  ime.PhysicalDown('I', false);
  for (char ch : std::string_view("'-=[]/"))
    if (ime.Commit(ch)) return 12;
  ime.PhysicalDown(0x08, false);
  if (ime.Commit('[')) return 13;
  ime.PhysicalDown(0x20, false);
  if (!ime.Commit(',')) return 14;
  ime.PhysicalDown('A', false);
  ime.PhysicalDown('1', false);
  if (!ime.Commit('.')) return 15;
  for (char ch : std::string_view("ABC")) ime.PhysicalDown(ch, false);
  for (char ch : std::string_view(",.;:?!"))
    if (!ime.Commit(ch)) return 20;
  for (int i = 0; i < 3; ++i) ime.PhysicalDown(0x08, false);
  if (!ime.Commit('/') || !ime.Commit('[')) return 21;
  ime.PhysicalDown('P', false);
  ime.PhysicalDown('Y', false);
  if (ime.Commit('-') || ime.Commit('=') || ime.Commit('\'')) return 22;
  ime.PhysicalDown(0x1B, false);
  if (!ime.Commit('=') || !ime.Commit('\'')) return 23;
  return 0;
}
