#pragma once
#include "adapters/screen/input.hpp"

namespace odesk::screen {
// Physical US positions for shortcuts. Ordinary characters go through AppKit's
// text system instead, so the active layout and IME own their composition.
inline bool capture_exit(unsigned code,bool control,bool option,bool capturing) {
    return capturing && control && option && (code==36 || code==76);
}
inline unsigned shortcut(unsigned code) {
    static constexpr unsigned keys[] = {
        'A','S','D','F','H','G','Z','X','C','V',0,'B','Q','W','E','R',
        'Y','T','1','2','3','4','6','5',187,'9','7',189,'8','0',221,'O',
        'U',219,'I','P',13,'L','J',222,'K',186,220,188,191,'N','M',190,
        9,32,192,8,0,27,17,17,16,0,18,17,16,18,17,0
    };
    if (code < 64) return keys[code];
    switch (code) {
        case 76: return 13;
        case 114: return 45;
        case 115: return 36;
        case 116: return 33;
        case 117: return 46;
        case 119: return 35;
        case 121: return 34;
        case 123: return 37;
        case 124: return 39;
        case 125: return 40;
        case 126: return 38;
    }
    static constexpr unsigned function[] = {122,120,99,118,96,97,98,100,101,109,103,111};
    for (unsigned i = 0; i < 12; ++i) if (function[i] == code) return 112+i;
    return 0;
}
inline bool special(unsigned key) {
    return key == 8 || key == 9 || key == 13 || key == 27 || (key >= 33 && key <= 46) ||
           (key >= 112 && key <= 123);
}
class Shortcuts {
    unsigned sent[128]{};
public:
    void reset() { for (auto& k : sent) k = 0; }
    void update(Events& events, unsigned code, bool down) {
        if (code >= 128 || !events.active()) return;
        unsigned k = down ? shortcut(code) : sent[code];
        if (!k || down == bool(sent[code])) return;
        sent[code] = down ? k : 0;
        for (unsigned i = 0; i < 128; ++i) if (i != code && sent[i] == k) return;
        events.push({k,down});
    }
};
} // namespace odesk::screen
