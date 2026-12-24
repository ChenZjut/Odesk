/*
 * @Author: DI JUNKUN
 * @Date: 2026-12-01
 * Copyright (c) 2026 by DI JUNKUN, All Rights Reserved.
 */

#ifndef _MACOS_MODIFIER_SWAP_H_
#define _MACOS_MODIFIER_SWAP_H_

#include <remote_action.h>

#include <algorithm>
#include <cstddef>
#include <vector>

namespace odesk {

class MacosModifierSwap {
 public:
#if defined(_WIN32) || defined(__APPLE__) || \
    (defined(__linux__) && !defined(__OHOS__))
  static constexpr bool kSupported = true;
#else
  static constexpr bool kSupported = false;
#endif

  // Windows and Linux controllers swap for macOS hosts. A macOS controller
  // swaps for Windows and Linux hosts.
  static constexpr bool AppliesTo(HostPlatform remote) {
#if defined(__APPLE__)
    return kSupported && (remote == HostPlatform::Windows ||
                          remote == HostPlatform::Linux);
#else
    return kSupported && remote == HostPlatform::MacOS;
#endif
  }

  bool SwapsCurrentChord() const { return swap_ && held_ != 0; }

  // A physical Control on a Mac normally means Win after the optional
  // Ctrl/Cmd swap. Do not publish Win until the chord is known. In particular
  // the clipboard ACK may arrive much later than the physical key-up.
  void PreferClipboardControl() {
    if (pending_control_) swap_ = false;
  }

  // Returns false to withhold this edge. Prefix edges must precede the
  // action on the same reliable keyboard stream, including legacy displays.
  bool RouteWindowsShortcut(RemoteAction& action, bool requested, bool cancelling,
                            std::vector<Key>& prefix, bool alt_pressed = false) {
    if (action.type == ControlType::keyboard_state) {
      if (pending_control_) {
        auto& state = action.ks;
        const auto count = (std::min)(state.pressed_count, kMaxKeyboardStateKeys);
        auto* begin = state.pressed_keys;
        auto* end = std::remove_if(begin, begin + count, [&](const auto& key) {
          return key.key_value == pending_control_;
        });
        state.pressed_count = static_cast<std::size_t>(end - begin);
        if (state.pressed_count == count) pending_control_ = 0;
      }
      Apply(action, requested);
      if (pending_control_) held_ |= Lookup(pending_control_)->mask;
      return true;
    }
    const bool key = action.type == ControlType::keyboard;
    const bool down = key && action.k.flag == KeyFlag::key_down;
    const auto vk = key ? action.k.key_value : 0;
    const bool clipboard = down && !alt_pressed && (vk == 'C' || vk == 'X' || vk == 'V');
    const bool control = vk == 0x11 || vk == 0xA2 || vk == 0xA3;
    if (down && control && requested && !held_) {
      pending_control_ = vk;
      Apply(action, true);
      return false;
    }
    if (pending_control_) {
      if (down && vk == pending_control_) return false;
      if (!key && (action.type != ControlType::mouse || action.m.flag == MouseFlag::move))
        return true;
      if (key && !down && vk != pending_control_) return true;
      if (cancelling) {
        held_ &= ~Lookup(pending_control_)->mask;
        const bool discard = vk == pending_control_;
        pending_control_ = 0;
        if (discard) return false;
      } else {
        if (clipboard) PreferClipboardControl();
        const auto& mapped = Lookup(pending_control_)->remote;
        prefix.push_back(swap_ ? Key{mapped.key_value, mapped.scan_code, mapped.extended, key_down}
                               : Key{pending_control_, 0x1D, pending_control_ == 0xA3, key_down});
        pending_control_ = 0;
      }
    }
    // The user can hold Control across several shortcuts. If a previous
    // shortcut already sent Win, put Ctrl down before releasing Win so the
    // release cannot act like a standalone Start-menu tap.
    if (clipboard && swap_ && held_ && !(held_ & (8 | 16))) {
      for (const auto code : {0x11u, 0xA2u, 0xA3u}) {
        const auto* mapping = Lookup(code);
        if (!(held_ & mapping->mask)) continue;
        prefix.push_back({code, 0x1D, code == 0xA3, key_down});
        const auto& win = mapping->remote;
        prefix.push_back({win.key_value, win.scan_code, win.extended, key_up});
      }
      swap_ = false;
    }
    Apply(action, requested);
    return true;
  }

  // A chord keeps the same mapping until all Ctrl and Win/Super keys are up.
  // This also prevents two physical keys mapping to the same remote key
  // when the preference or the reported host platform changes mid-chord.
  bool Apply(RemoteAction& action, bool requested) {
    if (held_ == 0) swap_ = requested;
    if (action.type == ControlType::keyboard) {
      auto& key = action.k;
      const auto* mapping = Lookup(key.key_value);
      if (!mapping) return false;
      if (key.flag == KeyFlag::key_down)
        held_ |= mapping->mask;
      else
        held_ &= ~mapping->mask;
      if (!swap_) return false;
      key.key_value = mapping->remote.key_value;
      key.scan_code = mapping->remote.scan_code;
      key.extended = mapping->remote.extended;
      return true;
    }
    if (action.type != ControlType::keyboard_state) return false;

    held_ = 0;
    auto& state = action.ks;
    const auto count = (std::min)(state.pressed_count, kMaxKeyboardStateKeys);
    std::size_t written = 0;
    for (std::size_t i = 0; i < count; ++i) {
      auto key = state.pressed_keys[i];
      if (const auto* mapping = Lookup(key.key_value)) {
        held_ |= mapping->mask;
        if (swap_) {
          key = mapping->remote;
          // Generic and left Ctrl both map to left Command.
          const auto* begin = state.pressed_keys;
          if (std::any_of(begin, begin + written, [&](const auto& previous) {
                return previous.key_value == key.key_value;
              })) continue;
        }
      }
      state.pressed_keys[written++] = key;
    }
    state.pressed_count = written;
    return swap_ && held_ != 0;
  }

 private:
  struct Mapping {
    std::size_t physical;
    unsigned mask;
    KeyboardStateKey remote;
  };

  static const Mapping* Lookup(std::size_t key) {
    static constexpr Mapping mappings[] = {
        {0x11, 1, {0x5B, 0x5B, true}},   // Generic Control -> left Command
        {0xA2, 2, {0x5B, 0x5B, true}},   // Left Control -> left Command
        {0xA3, 4, {0x5C, 0x5C, true}},   // Right Control -> right Command
        {0x5B, 8, {0xA2, 0x1D, false}},  // Left Win -> left Control
        {0x5C, 16, {0xA3, 0x1D, true}},  // Right Win -> right Control
    };
    for (const auto& mapping : mappings)
      if (mapping.physical == key) return &mapping;
    return nullptr;
  }

  unsigned held_ = 0;
  std::size_t pending_control_ = 0;
  bool swap_ = false;
};

}  // namespace odesk

#endif
