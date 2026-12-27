#pragma once
#include <stdint.h>
#include <stddef.h>

namespace odesk::channel {
uint64_t now();
void pause();
void initialize();
void shutdown();

// A new instance owns exactly one authenticated attempt. No callbacks into the session.
class Channel {
public:
    static constexpr int max_sdp = 16384;
    static constexpr int max_packet = 4352;
    Channel() = default;
    Channel(const Channel&) = delete;
    Channel& operator=(const Channel&) = delete;
    ~Channel() { close(); }
    bool create(const char* bind_address, const char* udp_relay = nullptr);
    bool local(bool offer, char (&sdp)[max_sdp]);
    bool remote(bool offer, const char* sdp);
    bool selected();
    bool send(const uint8_t*, size_t);
    int read(uint8_t* bytes, int capacity); // 0 if nothing is pending, negative on failure
    void close();
private:
    int pc = -1, dc = -1;
    bool relay = false;
};
} // namespace odesk::channel
