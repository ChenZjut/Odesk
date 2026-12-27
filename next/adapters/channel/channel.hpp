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
    bool add_screen();
#ifdef ODESK_WEB_RTC
    bool add_web(const char* peer);
    bool web() const { return track >= 0; }
    bool web_supervisor_open() const;
    bool send_h264(const uint8_t*, unsigned, uint64_t);
#endif
    bool screen_open() const;
    int write_screen(const uint8_t*, size_t); // 1 accepted, 0 backpressure, -1 closed
    int read_screen(uint8_t*, int capacity);
    bool local(bool offer, char (&sdp)[max_sdp]);
    bool remote(bool offer, const char* sdp);
    bool selected();
    const char* progress() const { return stage; }
    bool send(const uint8_t*, size_t);
    int read(uint8_t* bytes, int capacity); // 0 if nothing is pending, negative on failure
    void close();
    bool released() const { return pc < 0 && dc < 0 && video < 0 && track < 0 && !delete_error; }
    bool drained() const;
private:
    bool delete_error = false;
    int pc = -1, dc = -1, video = -1, track = -1;
    bool relay = false;
    char local_socket[96]{}, remote_socket[96]{};
    const char* stage = "open";
};
} // namespace odesk::channel
