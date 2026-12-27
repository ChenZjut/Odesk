#include "signaling/crypto.hpp"
#include <string.h>
#if defined(ODESK_CROSS_INSPECT)
#elif defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <bcrypt.h>
#elif defined(__APPLE__)
#include <Security/Security.h>
#include <CommonCrypto/CommonDigest.h>
#else
#include <openssl/evp.h>
#include <openssl/rand.h>
#include <openssl/x509.h>
#endif

namespace odesk::signaling {
#if defined(ODESK_CROSS_INSPECT)
// Zig object inspection without a target sysroot. Never accept a login in that build.
bool nonce(uint8_t (&)[32]) { return false; }
bool verify(const uint8_t (&)[32], const Signature&, const uint8_t*, size_t) { return false; }
#elif defined(_WIN32)
bool nonce(uint8_t (&out)[32]) {
    return BCryptGenRandom(nullptr, out, sizeof(out), BCRYPT_USE_SYSTEM_PREFERRED_RNG) == 0;
}
static bool hash(BCRYPT_ALG_HANDLE sha, const uint8_t* data, ULONG size, uint8_t (&out)[32]) {
    BCRYPT_HASH_HANDLE handle = nullptr;
    if (BCryptCreateHash(sha, &handle, nullptr, 0, nullptr, 0, 0) != 0) return false;
    bool ok = BCryptHashData(handle, const_cast<PUCHAR>(data), size, 0) == 0 &&
        BCryptFinishHash(handle, out, sizeof(out), 0) == 0;
    BCryptDestroyHash(handle);
    return ok;
}
bool verify(const uint8_t (&pin)[32], const Signature& s, const uint8_t* data, size_t size) {
    if (s.key[0] != 4 || size > UINT32_MAX) return false;
    BCRYPT_ALG_HANDLE sha = nullptr, ec = nullptr;
    BCRYPT_KEY_HANDLE key = nullptr;
    struct Blob { BCRYPT_ECCKEY_BLOB header; uint8_t xy[64]; };
    Blob blob{{BCRYPT_ECDSA_PUBLIC_P256_MAGIC, 32}, {}};
    memcpy(blob.xy, s.key+1, 64);
    uint8_t digest[32]{};
    bool ok = BCryptOpenAlgorithmProvider(&sha, BCRYPT_SHA256_ALGORITHM, nullptr, 0) == 0 &&
        hash(sha, s.key, 65, digest) &&
        memcmp(pin, digest, 32) == 0 &&
        hash(sha, data, ULONG(size), digest) &&
        BCryptOpenAlgorithmProvider(&ec, BCRYPT_ECDSA_P256_ALGORITHM, nullptr, 0) == 0 &&
        BCryptImportKeyPair(ec, nullptr, BCRYPT_ECCPUBLIC_BLOB, &key,
                            reinterpret_cast<PUCHAR>(&blob), sizeof(blob), 0) == 0 &&
        BCryptVerifySignature(key, nullptr, digest, 32, const_cast<PUCHAR>(s.signature), 64, 0) == 0;
    if (key) BCryptDestroyKey(key);
    if (ec) BCryptCloseAlgorithmProvider(ec, 0);
    if (sha) BCryptCloseAlgorithmProvider(sha, 0);
    return ok;
}
#else
// Security.framework and EVP expect an ASN.1 SEQUENCE of two positive INTEGERs.
static size_t integer(uint8_t* out, const uint8_t* bytes) {
    size_t n = 32;
    while (n > 1 && !*bytes) { ++bytes; --n; }
    const unsigned pad = *bytes >> 7;
    out[0] = 2;
    out[1] = uint8_t(n + pad);
    if (pad) out[2] = 0;
    memcpy(out+2+pad, bytes, n);
    return 2 + n + pad;
}
static size_t der(uint8_t (&out)[72], const Signature& proof) {
    size_t n = integer(out+2, proof.signature);
    n += integer(out+2+n, proof.signature+32);
    out[0] = 0x30;
    out[1] = uint8_t(n);
    return n+2;
}
#if defined(__APPLE__)
bool nonce(uint8_t (&out)[32]) {
    return SecRandomCopyBytes(kSecRandomDefault, sizeof(out), out) == errSecSuccess;
}
bool verify(const uint8_t (&pin)[32], const Signature& s, const uint8_t* data, size_t size) {
    uint8_t digest[32]{}, encoded[72]{};
    if (s.key[0] != 4 || !CC_SHA256(s.key, 65, digest) || memcmp(pin, digest, 32)) return false;
    const void* keys[] = {kSecAttrKeyType, kSecAttrKeyClass};
    const void* vals[] = {kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeyClassPublic};
    auto attrs = CFDictionaryCreate(nullptr, keys, vals, 2, nullptr, nullptr);
    auto raw = CFDataCreate(nullptr, s.key, 65);
    auto key = raw && attrs ? SecKeyCreateWithData(raw, attrs, nullptr) : nullptr;
    auto msg = CFDataCreate(nullptr, data, CFIndex(size));
    auto sig = CFDataCreate(nullptr, encoded, CFIndex(der(encoded, s)));
    bool ok = key && msg && sig &&
        SecKeyVerifySignature(key, kSecKeyAlgorithmECDSASignatureMessageX962SHA256, msg, sig, nullptr);
    if (key) CFRelease(key);
    if (msg) CFRelease(msg);
    if (sig) CFRelease(sig);
    if (raw) CFRelease(raw);
    if (attrs) CFRelease(attrs);
    return ok;
}
#else
bool nonce(uint8_t (&out)[32]) { return RAND_bytes(out, sizeof(out)) == 1; }
bool verify(const uint8_t (&pin)[32], const Signature& s, const uint8_t* data, size_t size) {
    uint8_t digest[32]{}, encoded[72]{};
    if (s.key[0] != 4 || EVP_Digest(s.key, 65, digest, nullptr, EVP_sha256(), nullptr) != 1 ||
        memcmp(pin, digest, 32)) return false;
    // SubjectPublicKeyInfo prefix for id-ecPublicKey with prime256v1.
    uint8_t spki[91] = {0x30,0x59,0x30,0x13,0x06,0x07,0x2a,0x86,0x48,0xce,0x3d,0x02,0x01,
                         0x06,0x08,0x2a,0x86,0x48,0xce,0x3d,0x03,0x01,0x07,0x03,0x42,0x00};
    memcpy(spki+26, s.key, 65);
    const unsigned char* cursor = spki;
    auto* key = d2i_PUBKEY(nullptr, &cursor, sizeof(spki));
    auto* ctx = EVP_MD_CTX_new();
    const auto length = der(encoded, s);
    bool ok = key && ctx && EVP_DigestVerifyInit(ctx, nullptr, EVP_sha256(), nullptr, key) == 1 &&
        EVP_DigestVerify(ctx, encoded, length, data, size) == 1;
    EVP_MD_CTX_free(ctx);
    EVP_PKEY_free(key);
    return ok;
}
#endif
#endif
} // namespace odesk::signaling
