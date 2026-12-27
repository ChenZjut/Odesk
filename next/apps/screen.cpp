#include "apps/screen.hpp"
#include <stdlib.h>
#include <stdio.h>
#include <string.h>

namespace odesk::screen {
using namespace signaling;
using channel::now;
using wire::F;
using wire::Kind;

bool Stream::create(Owner o) {
    if (!o.session || unit.bytes) return false;
    unit.bytes = static_cast<uint8_t*>(malloc(max_bytes));
    if (!unit.bytes) return false;
    owner = o;
    return true;
}
void Stream::clear() {
    codec.reset();
    free(unit.bytes);
    unit = {};
    owner = {};
    serial = epoch = offset = 0;
}

Surface Host::surface() const {
    bool ok = !prompting || platform.decision() != Decision::stop;
    return {1,1,ok,false,ok,ok,false,ok};
}
bool Host::prompt(const Card& c) {
    if (c.requested != Access::view || prompting || notice.session) return false;
    card = c;
    const auto& d = c.visitor.device;
    Source source{c.until, unsigned(d.actor), d.service.realm == devices::Realm::lan, {}};
    memcpy(source.fingerprint,d.peer.bytes,sizeof(source.fingerprint));
    prompting = platform.prompt(source);
    return prompting;
}
void Host::dismiss(Id handle) {
    if (handle == card.handle) prompting = false;
    // The same local window becomes the indicator on acceptance. The pump always
    // destroys it on terminal transitions, including cancellation before attach().
}
bool Host::attach(Owner o, Access a) {
    if (notice.session || a != Access::view || platform.decision() != Decision::allow_view ||
        !platform.indicate()) return false;
    notice = o;
    return true;
}
bool Host::attached(Owner o) const {
    return o.session && o == notice && platform.visible();
}
void Host::detach(Owner o) {
    if (o == notice) { notice = {}; platform.dismiss(); }
}
bool Host::open(Owner o) {
    if (!attached(o) || !stream.create(o)) return false;
    ++opens;
    if (!platform.capture_open() || !attached(o)) {
        platform.capture_close();
        stream.clear();
        return false;
    }
    captured = true;
    return true;
}
void Host::close(Owner o) {
    if (o != stream.owner) return;
    captured = false;
    platform.capture_close();
    stream.clear();
}
bool Host::publish(Owner o) {
    return captured && o == stream.owner && attached(o);
}

namespace {
// Private 05A media envelope on stream 2. Control stream 0 stays on the 03B wire.
// Fixed big endian fields, no native ABI padding. At most one unacknowledged AU.
constexpr unsigned header = 80, fragment = 4096;
static_assert(header+fragment <= channel::Channel::max_packet);
enum Type : uint8_t { ready = 1, video, presented, heartbeat };
struct Message {
    uint8_t data[header+fragment]{};
    void put(unsigned pos, Id value, unsigned n = 4) {
        while (n) { data[pos+--n] = uint8_t(value); value >>= 8; }
    }
    Id get(unsigned pos, unsigned n = 4) const {
        Id v = 0;
        while (n--) v = v*256+data[pos++];
        return v;
    }
    void set(Type type, const Stream& s) {
        memset(data,0,header);
        memcpy(data,"ODV1",4);
        data[4] = type;
        const auto& o = s.owner;
        put(8,o.attempt,8); put(16,o.session,8); put(24,o.generation,8);
        put(32,o.permission,8); put(40,o.display,8);
        if (type == heartbeat || type == ready) return;
        put(48,s.epoch); put(52,s.serial);
        put(56,s.unit.stamp,8);
        if (type != video) return;
        data[5] = s.unit.key;
        put(64,s.unit.width); put(68,s.unit.height);
        put(72,s.unit.size); put(76,s.offset);
    }
    bool valid(const Stream& s, int n) const {
        if (n < int(header) || n > int(sizeof(data)) || memcmp(data,"ODV1",4) ||
            data[6] || data[7] || !s.owner.session) return false;
        Owner o{get(8,8),get(16,8),get(24,8),get(32,8),get(40,8)};
        return o == s.owner;
    }
};
bool control(channel::Channel& io, const Frame& m) {
    wire::Packet bytes;
    return wire::encode(m,bytes) == wire::Error::ok && io.send(bytes.bytes,bytes.size);
}

struct Sender {
    Host& local;
    Broker& broker;
    Id handle;
    channel::Channel& io;
    bool receiving = false, awaiting = false;
    Id next_capture = 0, until = 0, last_peer = 0;
    unsigned rebuilds = 0, source_width = 0, source_height = 0, skips = 0;
    bool first = true;

