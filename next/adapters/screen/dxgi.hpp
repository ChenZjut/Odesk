#pragma once
#include "adapters/screen/platform.hpp"

namespace odesk::screen {
class Duplication {
    struct State;
    State* state = nullptr;
    wchar_t approved[128]{};
public:
    Duplication() = default;
    Duplication(const Duplication&) = delete;
    Duplication& operator=(const Duplication&) = delete;
    ~Duplication() { close(); }
    bool pin_primary();
    bool still_primary() const;
    void invalidate();
    bool open();
    Capture acquire(Image&);
    void release();
    void close();
    bool idle() const { return state == nullptr; }
};
} // namespace odesk::screen
