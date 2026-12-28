#pragma once
#include "adapters/screen/platform.hpp"

namespace odesk::screen {
class Duplication {
    struct State;
    State* state = nullptr;
    // Lifetime of the consent card, independent of DXGI or transport rebuilds.
    // Only the capture thread writes/reads the GPU binding. The UI checks the
    // immutable output and monitor interface selected before prompting.
    wchar_t approved[128]{}, output[32]{};
    uint32_t gpu_low = 0;
    int32_t gpu_high = 0;
    bool gpu_bound = false;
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
    bool release();
    void close();
    bool idle() const { return state == nullptr; }
    Pointer pointer{};
};
} // namespace odesk::screen
