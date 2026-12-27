#pragma once

#include <stdint.h>

namespace odesk {
enum class Stage { idle, pending, connecting, ready };
struct View {
    Stage stage = Stage::idle;
    uint64_t target = 0;
    bool may_reuse_trust = false;
    bool can_control() const { return stage == Stage::ready; }
    bool operator==(const View&) const = default;
};
} // namespace odesk
