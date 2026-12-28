#pragma once
#include <stdint.h>
#include <stddef.h>
#include "adapters/channel/pacing.hpp"

namespace odesk::channel {
uint64_t now();
void pause();
void initialize();
void shutdown();
// Reads only the local launcher's pipe, without blocking the window event loop.
int parent_input(char* bytes, int capacity);

// A new instance owns exactly one authenticated attempt. No callbacks into the session.
class Channel {
public:
    static constexpr int max_sdp = 16384;
    static constexpr int max_packet = 4352;
    Channel() = default;
    Channel(const Channel&) = delete;
    Channel& operator=(const Channel&) = delete;
    ~Channel() { close(); }
    bool create(const char* bind_address, const char* ice = nullptr,
                uint16_t first_port = 0, uint16_t last_port = 0);
    const char* local_type() const { return local_kind; }
    const char* remote_type() const { return remote_kind; }
    bool relayed() const { return relay; }
    bool add_screen();
    static constexpr unsigned file_packet=1080;
    void file_budget(bool on) { files=on; }
    unsigned file_rate(unsigned gross) const {
        if (!files || gross<=412000) return 0;
        if (gross==UINT32_MAX) return 8000000;
        return gross/8 < gross-412000 ? gross/8 : gross-412000;
    }
    bool write_file(const uint8_t*,unsigned);
    int read_file(uint8_t*);
    int read_audio(uint8_t*,int);
    bool write_audio(const uint8_t*,unsigned);
    unsigned gross_limit() const { return pacer.video_limit(now()); }
    void audio_budget(unsigned bps) { reserved=bps; }
#ifdef ODESK_SCREEN_TEST
    // Available only in the synthetic endpoint. No device or filesystem access.
    bool add_probe(bool host, bool browser);
    struct Probe {
        int file = -1, audio = -1, picture = -1;
        bool host = false, browser = false, completed = false;
        bool decoded = false;
        unsigned blocks = 1, received = 0, acknowledged = 0, sent = 0;
        unsigned samples = 0, played = 0, size = 0;
        static constexpr unsigned quota_size = 8192;
        bool quota = false, announced = false;
        unsigned permits = 0, next_bytes = 0, outbound = 0, inbound = 0;
        bool permit(const char* args);
        uint64_t start = 0, next_audio = 0;
        bool audio_tick();
        uint8_t unit[4096]{};
        bool tick(uint64_t local, uint64_t remote, uint8_t minor, uint64_t session,
                  uint64_t generation, uint64_t permission, bool video_busy);
        bool done() const {
            const bool files = quota ? outbound == quota_size && inbound == quota_size && sent == acknowledged
                                     : received == blocks && acknowledged == blocks;
            return files && samples == 8 &&
                   (browser || (decoded && played == 8));
        }
    } probe;
#endif
#ifdef ODESK_WEB_RTC
    bool add_web(const char* peer,bool sound);
    bool web_audio() const { return opus>=0; }
    bool send_opus(const uint8_t*,unsigned,uint64_t);
    bool web() const { return track >= 0; }
    bool web_supervisor_open() const;
    bool send_h264(const uint8_t*, unsigned, uint64_t);
#endif
    bool screen_open() const;
    void screen_pause(bool active);
    // 1 accepted, 0 deferred, -1 closed. Identify local budget waits separately.
    int write_screen(const uint8_t*, size_t, bool status = false, bool* paced = nullptr);
    int read_screen(uint8_t*, int capacity);
    bool local(bool offer, char (&sdp)[max_sdp]);
    bool start_local(bool offer);
    int gather(char (&sdp)[max_sdp], bool timeout);
    bool replace(Channel& staged);
    bool set_share(unsigned bps, uint32_t g = 1) { return pacer.reset(relay,bps,now(),g); }
    uint32_t leased_generation() const { return pacer.leased_generation(); }
    unsigned video_limit() const {
        const auto bps = gross_limit();
        if (bps==UINT32_MAX) return bps;
        const auto used=reserved+file_rate(bps);
        return bps < used+32000 ? 0 : bps-used;
    }
    void shape_screen(unsigned ceiling) { if (relay) pacer.shape(now(),ceiling); }
    bool apply(const VideoLease&);
    bool remote(bool offer, const char* sdp);
    bool selected();
    const char* progress() const { return stage; }
    bool send(const uint8_t*, size_t);
    unsigned control_buffered() const;
    int read(uint8_t* bytes, int capacity); // 0 if nothing is pending, negative on failure
    void close();
    bool released() const { return pc < 0 && dc < 0 && video < 0 && track < 0 && sound<0 && bulk<0 && opus<0 && !delete_error; }
    bool drained() const;
private:
    bool delete_error = false;
#ifdef _WIN32
    void* media_timer = nullptr;
    bool timer_checked = false;
#endif
    ScreenPacer pacer{};
    unsigned reserved=0;
    int bulk=-1;
    bool files=false;
    uint64_t file_due=0;
    int pc = -1, dc = -1, video = -1, track = -1, sound=-1, opus=-1;
    bool relay = false, stun = false;
    char local_socket[8][96]{}, remote_socket[8][96]{};
    const char* local_kind = "", *remote_kind = "";
    const char* stage = "open";
};
} // namespace odesk::channel
