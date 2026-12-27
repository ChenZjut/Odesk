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
bool Channel::local(bool offer, char (&sdp)[max_sdp]) {
    if (pc < 0 || rtcSetLocalDescription(pc, offer ? "offer" : "answer") < 0) return false;
    const auto deadline = now() + 7000;
    do {
        if (rtcGetLocalDescription(pc, sdp, max_sdp) > 0 && strstr(sdp, "a=end-of-candidates"))
            return strstr(sdp, "a=candidate:") && strstr(sdp, "a=fingerprint:");
        pause();
    } while (now() < deadline);
    return false;
}
bool Channel::remote(bool offer, const char* sdp) {
    if (pc < 0 || !sdp || strlen(sdp) >= max_sdp || !strstr(sdp, "a=fingerprint:") ||
        !strstr(sdp, "a=candidate:") || strstr(sdp, "m=audio ") || strstr(sdp, "m=video ")) return false;
    return rtcSetRemoteDescription(pc, sdp, offer ? "offer" : "answer") == 0;
}
bool Channel::selected() {
    if (pc < 0 || dc < 0 || !rtcIsOpen(dc)) return false;
    char a[1024]{}, b[1024]{};
    const char* required = relay ? " typ relay" : " typ host";
    return rtcGetSelectedCandidatePair(pc, a, sizeof(a), b, sizeof(b)) >= 0 &&
           strstr(a, required) && strstr(b, required);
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
void Channel::close() {
    if (dc >= 0) { rtcDeleteDataChannel(dc); dc = -1; }
    if (pc >= 0) { rtcDeletePeerConnection(pc); pc = -1; }
}
} // namespace odesk::channel