    bool command(const Frame& m) {
        if (m.kind != Kind::join && m.kind != Kind::cancel) return false;
        const auto response = broker.receive(handle,m,now());
        return response.kind == Kind::receipt && control(io,response);
    }
    bool feedback() {
        Stream& s = local.stream;
        Message msg;
        const int n = io.read_screen(msg.data,sizeof(msg.data));
        if (n == 0) return true;
        if (n != int(header) || !msg.valid(s,n)) return false;
        Type type = Type(msg.data[4]);
        if (type != ready && type != presented && type != heartbeat) return false;
        Message expected;
        expected.set(type,s);
        if (memcmp(msg.data,expected.data,header)) return false;
        last_peer = now();
        if (type == ready) {
            if (receiving) return false;
            receiving = true;
        } else if (type == presented) {
            if (!awaiting || !s.serial) return false;
            if (!s.frames && !broker.presented(handle,s.owner,now())) return false;
            awaiting = false;
            ++s.frames;
            s.offset = s.unit.size = 0;
        }
        return true;
    }

    bool acquire() {
        Stream& s = local.stream;
        Image src{};
        const auto result = local.platform.acquire(src);
        if (result == Capture::idle) return true;
        if (result == Capture::rebuild) {
            s.codec.reset();
            first = true;
            skips = 0;
            next_capture = now()+150;
            return ++rebuilds <= 8;
        }
        if (result != Capture::image) return false;
        bool changed = first || src.width != source_width || src.height != source_height;
        if (changed) s.codec.reset();
        const bool copied = src.time_ms > s.unit.stamp && s.codec.convert(src);
        local.platform.release();
        if (!copied || !local.attached(s.owner)) return false;
        source_width = src.width;
        source_height = src.height;
        s.unit.stamp = src.time_ms;
        return encode(changed);
    }
    bool encode(bool changed) {
        Stream& s = local.stream;
        if (!s.codec.encode(s.unit,now()) || (changed && !s.unit.key)) return false;
        next_capture = now()+67;
        if (!s.unit.size) return ++skips <= 15;
        skips = 0;
        if (changed) { ++s.epoch; ++s.changes; }
        ++s.serial;
        s.keys += s.unit.key;
        first = false;
        rebuilds = 0;
        until = now()+6000;
        return true;
    }

