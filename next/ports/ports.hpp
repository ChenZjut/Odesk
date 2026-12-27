#pragma once

#include <stdint.h>

namespace odesk {
// Local handles, not wire IDs. Zero denotes no owner.
using Id = uint64_t;
struct Owner {
    Id attempt, session, generation, permission, display;
    bool operator==(const Owner&) const = default;
};

struct Transport {
    virtual bool open(Owner) = 0;
    virtual void close(Owner) = 0;
protected:
    ~Transport() = default;
};

struct Host {
    virtual bool can_reuse_trust(Id target) const = 0;
    virtual bool attach_notice_and_stop(Owner) = 0;
    virtual void detach(Owner) = 0;
    virtual void record_success(Owner) = 0;
protected:
    ~Host() = default;
};
} // namespace odesk
