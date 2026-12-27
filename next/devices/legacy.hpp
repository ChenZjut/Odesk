#pragma once
#include "devices/directory.hpp"

namespace odesk::devices {
enum class Read { invalid, end, history, review_only };
struct Candidate {
    char bucket[65]{}, locator[254]{}, alias[97]{}, group[97]{};
    Number when = 0;
    Direction direction{};
    uint16_t port = 0;
    bool rejected = false, eligible = false;
    Picture picture = Picture::inherit;
};
struct Mapping {
    Profile owner;
    Service destination;
    Fingerprint old_bucket;
};
bool begin_legacy(FILE*);
Read read_legacy(FILE*, Candidate&);
// Match a user-confirmed old server directory AND a newly verified live binding.
// No secret, trust exception or connection permission is imported.
bool adopt(Directory&, const Binding&, const Candidate&, const Mapping&, Review);
} // namespace odesk::devices
