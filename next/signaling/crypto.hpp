#pragma once
#include <stdint.h>
#include <stddef.h>

namespace odesk::signaling {
// Uncompressed P-256 public key and WebCrypto's fixed-width r || s.
struct Signature {
    uint8_t key[65]{}, signature[64]{};
};
bool nonce(uint8_t (&out)[32]);
bool verify(const uint8_t (&pin)[32], const Signature&, const uint8_t*, size_t);
} // namespace odesk::signaling
