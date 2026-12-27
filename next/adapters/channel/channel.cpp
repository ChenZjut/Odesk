#include "adapters/channel/channel.hpp"
#include <rtc/rtc.h>
#include <string.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <time.h>
#endif

namespace odesk::channel {
uint64_t now() {
#ifdef _WIN32
    return GetTickCount64();
#else
    timespec t{};
    clock_gettime(CLOCK_MONOTONIC, &t);
    return uint64_t(t.tv_sec)*1000 + t.tv_nsec/1000000;
#endif
}
void pause() {
#ifdef _WIN32
    Sleep(1);
#else
    timespec t{0, 1000000};
    nanosleep(&t, nullptr);
#endif
}
void initialize() {
    rtcInitLogger(RTC_LOG_NONE, nullptr);
    rtcSetThreadPoolSize(2);
}
void shutdown() { rtcCleanup(); }

namespace {
// Compare the exact numeric UDP address and port, independent of foundation and priority.
bool candidate(const char* line, char (&endpoint)[96], bool relay, bool selected) {
    const char* p = strstr(line, "candidate:");
    if (!p) return false;
    for (int i = 0; i < 4; ++i) {
        size_t n = strcspn(p, " \r\n");
        if (!n || p[n] != ' ') return false;
        if (i == 2 && strncmp(p, "UDP ", 4) && strncmp(p, "udp ", 4)) return false;
        p += n+1;
    }
    const char* port = p + strcspn(p, " \r\n");
    if (*port != ' ' || port == p) return false;
    const char* type = port+1+strspn(port+1,"0123456789");
    if (type == port+1 || size_t(type-p) >= sizeof(endpoint) || strncmp(type, " typ ", 5)) return false;
    type += 5;
    auto is_type = [type](const char* name) {
        return strcspn(type," \r\n") == strlen(name) && !strncmp(type,name,strlen(name));
    };
    // A check can arrive before the answer. ICE may then label the very same
    // advertised host socket peer-reflexive. Never accept an unadvertised tuple.
    if (relay ? !is_type("relay") : !(is_type("host") || (selected && is_type("prflx")))) return false;
    const size_t n = size_t(type-5-p);
    if (selected) return strlen(endpoint) == n && !memcmp(endpoint,p,n);
    memcpy(endpoint,p,n);
    endpoint[n] = 0;
    return true;
}
} // namespace

bool Channel::create(const char* address, const char* udp_relay) {
    if (pc >= 0 || !address || !*address) return false;
    rtcConfiguration config{};
    config.bindAddress = address;
    config.disableAutoNegotiation = true;
    config.maxMessageSize = max_packet;
    // For 06C only. No implicit ICE servers and no fallback from a forced relay.
    relay = udp_relay != nullptr;
    if (relay) {
        auto query = strchr(udp_relay, '?');
        if (strncmp(udp_relay, "turn:", 5) || !query || strcmp(query, "?transport=udp") ||
            !strchr(udp_relay,'@')) return false;
        config.iceServers = &udp_relay;
        config.iceServersCount = 1;
        config.iceTransportPolicy = RTC_TRANSPORT_POLICY_RELAY;
    }
    pc = rtcCreatePeerConnection(&config);
    if (pc < 0) return false;
    rtcDataChannelInit init{};
    init.negotiated = init.manualStream = true;
    init.stream = 0;
    init.protocol = "odesk.control.v1";
    // Zeroed reliability selects reliable ordered SCTP with no retry or age cap.
    dc = rtcCreateDataChannelEx(pc, "control", &init);
    if (dc < 0) { close(); return false; }
    return true;
}
bool Channel::add_screen() {
    if (pc < 0 || video >= 0) return false;
    rtcDataChannelInit init{};
    init.negotiated = init.manualStream = true;
    init.stream = 2;
    init.protocol = "odesk.screen.h264.v1";
    video = rtcCreateDataChannelEx(pc, "screen", &init);
    return video >= 0;
}
bool Channel::screen_open() const {
    return video >= 0 && dc >= 0 && rtcIsOpen(dc) && rtcIsOpen(video);
}
int Channel::write_screen(const uint8_t* data, size_t n) {
    if (!screen_open() || !data || !n || n > max_packet) return -1;
    const int queued = rtcGetBufferedAmount(video);
    if (queued < 0) return -1;
    if (size_t(queued)+n > 65536) return 0;
    return rtcSendMessage(video, reinterpret_cast<const char*>(data), int(n)) == 0 ? 1 : -1;
}
int Channel::read_screen(uint8_t* data, int capacity) {
    if (!screen_open() || !data || capacity <= 0) return -1;
    const int ret = rtcReceiveMessage(video, reinterpret_cast<char*>(data), &capacity);
    if (ret == RTC_ERR_NOT_AVAIL) return 0;
    return ret || capacity <= 0 || capacity > max_packet ? -1 : capacity;
}
bool Channel::local(bool offer, char (&sdp)[max_sdp]) {
    if (pc < 0 || rtcSetLocalDescription(pc, offer ? "offer" : "answer") < 0) return false;
    const auto deadline = now() + 7000;
    do {
        if (rtcGetLocalDescription(pc, sdp, max_sdp) > 0 && strstr(sdp, "a=end-of-candidates"))
            return strstr(sdp, "a=fingerprint:") && candidate(sdp, local_socket, relay, false);
        pause();
    } while (now() < deadline);
    return false;
}
bool Channel::remote(bool offer, const char* sdp) {
    if (pc < 0 || !sdp || strlen(sdp) >= max_sdp || !strstr(sdp, "a=fingerprint:") ||
        !strstr(sdp, "a=candidate:") || strstr(sdp, "m=audio ") || strstr(sdp, "m=video ")) return false;
    return candidate(sdp, remote_socket, relay, false) &&
           rtcSetRemoteDescription(pc, sdp, offer ? "offer" : "answer") == 0;
}
bool Channel::selected() {
    if (pc < 0 || dc < 0 || !rtcIsOpen(dc)) return false;
    char a[1024]{}, b[1024]{};
    stage = "selected pair";
    if (rtcGetSelectedCandidatePair(pc, a, sizeof(a), b, sizeof(b)) < 0) return false;
    stage = "local candidate mismatch";
    if (!candidate(a, local_socket, relay, true)) return false;
    stage = "remote candidate mismatch";
    return candidate(b, remote_socket, relay, true);
}
bool Channel::send(const uint8_t* bytes, size_t n) {
    if (dc < 0 || !n || n > max_packet || !rtcIsOpen(dc)) return false;
    const int queued = rtcGetBufferedAmount(dc);
    return queued >= 0 && size_t(queued)+n <= 65536 &&
        rtcSendMessage(dc, reinterpret_cast<const char*>(bytes), int(n)) == 0;
}
int Channel::read(uint8_t* bytes, int capacity) {
    if (dc < 0 || capacity <= 0) return -1;
    const int ret = rtcReceiveMessage(dc, reinterpret_cast<char*>(bytes), &capacity);
    if (ret == RTC_ERR_NOT_AVAIL) return rtcIsClosed(dc) ? -1 : 0;
    return ret || capacity <= 0 || capacity > max_packet ? -1 : capacity;
}
bool Channel::drained() const {
    return dc < 0 || rtcGetBufferedAmount(dc) <= 0;
}
void Channel::close() {
    if (video >= 0) { if (rtcDeleteDataChannel(video)) delete_error = true; video = -1; }
    if (dc >= 0) { if (rtcDeleteDataChannel(dc)) delete_error = true; dc = -1; }
    if (pc >= 0) { if (rtcDeletePeerConnection(pc)) delete_error = true; pc = -1; }
}
} // namespace odesk::channel
