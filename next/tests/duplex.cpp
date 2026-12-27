// Synthetic-only probe. Streams share the authenticated screen transport.
// Raw RTP is used to check the actual payload in each direction independently.
#include "adapters/channel/channel.hpp"
#include "adapters/screen/codec.hpp"
#include "wire/protocol.hpp"
#include <rtc/rtc.h>
#include <stdlib.h>
#include <string.h>

namespace odesk::channel {
namespace {
constexpr unsigned audio_pt = 0, video_pt = 102;
constexpr unsigned block = 4096;
using namespace wire;

unsigned ssrc(bool host, bool video) { return 4000 + unsigned(host)*10 + unsigned(video); }

bool transmit(int track, bool host, bool video, unsigned seq, bool last,
              const uint8_t* data, unsigned n) {
    uint8_t rtp[1200]{};
    if (n > sizeof(rtp)-12 || !n) return false;
    rtp[0] = 128;
    rtp[1] = (last ? 128 : 0) | (video ? video_pt : audio_pt);
    rtp[3] = uint8_t(seq+1);
    const auto stamp = video ? 9000u : 160u*(seq+1);
    const auto source = ssrc(host,video);
    for (int i = 0; i < 4; ++i) {
        rtp[7-i] = uint8_t(stamp>>(8*i));
        rtp[11-i] = uint8_t(source>>(8*i));
    }
    memcpy(rtp+12,data,n);
    return rtcSendMessage(track,reinterpret_cast<const char*>(rtp),int(n)+12) == 0;
}

bool image(int track, bool host) {
    screen::Codec codec;
    uint8_t pixels[64*64*4];
    memset(pixels,host ? 224 : 32,sizeof(pixels));
    if (!codec.convert({pixels,64,64,256,1})) return false;
    auto data = static_cast<uint8_t*>(malloc(screen::max_bytes));
    screen::Unit u{data};
    bool ok = data && codec.encode(u,1) && u.key && u.size <= 4000;
    auto prefix = [&](unsigned i) {
        if (i+3 > u.size || data[i] || data[i+1]) return 0u;
        if (data[i+2] == 1) return 3u;
        return i+4 <= u.size && !data[i+2] && data[i+3] == 1 ? 4u : 0u;
    };
    for (unsigned i = 0, seq = 0; ok && i < u.size; ++seq) {
        const auto len = prefix(i);
        i += len;
        unsigned j = i;
        while (j < u.size && !prefix(j)) ++j;
        ok = len && transmit(track,host,true,seq,j == u.size,data+i,j-i);
        i = j;
    }
    free(data);
    return ok;
}

int packet(int id, uint8_t* data, int cap) {
    const int ret = rtcReceiveMessage(id,reinterpret_cast<char*>(data),&cap);
    if (ret == RTC_ERR_NOT_AVAIL) return 0;
    return ret || cap <= 0 ? -1 : cap;
}
uint8_t sample(bool host, unsigned seq, unsigned i) {
    return uint8_t((host ? 35 : 97) + ((seq*160+i)%31));
}

bool receive(Channel::Probe& p, bool video) {
    uint8_t data[1200];
    for (;;) {
        const int n = packet(video ? p.picture : p.audio,data,sizeof(data));
        if (!n) return true;
        const auto source = ssrc(!p.host,video);
        if (n <= 12 || data[0] != 128 || (data[1]&127) != (video ? video_pt : audio_pt) ||
            data[8] || data[9] || data[10] != (source>>8) || data[11] != uint8_t(source)) return false;
        if (!video) {
            if (n != 172 || p.played >= 8 || data[3] != p.played+1) return false;
            for (unsigned i = 0; i < 160; ++i)
                if (data[12+i] != sample(!p.host,p.played,i)) return false;
            ++p.played;
        } else {
            if (p.decoded || p.size+unsigned(n)-8 > sizeof(p.unit)) return false;
            memcpy(p.unit+p.size,"\0\0\0\1",4);
            memcpy(p.unit+p.size+4,data+12,n-12);
            p.size += unsigned(n)-8;
            if (data[1]&128) {
                screen::Codec decoder;
                screen::Picture frame{};
                if (!decoder.decode({p.unit,p.size,64,64,true,1},true,frame) || !frame.y ||
                    (p.host ? frame.y[0] > 70 : frame.y[0] < 180)) return false;
                p.decoded = true;
            }
        }
    }
}

bool write(int file, const Frame& m) {
    Packet packet;
    return encode(m,packet) == Error::ok &&
        rtcSendMessage(file,reinterpret_cast<const char*>(packet.bytes),int(packet.size)) == 0;
}
} // namespace

bool Channel::add_probe(bool host, bool browser) {
    probe.host = host;
    probe.browser = browser;
    rtcDataChannelInit init{};
    init.negotiated = init.manualStream = true;
    init.stream = 4;
    init.protocol = "odesk.test.file.v1";
    probe.file = rtcCreateDataChannelEx(pc,"fixture",&init);
    rtcTrackInit t{};
    t.direction = browser ? RTC_DIRECTION_SENDONLY : RTC_DIRECTION_SENDRECV;
    t.codec = RTC_CODEC_PCMU;
    t.payloadType = audio_pt;
    t.ssrc = ssrc(host,false);
    t.mid = "sound";
    t.name = t.msid = "probe";
    t.trackId = "sound";
    probe.audio = rtcAddTrackEx(pc,&t);
    if (!browser) {
        t.mid = t.trackId = "picture";
        t.codec = RTC_CODEC_H264;
        t.payloadType = video_pt;
        t.ssrc = ssrc(host,true);
        probe.picture = rtcAddTrackEx(pc,&t);
    }
    return probe.file >= 0 && probe.audio >= 0 && (browser || probe.picture >= 0);
}

// Called only after control permission, a presented image, and the first click.
// 03B fileBlock has a different byte pattern and transfer id in each direction.
bool Channel::Probe::tick(uint64_t local, uint64_t remote, uint8_t minor, uint64_t session,
                          uint64_t generation, uint64_t permission) {
    if (!rtcIsOpen(file) || !rtcIsOpen(audio) || (!browser && !rtcIsOpen(picture))) return false;
    Frame m{Kind::fileBlock,minor};
    m[F::source] = local; m[F::target] = remote;
    m[F::s] = session; m[F::g] = generation; m[F::p] = permission;
    m[F::t] = host ? 1 : 2;
    if (!sent) start = now();
    // One 4 KiB block every 45 ms each way. Never build an unbounded SCTP backlog.
    if (sent < blocks && sent-acknowledged < 6 && now() >= start+45*sent) {
        m[F::q] = sent+1;
        m[F::offset] = uint64_t(sent)*block;
        uint8_t bytes[block];
        for (unsigned i = 0; i < block; ++i) bytes[i] = uint8_t(i*17 + m[F::t] + sent);
        m.data = bytes; m.size = block;
        if (!write(file,m) || (!sent && !browser && !image(picture,host))) return false;
        ++sent;
        m.data = nullptr; m.size = 0;
    }
    if (samples < 8 && now() >= start+20*samples) {
        uint8_t pcmu[160];
        for (unsigned i = 0; i < 160; ++i) pcmu[i] = sample(host,samples,i);
        if (!transmit(audio,host,false,samples,!samples,pcmu,sizeof(pcmu))) return false;
        ++samples;
    }
    if (!browser && (!receive(*this,false) || !receive(*this,true))) return false;
    Packet p;
    const int n = packet(file,p.bytes,sizeof(p.bytes));
    if (host && done() && !completed) {
        if (rtcSendMessage(file,"done",4)) return false;
        completed = true;
    }
    if (!n) return true;
    if (!host && n == 4 && !memcmp(p.bytes,"done",4)) return completed = true;
    Frame f{};
    if (n < 0 || decode(p.bytes,size_t(n),f) != Error::ok || f.minor != minor ||
        f[F::source] != remote || f[F::target] != local) return false;
    if (f.kind == Kind::receipt) {
        m[F::q] = acknowledged+1;
        if (acknowledged >= sent || !matches(m,f) || f[F::phase] != unsigned(Phase::completed)) return false;
        ++acknowledged;
        return true;
    }
    if (received >= blocks || f.kind != Kind::fileBlock || f[F::s] != session || f[F::g] != generation ||
        f[F::p] != permission || f[F::q] != received+1 || f[F::t] != (host ? 2u : 1u) ||
        f[F::offset] != uint64_t(received)*block || f.size != block) return false;
    for (unsigned i = 0; i < block; ++i)
        if (f.data[i] != uint8_t(i*17 + f[F::t] + received)) return false;
    ++received;
    return write(file,receipt(f,Phase::completed));
}
} // namespace odesk::channel
