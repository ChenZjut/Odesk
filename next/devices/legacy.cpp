#include "devices/legacy.hpp"
#include <string.h>

namespace odesk::devices {
namespace {
bool decimal(const char* text, Number& result) {
    result = 0;
    if (!*text) return false;
    while (*text) {
        unsigned digit = unsigned(*text++ - '0');
        if (digit > 9 || result > (UINT64_MAX-digit)/10) return false;
        result = result*10 + digit;
    }
    return true;
}
template<size_t N> bool copy(char (&out)[N], const char* s) {
    size_t n = strlen(s);
    if (!n || n >= N) return false;
    for (size_t i = 0; i < n; ++i) if (uint8_t(s[i]) < 32 || s[i] == 127) return false;
    memcpy(out, s, n + 1);
    return true;
}
} // namespace

bool begin_legacy(FILE* input) {
    char header[16];
    return input && fgets(header, sizeof(header), input) && !strcmp(header, "OD04-1\n");
}
Read read_legacy(FILE* file, Candidate& out) {
    out = {};
    char line[640];
    if (!file) return Read::invalid;
    if (!fgets(line, sizeof(line), file)) return feof(file) && !ferror(file) ? Read::end : Read::invalid;
    char* columns[9]{line};
    for (int i = 1; i < 9; ++i) {
        char* tab = strchr(columns[i-1], '\t');
        if (!tab) return Read::invalid;
        *tab = 0;
        columns[i] = tab+1;
    }
    auto* end = strchr(columns[8], '\n');
    if (!end) return Read::invalid;
    *end = 0;
    Candidate next{};
    Number port;
    Fingerprint unused;
    if (!copy(next.bucket, columns[0]) || (strcmp(columns[0], "unscoped") && !fingerprint(columns[0], unused)) ||
        !copy(next.locator, columns[2]) || !decimal(columns[3], port) || port > 65535 ||
        !decimal(columns[4], next.when) ||
        (strcmp(columns[5], "-") && !copy(next.alias, columns[5])) ||
        (strcmp(columns[6], "-") && !copy(next.group, columns[6]))) return Read::invalid;
    next.rejected = !strcmp(columns[7], "rejected");
    if (!next.rejected && strcmp(columns[7], "verify") && strcmp(columns[7], "absent")) return Read::invalid;
    next.port = uint16_t(port);
    if (!strcmp(columns[8], "speed")) next.picture = Picture::speed;
    else if (!strcmp(columns[8], "quality")) next.picture = Picture::quality;
    else if (!strcmp(columns[8], "balanced")) next.picture = Picture::balanced;
    else if (strcmp(columns[8], "inherit")) return Read::invalid;
    const bool key = !strcmp(columns[1], "compare_key");
    const bool visitor = !strcmp(columns[1], "visitor");
    const bool incoming = !strcmp(columns[1], "incoming_cloud");
    if (!key && !visitor && !incoming && strcmp(columns[1], "cloud_id") && strcmp(columns[1], "lan_direct"))
        return Read::invalid;
    if ((port != 0) != !strcmp(columns[1], "lan_direct") || (!key && !next.when)) return Read::invalid;
    next.direction = (key || visitor || incoming) ? Direction::incoming : Direction::outgoing;
    next.eligible = !key && !visitor && strcmp(next.bucket, "unscoped") != 0;
    out = next;
    return next.eligible ? Read::history : Read::review_only;
}

bool adopt(Directory& dir, const Binding& b, const Candidate& row, const Mapping& mapping, Review review) {
    Fingerprint bucket;
    if (!row.eligible || review != Review::confirmed || mapping.owner != b.profile ||
        mapping.destination != b.key.service ||
        !fingerprint(row.bucket, bucket) || bucket != mapping.old_bucket ||
        row.direction != b.key.direction || !dir.current(b) ||
        (row.port != 0) != (b.key.service.realm == Realm::lan)) return false;
    Target target{};
    if (!parse(b.key.service, row.locator, target, row.port) || target.port != row.port ||
        target != dir.find(b.key)->target)
        return false;
    return dir.import_history(b, row.when, row.alias, row.group, row.picture);
}
} // namespace odesk::devices