    bool tick() {
        auto status = broker.status(handle,now());
        if (status.state == State::ended) return false;
        if (local.platform.decision() == Decision::stop) return false;
        if (status.state == State::joining) return true;
        if (status.state == State::waiting) {
            if (local.platform.decision() == Decision::pending) return true;
            if (local.card.handle != handle ||
                !broker.decide(handle,local.card.desktop,Access::view,now())) return false;
            last_peer = now();
            return control(io,broker.admission(handle,now()));
        }
        if (!feedback() || now()-last_peer >= 6000) return false;
        Stream& s = local.stream;
        if (!receiving) return true;
        if ((s.unit.size || awaiting) && now() >= until) return false;
        if (awaiting) return true;
        if (!s.unit.size) {
            if (now() < next_capture) return true;
            // Recheck the authenticated owner before acquisition and again AFTER
            // conversion/encode. A close can free s.unit while checking the gate.
            if (status.owner != s.owner || !local.publish(s.owner)) return false;
            // Rate control can skip the last change on a static desktop. In that
            // case retry the owned I420 copy without waiting for another DXGI event.
            if (skips ? !encode(false) : !acquire()) return false;
            return true; // service queued cancellation before sending anything
        }
        for (unsigned batch = 0; batch < 16; ++batch) {
            if (!broker.publish(handle,s.owner,now())) return false;
            Message msg;
            msg.set(video,s);
            unsigned chunk = s.unit.size-s.offset;
            if (chunk > fragment) chunk = fragment;
            memcpy(msg.data+header,s.unit.bytes+s.offset,chunk);
            if (!local.attached(s.owner)) return false;
            const int sent = io.write_screen(msg.data,header+chunk);
            if (sent < 0) return false;
            if (!sent) return true;
            s.offset += chunk;
            ++s.packets;
            if (s.offset == s.unit.size) { awaiting = true; break; }
        }
        return true;
    }
};

struct Viewer {
    Platform& platform;
    Stream& s;
    Client& client;
    channel::Channel& io;
    Id beat = 0;
    bool buffering = false;
    bool restart = false;
    bool signal(Type type) {
        Message msg;
        msg.set(type,s);
        return io.write_screen(msg.data,header) == 1;
    }
    bool command(const Frame& m) {
        if (!client.receive(m) || client.status().state == State::ended) return false;
        if (m.kind != Kind::admit) return true;
        const auto state = client.status();
        beat = now()+1000;
        return state.access == Access::view && s.create(state.owner) && signal(ready);
    }
    bool append(const Message& msg, unsigned length) {
        const unsigned epoch = unsigned(msg.get(48)), serial = unsigned(msg.get(52));
        const Id stamp = msg.get(56,8);
        const unsigned width = unsigned(msg.get(64)), height = unsigned(msg.get(68));
        const unsigned size = unsigned(msg.get(72));
        const bool key = msg.data[5] == 1;
        if (!length || length > fragment || msg.data[5] > 1 || !epoch || !serial ||
            !dimensions(width,height) || ((width|height)&1) || !size || size > max_bytes ||
            msg.get(76) != s.offset || s.offset >= size || length > size-s.offset) return false;
        if (!buffering) {
            restart = epoch == s.epoch+1;
            if (serial != s.serial+1 || stamp <= s.unit.stamp ||
                (restart ? !key : epoch != s.epoch || width != s.unit.width || height != s.unit.height))
                return false;
            s.epoch = epoch; s.serial = serial;
            s.unit = {s.unit.bytes,size,width,height,key,stamp};
            buffering = true;
        }
        Message expected;
        expected.set(video,s);
        if (memcmp(msg.data,expected.data,header)) return false;
        memcpy(s.unit.bytes+s.offset,msg.data+header,length);
        s.offset += length;
        ++s.packets;
        if (s.offset < size) return true;
        Picture picture{};
        if (!s.codec.decode(s.unit,restart,picture) || !platform.display(picture)) return false;
        if (!s.frames && !client.presented(s.owner)) return false;
        ++s.frames;
        s.changes += restart; s.keys += key;
        s.offset = 0;
        buffering = false;
        return signal(presented);
    }
    bool tick() {
        if (!platform.watching()) return false;
        if (s.owner.session && now() >= beat) {
            if (!signal(heartbeat)) return false;
            beat = now()+1000;
        }
        for (unsigned batch = 0; batch < 32; ++batch) {
            Message msg;
            const int n = io.read_screen(msg.data,sizeof(msg.data));
            if (!n) break;
            if (!msg.valid(s,n) || msg.data[4] != video || !append(msg,unsigned(n)-header)) return false;
        }
        return true;
    }
};
} // namespace

bool run(channel::Channel& io, Host& local, Broker& broker, Id handle, Client& client,
         const Frame& join, const wire::Link& link, bool host, const char* mode) {
    auto& platform = local.platform;
    auto& stream = local.stream;
    if (!platform.init(mode,host)) return false;
    const auto end = now()+185000;
    const auto start = now()+6000;
    while (!io.screen_open() && now() < start) channel::pause();
    Sender sender{local,broker,handle,io};
    Viewer viewer{platform,stream,client,io};
    bool connected = io.screen_open() && (host || control(io,join));
    while (connected && now() < end && io.screen_open()) {
        wire::Packet packet;
        int n = io.read(packet.bytes,sizeof(packet.bytes));
        if (n < 0) break;
        if (n) {
            Frame m{};
            if (wire::decode(packet.bytes,size_t(n),m) != wire::Error::ok ||
                wire::incoming(link,m) != wire::Error::ok ||
                !(host ? sender.command(m) : viewer.command(m))) break;
        }
        if (!(host ? sender.tick() : viewer.tick())) break;
        channel::pause();
    }
    if (host) {
        broker.stop_all();
        auto m = broker.termination(handle);
        if (m[F::source]) control(io,m);
    } else {
        auto m = client.cancel();
        if (m[F::source]) control(io,m);
    }
    platform.dismiss();
    platform.close_view();
    if (!host) stream.clear();
    const bool clean = platform.clean() && !local.captured && !local.notice.session &&
                       !stream.unit.bytes && stream.codec.empty() && !broker.active();
    printf("screen %u %u %u %u %u %u\n",local.opens,stream.frames,stream.packets,
           stream.keys,stream.changes,unsigned(clean));
    fflush(stdout);
    return connected && clean;
}
} // namespace odesk::screen
