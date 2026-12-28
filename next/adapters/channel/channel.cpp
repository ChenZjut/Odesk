#include "adapters/channel/channel.hpp"
#include <rtc/rtc.h>
#include <string.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <time.h>
#include <poll.h>
#include <unistd.h>
#include <errno.h>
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

void Channel::screen_pause(bool active) {
#ifdef _WIN32
    // Sleep(1) can cost an entire ~16 ms clock tick on each side of an
    // acknowledged frame. Use a private one-shot timer only during activity.
    // No process-wide timer resolution changes, no spin and no extra thread.
    if (active) {
        if (!timer_checked) {
            timer_checked = true;
            constexpr DWORD high_resolution = 0x00000002;
            media_timer = CreateWaitableTimerExW(nullptr,nullptr,high_resolution,
                                                 TIMER_MODIFY_STATE | SYNCHRONIZE);
        }
        LARGE_INTEGER interval{};
        interval.QuadPart = -10000; // relative 1 ms
        if (media_timer && SetWaitableTimer(media_timer,&interval,0,nullptr,nullptr,FALSE) &&
            WaitForSingleObject(media_timer,16) == WAIT_OBJECT_0) return;
    }
#else
    (void)active;
#endif
    pause();
}

int parent_input(char* bytes, int capacity) {
    if (capacity <= 0) return -1;
#ifdef _WIN32
    HANDLE pipe = GetStdHandle(STD_INPUT_HANDLE);
    DWORD available = 0, received = 0;
    if (!PeekNamedPipe(pipe,nullptr,0,nullptr,&available,nullptr)) return -1;
    if (!available) return 0;
    DWORD n = available < DWORD(capacity) ? available : DWORD(capacity);
    return ReadFile(pipe,bytes,n,&received,nullptr) && received ? int(received) : -1;
#else
    pollfd fd{STDIN_FILENO,POLLIN,0};
    const int r = poll(&fd,1,0);
    if (!r || (r < 0 && errno == EINTR)) return 0;
    if (r < 0 || !(fd.revents & POLLIN)) return -1;
    const auto n = read(fd.fd,bytes,size_t(capacity));
    if (n < 0 && (errno == EINTR || errno == EAGAIN)) return 0;
    return n > 0 ? int(n) : -1;
#endif
}

namespace {
// Compare the exact numeric UDP address and port, independent of foundation and priority.
bool candidate(const char* line, char (&endpoint)[96], bool relay, bool selected, bool peer_ip,
               bool stun, const char*& kind) {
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
    if (relay ? !is_type("relay") : !(is_type("host") || (stun && is_type("srflx")) ||
                                     (selected && is_type("prflx")))) return false;
    kind = relay ? "relay" : is_type("host") ? "host" : is_type("srflx") ? "srflx" : "prflx";
    const size_t n = size_t(type-5-p);
    if (peer_ip) return strlen(endpoint) == size_t(port-p) && !memcmp(endpoint,p,port-p);
    if (selected) return strlen(endpoint) == n && !memcmp(endpoint,p,n);
    memcpy(endpoint,p,n);
    endpoint[n] = 0;
    return true;
}
// Keep every signaled tuple, including STUN mappings. A peer-reflexive label
// is only accepted for the same numeric tuple, never for a new destination.
bool advertised(const char* sdp, char (&list)[8][96], bool relay, bool stun) {
    const char* kind = nullptr;
    unsigned count = 0;
    while ((sdp = strstr(sdp,"candidate:"))) {
        if (count == 8 || !candidate(sdp,list[count++],relay,false,false,stun,kind)) return false;
        sdp += 10;
    }
    return count != 0;
}
bool matched(const char* line, char (&list)[8][96], bool relay, bool stun,
             const char*& kind, bool peer_ip = false) {
    for (auto& socket : list)
        if (*socket && candidate(line,socket,relay,true,peer_ip,stun,kind)) return true;
    return false;
}
} // namespace

