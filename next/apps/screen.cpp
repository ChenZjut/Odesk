#include "apps/screen.hpp"
#ifdef ODESK_SCREEN_TEST
#include "adapters/screen/avcc.hpp"
#endif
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
    width = height = interactive = 0;
}

Surface Host::surface() const {
    bool ok = !prompting || platform.decision() != Decision::stop;
    return {1,1,ok,false,ok,ok,ok,ok};
}
bool Host::prompt(const Card& c) {
    if ((c.requested != Access::view && c.requested != Access::control) || prompting || notice.session) return false;
    card = c;
    const auto& d = c.visitor.device;
    Source source{c.until, unsigned(d.actor), d.service.realm == devices::Realm::lan, {}};
    source.control = c.requested == Access::control;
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
    const auto allowed = platform.decision();
    if (notice.session || (!(a == Access::view && allowed == Decision::allow_view) &&
        !(a == Access::control && allowed == Decision::allow_control && card.requested == a)) ||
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
void Host::release_inputs(Owner o) {
    if (!o.session || o != stream.owner) return;
    stream.interactive = 0;
    if (!platform.release_inputs()) failed = true;
}
bool Host::apply(Owner o, unsigned epoch, Event e) {
    if (!epoch || epoch != stream.interactive || epoch != stream.epoch || !publish(o) ||
        platform.decision() != Decision::allow_control || failed) return false;
    if (!platform.current_layout(stream.width,stream.height)) {
        suspended = epoch;
        release_inputs(o);
        return false;
    }
    if (!platform.inject(e,stream.width,stream.height)) failed = true;
    return !failed;
}
bool Host::key(Owner o, uint16_t code, bool down) {
    return edge.key == code && edge.down == down && apply(o,edge_epoch,edge);
}

namespace {
// Private screen probe media envelope on stream 2.
// Fixed big endian fields, no native ABI padding. At most one unacknowledged AU.
constexpr unsigned header = 80, fragment = 4096;
static_assert(header+fragment <= channel::Channel::max_packet);
enum Type : uint8_t { ready = 1, video, presented, heartbeat, interactive, hidden, resumed };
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
        if (type == heartbeat || type == ready || type == hidden || type == resumed) return;
        put(48,s.epoch); put(52,s.serial);
        put(56,s.unit.stamp,8);
        if (type != video) return;
        data[5] = s.unit.key;
        data[6] = uint8_t(s.unit.width-s.width);
        data[7] = uint8_t(s.unit.height-s.height);
        put(64,s.unit.width); put(68,s.unit.height);
        put(72,s.unit.size); put(76,s.offset);
    }
    bool valid(const Stream& s, int n) const {
        if (n < int(header) || n > int(sizeof(data)) || memcmp(data,"ODV1",4) ||
            data[6] > 1 || data[7] > 1 || !s.owner.session) return false;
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
    bool receiving = false, awaiting = false, paused = false;
    Id next_capture = 0, until = 0, last_peer = 0;
    unsigned rebuilds = 0, skips = 0;
    bool first = true;
    Id motion = 0, last_q = 0;

    bool edge(const Frame& m, unsigned epoch, Event event) {
        auto& s = local.stream;
        if (m.kind != Kind::key || !epoch || epoch > s.epoch || !event.valid() ||
            !m[F::q] || m[F::q] < last_q || m[F::q] > last_q+1) return false;
        if (last_q == m[F::q] && (local.edge != event || local.edge_epoch != epoch)) return false;
        local.edge = event;
        local.edge_epoch = epoch;
        last_q = m[F::q];
        auto response = broker.receive(handle,m,now());
        if (epoch != s.interactive && response.kind == Kind::receipt &&
            response[F::phase] == unsigned(wire::Phase::rejected) &&
            response[F::reason] == unsigned(wire::Reason::denied))
            response = wire::receipt(m,wire::Phase::rejected,wire::Reason::stale);
        return !local.failed && response.kind == Kind::receipt && control(io,response);
    }

    bool command(const Frame& m) {
        if (m.kind == Kind::move) {
            auto status = broker.status(handle,now());
            auto o = status.owner;
            if (status.state != State::ready || status.access != Access::control ||
                m[F::s] != o.session || m[F::g] != o.generation || m[F::p] != o.permission ||
                m[F::d] != o.display || m[F::layout] != m[F::stream] ||
                m[F::stream] > local.stream.epoch) return false;
            if (m[F::q] <= motion || m[F::stream] != local.stream.interactive) return true;
            motion = m[F::q];
            return local.apply(o,unsigned(m[F::stream]),{move,false,{unsigned(m[F::x]),unsigned(m[F::y])}}) ||
                   (!local.failed && local.suspended == m[F::stream]);
        }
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
        if (type != ready && type != presented && type != heartbeat && type != hidden && type != resumed)
            return false;
        Message expected;
        expected.set(type,s);
        if (memcmp(msg.data,expected.data,header)) return false;
        last_peer = now();
        if (type == ready) {
            if (receiving) return false;
            receiving = true;
        } else if (type == hidden || type == resumed) {
            if (!receiving || paused == (type == hidden)) return false;
            paused = type == hidden;
            if (!paused && (awaiting || s.unit.size)) until = last_peer+6000;
        } else if (type == presented) {
            if (!awaiting || !s.serial) return false;
            if (!s.frames && !broker.presented(handle,s.owner,now())) return false;
            auto state = broker.status(handle,now());
            if (state.access == Access::control && !s.interactive && s.epoch != local.suspended) {
                if (!s.frames) {
                    auto m = broker.admission(handle,now());
                    m.kind = Kind::inputReady;
                    m[F::control] = 0;
                    if (!broker.input_ready(handle,s.owner,now()) || !control(io,m)) return false;
                }
                if (broker.status(handle,now()).state != State::ready) return false;
                msg.set(interactive,s);
                if (io.write_screen(msg.data,header) != 1) return false;
                s.interactive = s.epoch;
            }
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
            local.release_inputs(s.owner);
            s.codec.reset();
            first = true;
            skips = 0;
            next_capture = now()+150;
            return ++rebuilds <= 8;
        }
        if (result != Capture::image) return false;
        bool changed = first || src.width != s.width || src.height != s.height;
        if (changed) {
            local.release_inputs(s.owner);
            s.codec.reset();
        }
        const bool copied = src.time_ms > s.unit.stamp && s.codec.convert(src);
        local.platform.release();
        if (!copied || !local.attached(s.owner)) return false;
        s.width = src.width;
        s.height = src.height;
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
        if (status.state == State::ended || local.failed) return false;
        if (local.platform.decision() == Decision::stop) return false;
        if (status.state == State::joining) return true;
        if (status.state == State::waiting) {
            if (local.platform.decision() == Decision::pending) return true;
            Access grant = local.platform.decision() == Decision::allow_control ? Access::control : Access::view;
            if (local.card.handle != handle ||
                !broker.decide(handle,local.card.desktop,grant,now())) return false;
            last_peer = now();
            return control(io,broker.admission(handle,now()));
        }
        if (!feedback() || now()-last_peer >= 6000) return false;
        Stream& s = local.stream;
        if (!receiving || paused) return true;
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
    const wire::Link& link;
    Id motion = 0, sent = 0, acknowledged = 0;
    unsigned outstanding[128]{};
    Frame input(Kind kind, Id q) const {
        Frame m{kind,link.minor};
        m[F::source] = link.local; m[F::target] = link.remote;
        m[F::s] = s.owner.session; m[F::g] = s.owner.generation; m[F::p] = s.owner.permission;
        m[F::q] = q;
        return m;
    }
    bool send(Event e) {
        if (!s.interactive || s.interactive != s.epoch || client.status().state != State::ready) return false;
        if (e.key == move) {
            auto m = input(Kind::move,++motion);
            m[F::layout] = m[F::stream] = s.epoch;
            m[F::d] = s.owner.display; m[F::x] = e.point.x; m[F::y] = e.point.y;
            return control(io,m);
        }
        // ODI1 binds a 03B ordered key to the visible generation, click position
        // and optional scalar. It is private to this pair of screen probes.
        if (sent-acknowledged >= 128) return false;
        auto m = input(Kind::key,++sent);
        outstanding[sent%128] = s.epoch;
        m[F::key] = e.key; m[F::down] = e.down;
        wire::Packet packet;
        Message msg;
        if (wire::encode(m,packet) != wire::Error::ok || packet.size+16 > sizeof(msg.data)) return false;
        memcpy(msg.data,"ODI1",4);
        msg.put(4,s.epoch); msg.put(8,e.point.x,2); msg.put(10,e.point.y,2); msg.put(12,e.value);
        memcpy(msg.data+16,packet.bytes,packet.size);
        return io.send(msg.data,16+packet.size);
    }
    Id beat = 0;
    bool buffering = false, paused = false;
    bool restart = false;
    bool signal(Type type) {
        Message msg;
        msg.set(type,s);
        return io.write_screen(msg.data,header) == 1;
    }
    bool command(const Frame& m) {
        if (m.kind == Kind::receipt && m[F::ref] == unsigned(Kind::key)) {
            const auto q = m[F::q];
            if (!q || q > sent || q < acknowledged || q > acknowledged+1 ||
                !wire::matches(input(Kind::key,q),m)) return false;
            if (m[F::phase] != unsigned(wire::Phase::completed) &&
                !(m[F::phase] == unsigned(wire::Phase::rejected) &&
                  m[F::reason] == unsigned(wire::Reason::stale))) return false;
            if (m[F::phase] == unsigned(wire::Phase::rejected) && outstanding[q%128] == s.epoch)
                s.interactive = 0;
            acknowledged = q;
            return true;
        }
        if (!client.receive(m) || client.status().state == State::ended) return false;
        if (m.kind != Kind::admit) return true;
        const auto state = client.status();
        beat = now()+1000;
        return (state.access == Access::view || state.access == Access::control) &&
               s.create(state.owner) && signal(ready);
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
            const unsigned visible_w = width-msg.data[6], visible_h = height-msg.data[7];
            if (!dimensions(visible_w,visible_h) ||
                (!restart && (visible_w != s.width || visible_h != s.height))) return false;
            if (serial != s.serial+1 || stamp <= s.unit.stamp ||
                (restart ? !key : epoch != s.epoch || width != s.unit.width || height != s.unit.height))
                return false;
            if (restart) {
                s.interactive = 0;
                platform.events.configure(false,0,0);
            }
            s.width = visible_w; s.height = visible_h;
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
        platform.events.configure(s.interactive && client.status().state == State::ready,s.width,s.height);
#ifdef ODESK_SCREEN_TEST
        // Exercise the exact Mac framing parser on every real OpenH264 AU,
        // including non-Apple runners. No change to production memory usage.
        Avcc packet;
        auto* data = static_cast<uint8_t*>(malloc(s.unit.size+4096));
        const bool parsed = packet.parse(s.unit,data,s.unit.size+4096);
        free(data);
        if (!parsed) return false;
#endif
#ifdef ODESK_MAC_VIEW
        if (!platform.render(s.unit,restart)) return false;
#else
        Picture picture{};
        if (!s.codec.decode(s.unit,restart,picture) || !platform.display(picture)) return false;
#endif
        if (!s.frames && !client.presented(s.owner)) return false;
        ++s.frames;
        s.changes += restart; s.keys += key;
        s.offset = 0;
        buffering = false;
        return signal(presented);
    }
    bool tick() {
        platform.events.configure(s.interactive && client.status().state == State::ready,
                                  buffering && restart ? 0 : s.width,buffering && restart ? 0 : s.height);
        if (!platform.watching()) return false;
        if (!platform.events.flush([this](Event e){ return send(e); },now())) return false;
        if (s.owner.session && paused != platform.events.hidden) {
            paused = platform.events.hidden;
            if (!signal(paused ? hidden : resumed)) return false;
        }
        if (s.owner.session && now() >= beat) {
            if (!signal(heartbeat)) return false;
            beat = now()+1000;
        }
        if (paused) return true;
        for (unsigned batch = 0; batch < 32; ++batch) {
            Message msg;
            const int n = io.read_screen(msg.data,sizeof(msg.data));
            if (!n) break;
            if (!msg.valid(s,n)) return false;
            if (msg.data[4] == interactive) {
                Message expected;
                expected.set(interactive,s);
                if (n != int(header) || !s.frames || s.interactive || buffering ||
                    client.status().access != Access::control || memcmp(expected.data,msg.data,header)) return false;
                s.interactive = s.epoch;
            } else if (msg.data[4] != video || !append(msg,unsigned(n)-header)) return false;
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
    Viewer viewer{platform,stream,client,io,link};
    bool connected = io.screen_open() && (host || control(io,join));
    auto commands = [&]() {
        wire::Packet packet;
        for (unsigned batch = 0; batch < 32; ++batch) {
            const int n = io.read(packet.bytes,sizeof(packet.bytes));
            if (n <= 0) return n == 0;
            Frame m{};
            bool edge = host && n > 16 && !memcmp(packet.bytes,"ODI1",4);
            unsigned skip = edge ? 16 : 0;
            if (wire::decode(packet.bytes+skip,size_t(n)-skip,m) != wire::Error::ok ||
                wire::incoming(link,m) != wire::Error::ok) return false;
            if (edge) {
                Message h;
                memcpy(h.data,packet.bytes,16);
                Event e{unsigned(m[F::key]),m[F::down] != 0,
                        {unsigned(h.get(8,2)),unsigned(h.get(10,2))},unsigned(h.get(12))};
                if (!sender.edge(m,unsigned(h.get(4)),e)) return false;
            } else if (!(host ? sender.command(m) : viewer.command(m))) return false;
        }
        return true;
    };
    while (connected && now() < end && io.screen_open() && commands()) {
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