bool Channel::create(const char* address, const char* ice, uint16_t first, uint16_t last) {
    if (pc >= 0 || !address || !*address || first > last || (last && first <= 1024)) return false;
    rtcConfiguration config{};
    config.bindAddress = address;
    config.portRangeBegin = first;
    config.portRangeEnd = last;
    config.disableAutoNegotiation = true;
    config.maxMessageSize = max_packet;
    memset(local_socket,0,sizeof(local_socket));
    memset(remote_socket,0,sizeof(remote_socket));
    stun = ice && !strncmp(ice,"stun:",5) && ice[5];
    relay = ice && !stun;
    if (ice) {
        config.iceServers = &ice;
        config.iceServersCount = 1;
    }
    if (relay) {
        auto query = strchr(ice, '?');
        if (strncmp(ice, "turn:", 5) || !query || strcmp(query, "?transport=udp") ||
            !strchr(ice,'@')) return false;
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
    init.stream=8;
    init.protocol="odesk.files.v1";
    bulk=rtcCreateDataChannelEx(pc,"files",&init);
    init.stream=6;
    init.protocol="odesk.audio.opus.v1";
    init.reliability.unordered=init.reliability.unreliable=true;
    sound=rtcCreateDataChannelEx(pc,"audio",&init);
    return video>=0 && sound>=0 && bulk>=0;
}
// Credit is charged on actual dispatch. Each endpoint has at most half
// the bulk allowance, including receipts and transport overhead.
bool Channel::write_file(const uint8_t* data,unsigned n) {
    const auto rate=file_rate(gross_limit())/2;
    const auto t=now();
    if (!rate || t<file_due || !data || !n || n>file_packet || bulk<0 || !rtcIsOpen(bulk) ||
        control_buffered() || rtcGetBufferedAmount(bulk)!=0 || rtcGetBufferedAmount(video)>2048 ||
        rtcGetBufferedAmount(sound)>0) return false;
    if (rtcSendMessage(bulk,reinterpret_cast<const char*>(data),int(n))) return false;
    file_due=t+((n+144)*8000ull+rate-1)/rate;
    return true;
}
int Channel::read_file(uint8_t* data) {
    if (!files || bulk<0 || !rtcIsOpen(bulk)) return 0;
    int n=file_packet;
    return rtcReceiveMessage(bulk,reinterpret_cast<char*>(data),&n)==0 && n>0 &&
           n<=int(file_packet) ? n : 0;
}
bool Channel::write_audio(const uint8_t* data,unsigned n) {
    if (sound<0 || !rtcIsOpen(sound) || n>256 || !n || !data) return false;
    int queued=rtcGetBufferedAmount(sound);
    return queued>=0 && queued<512 && rtcSendMessage(sound,reinterpret_cast<const char*>(data),int(n))==0;
}
int Channel::read_audio(uint8_t* bytes,int size) {
    if (sound<0 || !rtcIsOpen(sound)) return 0;
    const int cap=size;
    return rtcReceiveMessage(sound,reinterpret_cast<char*>(bytes),&size)==0 && size>0 && size<=cap ? size : 0;
}
#ifdef ODESK_WEB_RTC
bool Channel::web_supervisor_open() const {
    // For a browser worker the trusted parent owns stdin for this attempt only.
    // EOF (or parent death) must also stop capture if the tab loses its SCTP close.
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    DWORD pending = 0;
    return GetFileType(input) == FILE_TYPE_PIPE &&
           PeekNamedPipe(input,nullptr,0,nullptr,&pending,nullptr) && !pending;
}
bool Channel::add_web(const char* peer,bool with_sound) {
#ifndef ODESK_SCREEN_TEST
    if (relay) return false;
#endif
    if (pc < 0 || video < 0 || web() || !peer || !*peer || strlen(peer) > 15 ||
        strspn(peer,"0123456789.") != strlen(peer)) return false;
    memcpy(remote_socket[0],peer,strlen(peer)+1);
    rtcTrackInit t{};
    t.direction = RTC_DIRECTION_SENDONLY;
    t.codec = RTC_CODEC_H264;
    t.payloadType = 102;
    t.ssrc = 0x4f445631;
    t.mid = "video";
    t.name = t.msid = "odesk";
    t.trackId = "desktop";
    t.profile = "profile-level-id=42e01f;packetization-mode=1;level-asymmetry-allowed=1";
    track = rtcAddTrackEx(pc,&t);
    if (track < 0) return false;
    rtcPacketizerInit p{};
    p.ssrc = t.ssrc;
    p.cname = t.name;
    p.payloadType = t.payloadType;
    p.clockRate = 90000;
    p.maxFragmentSize = 1150;
    p.nalSeparator = RTC_NAL_SEPARATOR_START_SEQUENCE;
    if (rtcSetH264Packetizer(track,&p) || rtcChainRtcpSrReporter(track) ||
        rtcChainRtcpNackResponder(track,128)) return false;
    if (!with_sound) return true;
    t.codec=RTC_CODEC_OPUS; t.payloadType=111; t.ssrc=0x4f444131;
    t.mid=t.trackId="sound"; t.profile=nullptr;
    opus=rtcAddTrackEx(pc,&t);
    p.ssrc=t.ssrc; p.payloadType=111; p.clockRate=48000;
    return opus>=0 && rtcSetOpusPacketizer(opus,&p)==0 && rtcChainRtcpSrReporter(opus)==0;
}
bool Channel::send_opus(const uint8_t* data,unsigned n,uint64_t stamp) {
    return opus>=0 && rtcIsOpen(opus) && n && n<=200 &&
           !rtcSetTrackRtpTimestamp(opus,uint32_t(stamp*48)) &&
           !rtcSendMessage(opus,reinterpret_cast<const char*>(data),int(n));
}
bool Channel::send_h264(const uint8_t* bytes, unsigned size, uint64_t stamp) {
    return web() && rtcIsOpen(track) && size && bytes &&
           rtcSetTrackRtpTimestamp(track,uint32_t(stamp*90)) == 0 &&
           rtcSendMessage(track,reinterpret_cast<const char*>(bytes),int(size)) == 0;
}
#endif
bool Channel::screen_open() const {
    return video >= 0 && dc >= 0 && rtcIsOpen(dc) && rtcIsOpen(video);
}
bool Channel::apply(const VideoLease& lease) {
    const auto t = now();
    // The parent and worker share a wall clock, not a monotonic origin.
    // Use the former once, then enforce a local monotonic deadline.
    uint64_t wall = 0;
#ifdef _WIN32
    FILETIME ft{};
    GetSystemTimeAsFileTime(&ft);
    const auto ticks = uint64_t(ft.dwHighDateTime)<<32 | ft.dwLowDateTime;
    wall = ticks/10000-11644473600000ull;
#else
    timespec ts{};
    if (!clock_gettime(CLOCK_REALTIME,&ts)) wall = uint64_t(ts.tv_sec)*1000 + ts.tv_nsec/1000000;
#endif
    return pacer.apply(lease,t,wall);
}
int Channel::write_screen(const uint8_t* data, size_t n, bool status, bool* paced) {
    if (paced) *paced = false;
    if (!screen_open() || !data || !n || n > max_packet) return -1;
    const int queued = rtcGetBufferedAmount(video);
    if (queued < 0) return -1;
    // Keep space on stream 2 for bounded status/receipt envelopes even if
    // media is paused. Ordered key releases use their own stream (0).
    if (status) {
        if (n > 80) return -1;
        if (size_t(queued)+n > 65536) return 0;
    } else {
        const auto ceiling = relay || leased_generation() ? 8192u : 16384u;
        if (size_t(queued)+n > ceiling) return 0;
        if (!pacer.allow(now(),unsigned(n))) {
            if (paced) *paced = true;
            return 0;
        }
    }
    return rtcSendMessage(video, reinterpret_cast<const char*>(data), int(n)) == 0 ? 1 : -1;
}
int Channel::read_screen(uint8_t* data, int capacity) {
    if (!screen_open() || !data || capacity <= 0) return -1;
    const int ret = rtcReceiveMessage(video, reinterpret_cast<char*>(data), &capacity);
    if (ret == RTC_ERR_NOT_AVAIL) return 0;
    return ret || capacity <= 0 || capacity > max_packet ? -1 : capacity;
}
bool Channel::start_local(bool offer) {
    return pc >= 0 && rtcSetLocalDescription(pc, offer ? "offer" : "answer") >= 0;
}
int Channel::gather(char (&sdp)[max_sdp], bool timeout) {
    if (rtcGetLocalDescription(pc,sdp,max_sdp) <= 0) return timeout ? -1 : 0;
    if (!strstr(sdp,"a=end-of-candidates") && !(timeout && stun)) return timeout ? -1 : 0;
    return strstr(sdp,"a=fingerprint:") && advertised(sdp,local_socket,relay,stun) ? 1 : -1;
}
bool Channel::local(bool offer, char (&sdp)[max_sdp]) {
    if (!start_local(offer)) return false;
    const auto deadline = now() + (stun ? 1250 : 7000);
    for (;;) {
        const auto result = gather(sdp,now() >= deadline);
        if (result) return result > 0;
        pause();
    }
}
bool Channel::replace(Channel& staged) {
    if (&staged == this || track >= 0 || staged.track >= 0 ||
        !staged.screen_open() || !staged.selected()) return false;
    close();
    pc = staged.pc; dc = staged.dc; video = staged.video;
    sound=staged.sound;
    bulk=staged.bulk;
    staged.bulk=-1;
    staged.pc = staged.dc = staged.video = staged.sound = -1;
    relay = staged.relay; stun = staged.stun;
    pacer = staged.pacer;
    memcpy(local_socket,staged.local_socket,sizeof(local_socket));
    memcpy(remote_socket,staged.remote_socket,sizeof(remote_socket));
    local_kind = staged.local_kind; remote_kind = staged.remote_kind;
    stage = "replaced";
    return !delete_error;
}
bool Channel::remote(bool offer, const char* sdp) {
    if (pc < 0 || !sdp || strlen(sdp) >= max_sdp || !strstr(sdp, "a=fingerprint:")) return false;
#ifdef ODESK_SCREEN_TEST
    if (probe.file >= 0) {
        if (!strstr(sdp,"m=audio ") || !strstr(sdp,"PCMU/8000") || !strstr(sdp,"m=video ") ||
            !strstr(sdp,"H264/90000") || !strstr(sdp,"m=application ")) return false;
        if (probe.browser && !relay) {
            if (offer || strstr(sdp,"candidate:")) return false;
        } else if (!advertised(sdp,remote_socket,relay,stun)) return false;
        return rtcSetRemoteDescription(pc,sdp,offer ? "offer":"answer") == 0;
    }
#endif
    if ((strstr(sdp,"m=audio ")!=nullptr)!=(opus>=0)) return false;
#ifdef ODESK_WEB_RTC
    // Browser initiates ICE. Do not resolve arbitrary names or probe addresses from SDP.
    if (web()) return !offer && !strstr(sdp,"candidate:") && strstr(sdp,"m=video ") &&
        strstr(sdp,"a=recvonly") && strstr(sdp,"m=application ") && strstr(sdp,"H264/90000") &&
        rtcSetRemoteDescription(pc,sdp,"answer") == 0;
#endif
    if (!strstr(sdp, "a=candidate:") || strstr(sdp, "m=video ")) return false;
    return advertised(sdp, remote_socket, relay, stun) &&
           rtcSetRemoteDescription(pc, sdp, offer ? "offer" : "answer") == 0;
}
bool Channel::selected() {
    if (pc < 0 || dc < 0 || !rtcIsOpen(dc)) return false;
    char a[1024]{}, b[1024]{};
    stage = "selected pair";
    if (rtcGetSelectedCandidatePair(pc, a, sizeof(a), b, sizeof(b)) < 0) return false;
    stage = "local candidate mismatch";
    if (!matched(a,local_socket,relay,stun,local_kind)) return false;
    stage = "remote candidate mismatch";
    return matched(b,remote_socket,relay,stun,remote_kind,track >= 0 && !relay);
}
unsigned Channel::control_buffered() const {
    return dc < 0 ? UINT32_MAX : unsigned(rtcGetBufferedAmount(dc));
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
#ifdef _WIN32
    if (media_timer && !CloseHandle(media_timer)) delete_error = true;
    media_timer = nullptr;
    timer_checked = false;
#endif
    pacer = {};
    reserved=0;
    files=false;
    file_due=0;
    if (bulk>=0 && rtcDeleteDataChannel(bulk)) delete_error=true;
    bulk=-1;
    if (sound>=0 && rtcDeleteDataChannel(sound)) delete_error=true;
    if (opus>=0 && rtcDeleteTrack(opus)) delete_error=true;
    sound=opus=-1;
#ifdef ODESK_SCREEN_TEST
    if (probe.file >= 0 && rtcDeleteDataChannel(probe.file)) delete_error = true;
    if (probe.audio >= 0 && rtcDeleteTrack(probe.audio)) delete_error = true;
    if (probe.picture >= 0 && rtcDeleteTrack(probe.picture)) delete_error = true;
    probe = {};
#endif
#ifdef ODESK_WEB_RTC
    if (track >= 0) { if (rtcDeleteTrack(track)) delete_error = true; track = -1; }
#endif
    if (video >= 0) { if (rtcDeleteDataChannel(video)) delete_error = true; video = -1; }
    if (dc >= 0) { if (rtcDeleteDataChannel(dc)) delete_error = true; dc = -1; }
    if (pc >= 0) { if (rtcDeletePeerConnection(pc)) delete_error = true; pc = -1; }
}
} // namespace odesk::channel
