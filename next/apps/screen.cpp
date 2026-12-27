#include "apps/screen.hpp"
#include "adapters/screen/media_clock.hpp"
#include "session/cadence.hpp"
#include "session/screen_wait.hpp"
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
    shown = false;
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
    // The local indicator belongs to the approved session, not the ICE path.
    return o.session && o.attempt == notice.attempt && o.session == notice.session &&
           o.permission == notice.permission && o.display == notice.display &&
           (o == notice || o == stream.owner) && platform.visible();
}
void Host::detach(Owner o) {
    if (o == notice) { notice = {}; platform.dismiss(); }
}
bool Host::open(Owner o) {
    if (captured || failed || o.generation != generation+1 || !stream.create(o)) return false;
    if (!attached(o)) { stream.clear(); return false; }
    ++opens;
    if (!platform.capture_open() || !attached(o)) {
        platform.capture_close();
        stream.clear();
        return false;
    }
    captured = true;
    generation = o.generation;
    edge = {};
    edge_epoch = suspended = 0;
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
    if (e.key == release_all) {
        if (!platform.release_inputs()) failed = true;
        return !failed;
    }
    if (!input_budget) return false;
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
enum Type : uint8_t { ready = 1, video, presented, heartbeat, interactive, hidden, resumed,
                      pulse, refresh, retry_picture, check_control, pending_picture, abandon_picture };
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
        if (type == heartbeat || type == ready || type == hidden || type == resumed ||
            type == pulse || type == check_control || type == pending_picture) return;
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
// Keep the 03B closed frame (including the owner's identity) authoritative.
// Only localize an allowlisted reason after validation, never display peer text.
bool closing(channel::Channel& io, const Frame& m, Notice reason) {
    if (m.kind != Kind::closed) return control(io,m);
    wire::Packet bytes;
    if (wire::encode(m,bytes) != wire::Error::ok || bytes.size+5 > sizeof(bytes.bytes)) return false;
    memmove(bytes.bytes+5,bytes.bytes,bytes.size);
    memcpy(bytes.bytes,"ODE1",4);
    bytes.bytes[4] = reason == Notice::first_timeout ? 1 : reason == Notice::offline ? 2 :
        reason == Notice::media_error ? 3 : reason == Notice::expired ? 4 :
        reason == Notice::interrupted ? 5 : 0;
    return io.send(bytes.bytes,bytes.size+5);
}

struct Sampling {
    uint64_t started = 0, encoded_at = 0, waiting = 0, sent = 0;
    unsigned blocked_ms = 0, paced_ms = 0;
    bool valid = false, pacing = false;
    int write(channel::Channel& io, const uint8_t* bytes, unsigned size) {
        bool paced = false;
        const int result = io.write_screen(bytes,size,false,&paced);
        if (valid && (waiting || !result)) {
            const auto t = media_now();
            if (waiting) (pacing ? paced_ms : blocked_ms) += unsigned(t-waiting);
            waiting = result ? 0 : t;
            pacing = paced;
        }
        return result;
    }
    void complete(Cadence& cadence, uint64_t ms, unsigned bytes) {
        if (valid && started <= encoded_at && encoded_at <= sent && sent <= ms)
            cadence.presented(ms,{unsigned(encoded_at-started),blocked_ms,unsigned(ms-sent),bytes,paced_ms});
        valid = false;
    }
};

struct RateStats {
    unsigned peak = 0, capture = 0, minimum = 61, budget = 61, last = 0;
    unsigned acquired = 0, encoded = 0, idle = 0;
    unsigned prev_acquired = 0, prev_encoded = 0, prev_presented = 0;
    uint64_t next = 0;
    void record(const Cadence& rate, bool managed, const Stream& s, uint64_t ms) {
        const auto p = rate.plan();
        if (p.target) {
            peak = higher(peak,p.target);
            capture = higher(capture,p.capture);
            minimum = lower(minimum,p.target);
            budget = lower(budget,p.budget);
            last = p.budget;
        }
        if (!managed) return;
        if (!next) {
            next = ms+1000;
            prev_presented = s.frames;
        }
        if (ms < next) return;
        const auto value = rate.limits();
        printf("@fps %u %u %u %u %u %u %u %u %u %u %u %u %u %u\n",
               unsigned(s.owner.generation),unsigned(ms-next+1000),value.requested,value.negotiated(),
               value.device,rate.source_limit(),p.budget,p.target,p.capture,p.bps,acquired-prev_acquired,encoded-prev_encoded,
               s.frames-prev_presented,unsigned(rate.limitation()));
        fflush(stdout);
        prev_acquired = acquired; prev_encoded = encoded; prev_presented = s.frames;
        next = ms+1000;
    }
};

struct SenderState {
    bool receiving = false, awaiting = false, paused = false;
    bool abandon = false;
    Id retry_after = 0, skip_since = 0, until = 0, last_peer = 0;
    Cadence rate{};
    CaptureSchedule<1> schedule{};
    Sampling sample{};
    RateStats stats{};
    unsigned device = 60, sustainable = 60;
    bool managed = false;
    unsigned rebuilds = 0, skips = 0;
    bool first = true;
    Id motion = 0, last_q = 0;
    bool first_key = true;
    Id next_beat = 0, next_reset = 0;
    bool silent = false, responded = false;
    bool input_announced = false;
#ifdef ODESK_SCREEN_TEST
    unsigned applied = 0;
    bool stall_packet = false;
    bool drop_pulses = false;
    bool late_control = false;
    Id release_control = 0;
#endif
    Notice result = Notice::interrupted;
};

struct Sender : SenderState {
    Host& local;
    Broker& broker;
    Id handle;
    channel::Channel& io;

    bool end(Notice reason) { result = reason; return false; }
    void interrupt() {
        rate.interrupt();
        schedule = {};
        sample = {};
        skip_since = 0;
    }
    void check_input_budget() {
        const auto limit = io.video_limit();
        const bool enabled = limit != 0;
        if (enabled != local.input_budget) interrupt();
        if (rate.budget(limit)) sample.valid = false;
        // The local deadline applies even without a controller release. Keep
        // the confirmed display epoch so a renewal can resume a static screen.
        if (!enabled && local.input_budget && local.stream.interactive &&
            !local.platform.release_inputs()) local.failed = true;
        local.input_budget = enabled;
    }
    void rebuild() {
        auto& s = local.stream;
        local.release_inputs(s.owner);
        local.platform.refresh();
        s.codec.reset();
        s.offset = s.unit.size = 0;
        first = true;
        skips = 0;
        awaiting = false;
        retry_after = 0;
        interrupt();
    }

    bool edge(const Frame& m, unsigned epoch, Event event) {
#ifdef ODESK_WEB_RTC
        if (io.web() && event.key != left_button) return false;
#endif
        auto& s = local.stream;
        const bool new_generation = first_key && s.owner.generation > 1;
        if (m.kind != Kind::key || !epoch || epoch > s.epoch || !event.valid() ||
            !m[F::q] || m[F::q] < last_q || (new_generation ? m[F::q] == last_q :
                m[F::q]-last_q > 1)) return false;
        if (last_q == m[F::q] && (local.edge != event || local.edge_epoch != epoch)) return false;
#ifdef ODESK_SCREEN_TEST
        const bool fresh = m[F::q] > last_q;
#endif
        first_key = false;
        local.edge = event;
        local.edge_epoch = epoch;
        last_q = m[F::q];
        auto response = broker.receive(handle,m,now());
        if (response.kind == Kind::receipt && response[F::phase] == unsigned(wire::Phase::completed))
            rate.activity();
#ifdef ODESK_SCREEN_TEST
        if (fresh && response.kind == Kind::receipt && response[F::phase] == unsigned(wire::Phase::completed))
            ++applied;
#endif
        if (response.kind == Kind::receipt &&
            response[F::phase] == unsigned(wire::Phase::rejected) &&
            response[F::reason] == unsigned(wire::Reason::denied)) {
            if (epoch != s.interactive) response = wire::receipt(m,wire::Phase::rejected,wire::Reason::stale);
            else if (!local.input_budget) response = wire::receipt(m,wire::Phase::rejected,wire::Reason::busy);
        }
        return !local.failed && response.kind == Kind::receipt && control(io,response);
    }

    bool command(const Frame& m) {
        if (m.kind == Kind::move) {
#ifdef ODESK_WEB_RTC
            if (io.web()) return false;
#endif
            auto status = broker.status(handle,now());
            auto o = status.owner;
            if (status.state != State::ready || status.access != Access::control ||
                m[F::s] != o.session || m[F::g] != o.generation || m[F::p] != o.permission ||
                m[F::d] != o.display || m[F::layout] != m[F::stream] ||
                m[F::stream] > local.stream.epoch) return false;
            if (m[F::q] <= motion || m[F::stream] != local.stream.interactive) return true;
            motion = m[F::q];
            if (!local.input_budget) return true;
            rate.activity();
            return local.apply(o,unsigned(m[F::stream]),{move,false,{unsigned(m[F::x]),unsigned(m[F::y])}}) ||
                   (!local.failed && local.suspended == m[F::stream]);
        }
        if (m.kind != Kind::join && m.kind != Kind::cancel) return false;
        const auto response = broker.receive(handle,m,now());
        if (m.kind == Kind::cancel && response[F::phase] == unsigned(wire::Phase::completed)) {
            responded = control(io,response);
            return end(Notice::cancelled);
        }
        return response.kind == Kind::receipt && control(io,response);
    }
    bool announce_input() {
        auto m = broker.admission(handle,now());
        m.kind = Kind::inputReady;
        m[F::control] = 0;
        input_announced = broker.input_ready(handle,local.stream.owner,now()) && control(io,m);
        return input_announced;
    }
    bool feedback() {
        Stream& s = local.stream;
        Message msg;
        const int n = io.read_screen(msg.data,sizeof(msg.data));
        if (n == 0) return true;
        if (n != int(header) || !msg.valid(s,n)) return false;
        Type type = Type(msg.data[4]);
        if (type != ready && type != presented && type != heartbeat && type != hidden && type != resumed &&
            type != refresh && type != retry_picture && type != check_control)
            return false;
        // Reliable media can cross a request issued while the next picture
        // was being sent. Never discard half of a packet sequence.
        if (type == refresh && msg.get(52) < s.serial) return true;
        Message expected;
        expected.set(type,s);
        FrameIntent intent{60,60,device};
        if (type == ready) {
            // Default all-zero ready stays byte-compatible with existing
            // native pairs and browsers. Only desktop peers may lower caps.
#ifdef ODESK_WEB_RTC
            if (io.web()) intent.receiver = 30;
            else
#endif
            if (msg.data[48] || msg.data[49]) {
                intent.requested = expected.data[48] = msg.data[48];
                intent.receiver = expected.data[49] = msg.data[49];
            }
        }
        if (memcmp(msg.data,expected.data,header)) return false;
        last_peer = now();
        if (type == refresh || type == retry_picture) {
            if (!receiving || paused || !local.publish(s.owner)) return false;
            if (type == retry_picture && !awaiting) return false;
            if (type == refresh && (awaiting || abandon)) return true;
            if (last_peer < next_reset) return type == refresh;
            next_reset = last_peer+1000;
            ++s.requests;
            if (type == refresh && s.unit.size) {
                // An AU partially written on the reliable stream must end
                // with an explicit boundary before a replacement IDR.
                if (!s.offset || s.offset >= s.unit.size) return false;
                local.release_inputs(s.owner);
                abandon = true;
                return !local.failed;
            }
            rebuild();
            silent = false;
            return !local.failed;
        }
        if (type == check_control) {
            const auto status = broker.status(handle,now());
            if (status.state != State::ready || status.access != Access::control) return false;
            auto m = broker.admission(handle,now());
            m.kind = Kind::inputReady;
            m[F::control] = 0;
            return control(io,m);
        }
        if (type == ready) {
            if (receiving || !rate.begin(intent,io.relayed(),sustainable)) return false;
            rate.budget(io.video_limit());
            receiving = true;
        } else if (type == hidden || type == resumed) {
            if (!receiving || paused == (type == hidden)) return false;
            paused = type == hidden;
            interrupt();
            if (!paused && (awaiting || s.unit.size)) until = last_peer+15000;
        } else if (type == presented) {
            if (!awaiting || !s.serial) return false;
            if (!s.shown && !broker.presented(handle,s.owner,now())) return false;
            auto state = broker.status(handle,now());
            if (state.access == Access::control && !s.interactive && s.epoch != local.suspended) {
                if (!s.shown && !input_announced && !announce_input()) return false;
                if (broker.status(handle,now()).state != State::ready) return false;
                msg.set(interactive,s);
                if (io.write_screen(msg.data,header,true) != 1) return false;
                s.interactive = s.epoch;
            }
            awaiting = false;
            s.shown = true;
            sample.complete(rate,media_now(),s.unit.size);
            ++s.frames;
            s.offset = s.unit.size = 0;
        }
        return true;
    }

    bool acquire() {
        Stream& s = local.stream;
        Image src{};
        sample = {};
        sample.started = media_now();
        const auto result = local.platform.acquire(src);
        if (result == Capture::idle) {
            ++stats.idle;
            rate.idle(media_now());
            return true;
        }
        if (result == Capture::rebuild) {
            if (!rebuilds) next_beat = 0;
            local.release_inputs(s.owner);
            s.codec.reset();
            first = true;
            skips = 0;
            retry_after = now()+150;
            interrupt();
            return ++rebuilds <= 8;
        }
        if (result != Capture::image) return false;
        ++stats.acquired;
        rate.activity();
        rate.source(src.refresh_fps);
        bool changed = first || src.width != s.width || src.height != s.height;
        if (changed) {
            rate.interrupt();
            local.release_inputs(s.owner);
            s.codec.reset();
        }
        const bool copied = src.time_ms > s.unit.stamp && s.codec.convert(src,rate.limits().negotiated());
        local.platform.release();
        if (!copied || !local.attached(s.owner)) return false;
        s.width = src.width;
        s.height = src.height;
        s.unit.stamp = src.time_ms;
        sample.valid = !changed;
        return encode(changed);
    }
    bool encode(bool changed) {
        Stream& s = local.stream;
        const auto p = rate.plan();
        if (!s.codec.encode(s.unit,media_now(),p.bps,p.target) || (changed && !s.unit.key)) return false;
        sample.encoded_at = media_now();
        if (!s.unit.size) {
            if (!skip_since) skip_since = sample.encoded_at;
            sample.valid = false;
            ++skips;
            return sample.encoded_at-skip_since < 3000;
        }
        ++stats.encoded;
        skip_since = 0;
        skips = 0;
        if (changed) { ++s.epoch; ++s.changes; }
        ++s.serial;
        s.keys += s.unit.key;
        first = false;
        rebuilds = 0;
        until = now()+(s.shown ? 15000 : 20000);
        return true;
    }

    bool tick() {
        auto status = broker.status(handle,now());
        if (status.state == State::ended) {
            if (status.cause == Cause::timeout && local.opens && !local.stream.frames)
                return end(Notice::first_timeout);
            return end(local.opens ? Notice::stopped : Notice::rejected);
        }
        if (local.failed) return end(Notice::media_error);
        const auto decision = local.platform.decision();
        if (decision == Decision::stop)
            return end(local.opens ? Notice::stopped : Notice::rejected);
        if (status.state == State::joining) return true;
        if (status.state == State::waiting) {
            if (decision == Decision::pending) return true;
            Access grant = decision == Decision::allow_control ? Access::control : Access::view;
            if (local.card.handle != handle ||
                !broker.decide(handle,local.card.desktop,grant,now()))
                return end(local.opens ? Notice::media_error : Notice::rejected);
            last_peer = now();
            if (!control(io,broker.admission(handle,now()))) return false;
#ifdef ODESK_WEB_RTC
#ifdef ODESK_SCREEN_TEST
            if (late_control) return true;
#endif
            if (io.web() && grant == Access::control) return announce_input();
#endif
            return true;
        }
#ifdef ODESK_SCREEN_TEST
        if (late_control && awaiting && !input_announced) {
            if (!release_control) release_control = now()+750;
            if (now() < release_control) return true;
        }
#endif
        if (now()-last_peer >= 15000) return end(Notice::offline);
        if (!feedback()) return false;
        Stream& s = local.stream;
        auto t = now();
        if (t-last_peer >= 15000) return end(Notice::offline);
        if (t-last_peer >= 5000 && !silent) {
            local.release_inputs(s.owner);
            silent = true;
        }
        if (silent && t-last_peer < 5000 && !s.unit.size && !awaiting) {
            silent = false;
            rebuild();
        }
        if (!receiving || paused) return true;
        const auto video_bps = io.video_limit();
        if (rate.budget(video_bps)) sample.valid = false;
        const auto ms = media_now();
        stats.record(rate,managed,s,ms);
        bool due = t >= next_beat;
#ifdef ODESK_SCREEN_TEST
        // Resume heartbeats after the refresh request but withhold the picture.
        if (drop_pulses && s.frames && !s.requests) due = false;
#endif
        if (due) {
            Message msg;
            // A rebuilding capture or a skipped encode means an update is
            // expected. Ordinary idle acquisition never arms the stall timer.
            bool pending = video_bps && s.shown && (rebuilds || skips);
#ifdef ODESK_WEB_RTC
            if (io.web()) pending = false;
#endif
            msg.set(pending ? pending_picture : pulse,s);
            const int written = io.write_screen(msg.data,header,true);
            if (written < 0) return false;
            if (written) next_beat = t+1000;
        }
        if ((s.unit.size || awaiting) && t >= until) return end(Notice::media_error);
        if (abandon) {
            Message msg;
            msg.set(abandon_picture,s);
            const int written = io.write_screen(msg.data,header,true);
            if (written <= 0) return written == 0;
            abandon = false;
            rebuild();
            return !local.failed;
        }
        // Keep processing approvals, cancel, input, feedback and pulses even
        // while the lease is absent. Do not capture work that cannot be sent.
        if (awaiting || !video_bps) return true;
        if (!s.unit.size) {
            const unsigned needs[] = {rate.plan().capture};
            if (t < retry_after || !schedule.poll(ms,needs)) return true;
            // Recheck the authenticated owner before acquisition and again AFTER
            // conversion/encode. A close can free s.unit while checking the gate.
            if (status.owner != s.owner || !local.publish(s.owner)) return false;
            // Rate control can skip the last change on a static desktop. In that
            // case retry the owned I420 copy without waiting for another DXGI event.
            if (skips ? !encode(false) : !acquire()) return end(Notice::media_error);
            return true; // service queued cancellation before sending anything
        }
#ifdef ODESK_WEB_RTC
        if (io.web()) {
            // Stream 2 carries ownership and layout only. Send one AU over SRTP,
            // waiting for a compositor acknowledgement before advancing.
            if (!broker.publish(handle,s.owner,now()) || !local.attached(s.owner)) return false;
            Message msg;
            msg.set(video,s);
            const int sent = sample.write(io,msg.data,header);
            if (sent <= 0) return sent == 0;
            if (!local.attached(s.owner) || !io.send_h264(s.unit.bytes,s.unit.size,s.unit.stamp))
                return end(Notice::media_error);
            ++s.packets;
            sample.sent = media_now();
            awaiting = true;
            return true;
        }
#endif
        for (unsigned batch = 0; batch < 16; ++batch) {
#ifdef ODESK_SCREEN_TEST
            if (stall_packet && s.frames == 1 && !s.requests && s.offset) return true;
#endif
            if (!broker.publish(handle,s.owner,now())) return false;
            Message msg;
            msg.set(video,s);
            unsigned chunk = s.unit.size-s.offset;
            if (chunk > fragment) chunk = fragment;
#ifdef ODESK_SCREEN_TEST
            if (stall_packet && s.frames == 1 && !s.requests) chunk = 1;
#endif
            memcpy(msg.data+header,s.unit.bytes+s.offset,chunk);
            if (!local.attached(s.owner)) return false;
            const int sent = sample.write(io,msg.data,header+chunk);
            if (sent < 0) return false;
            if (!sent) return true;
            s.offset += chunk;
            ++s.packets;
            if (s.offset == s.unit.size) { sample.sent = media_now(); awaiting = true; break; }
        }
        return true;
    }
};

struct ViewerState {
    Wait wait{};
    Notice shown = Notice::approval, result = Notice::interrupted;
    Id pause_begin = 0;
    bool retrying = false, control_seen = false;
    Id motion = 0, sent = 0, acknowledged = 0;
#ifdef ODESK_SCREEN_TEST
    unsigned receipts = 0;
#endif
    unsigned outstanding[128]{};
    Id beat = 0;
    bool buffering = false, paused = false, restart = false, deferred_refresh = false;
};

struct Viewer : ViewerState {
    Platform& platform;
    Stream& s;
    Client& client;
    channel::Channel& io;
    const wire::Link& link;
    FrameIntent intent{};
    bool end(Notice reason) { result = reason; return false; }
    bool announce(Notice n) {
        if (shown == n) return true;
        if (!platform.show(n)) return false;
        shown = n;
        return true;
    }
    bool freeze() {
        if (platform.events.allowed()) {
            platform.events.configure(false,0,0);
            ++s.freezes;
            if (!send({release_all})) return false;
        }
        return announce(wait.notice);
    }
    bool suspend() {
        // No final command may be sent to the lost transport. The host's
        // broker has its own local release gate before replacing the owner.
        if (platform.events.allowed()) ++s.freezes;
        platform.events.configure(false,0,0);
        s.clear();
        const auto q = sent, pointer = motion;
        static_cast<ViewerState&>(*this) = {};
        // Q belongs to the session. Lose old acknowledgement slots, not
        // sequence numbers. Never retransmit commands after a handoff.
        sent = acknowledged = q;
        motion = pointer;
        wait.notice = Notice::refreshing;
        return announce(wait.notice);
    }
    Frame input(Kind kind, Id q) const {
        Frame m{kind,link.minor};
        m[F::source] = link.local; m[F::target] = link.remote;
        m[F::s] = s.owner.session; m[F::g] = s.owner.generation; m[F::p] = s.owner.permission;
        m[F::q] = q;
        return m;
    }
    bool send(Event e) {
        if (!s.interactive || s.interactive != s.epoch || client.status().state != State::ready) return false;
        // Discard work queued by a native event pump that crossed expiry.
        if (e.key != release_all && !io.video_limit()) return true;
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
    bool signal(Type type) {
        Message msg;
        msg.set(type,s);
        if (type == ready && (intent.requested != 60 || intent.receiver != 60)) {
            msg.data[48] = uint8_t(intent.requested);
            msg.data[49] = uint8_t(intent.receiver);
        }
        return io.write_screen(msg.data,header,true) == 1;
    }
    bool command(const Frame& m) {
        if (m.kind == Kind::receipt && m[F::ref] == unsigned(Kind::key)) {
            const auto q = m[F::q];
            if (!q || q > sent || q < acknowledged || q > acknowledged+1 ||
                !wire::matches(input(Kind::key,q),m)) return false;
            if (m[F::phase] == unsigned(wire::Phase::rejected)) {
                // A raced key is retired in order, never replayed after renewal.
                if (m[F::reason] == unsigned(wire::Reason::stale)) {
                    if (outstanding[q%128] == s.epoch) s.interactive = 0;
                } else if (!io.leased_generation() || m[F::reason] != unsigned(wire::Reason::busy)) return false;
            } else if (m[F::phase] != unsigned(wire::Phase::completed)) return false;
            if (q > acknowledged && !paused && !wait.progress(now())) return end(wait.notice);
#ifdef ODESK_SCREEN_TEST
            if (q > acknowledged && m[F::phase] == unsigned(wire::Phase::completed)) ++receipts;
#endif
            acknowledged = q;
            return true;
        }
        if (m.kind == Kind::revoke) {
            const auto ack = client.revoke(m,client.status().owner.attempt);
            if (ack.kind == Kind::receipt) control(io,ack);
            return end(Notice::stopped);
        }
        if (m.kind == Kind::inputReady && wait.checked && client.status().state == State::ready) {
            const auto& o = s.owner;
            return o == Owner{m[F::a],m[F::s],m[F::g],m[F::p],m[F::d]} &&
                   m[F::layout] == 1 && m[F::stream] == 1;
        }
        if (!client.receive(m)) return false;
        if (client.status().state == State::ended) {
            if (!s.owner.session) return end(Notice::rejected);
            return end(Notice::stopped);
        }
        if (m.kind != Kind::admit) return true;
        const auto state = client.status();
        wait.admit(now());
        beat = now()+1000;
        if (state.owner.generation > 1) wait.notice = Notice::refreshing;
        return (state.access == Access::view || state.access == Access::control) &&
               s.create(state.owner) && announce(wait.notice) && signal(ready);
    }
    bool request_retry() {
        if (retrying || wait.asked) return end(Notice::media_error);
        retrying = wait.asked = true;
        wait.notice = Notice::refreshing;
        if (!freeze()) return false;
        ++s.requests;
        s.interactive = s.offset = 0;
        buffering = false;
        s.codec.reset();
        return signal(retry_picture);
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
            if (retrying && !restart) return false;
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
        if (!wait.fragment(now())) return end(wait.notice);
        memcpy(s.unit.bytes+s.offset,msg.data+header,length);
        s.offset += length;
        ++s.packets;
        if (s.offset < size) return true;
        platform.events.configure(io.video_limit() && !wait.blocked() && s.interactive &&
                                  client.status().state == State::ready,
                                  s.width,s.height);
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
        if (!platform.render(s.unit,restart)) return request_retry();
#else
        Picture picture{};
        if (!s.codec.decode(s.unit,restart,picture) || !platform.display(picture)) return request_retry();
#endif
        if (!wait.show(now())) return end(wait.notice);
        if (!s.shown && !client.presented(s.owner)) return false;
        s.shown = true;
        retrying = false;
        if (!announce(wait.notice)) return false;
        ++s.frames;
        s.changes += restart; s.keys += key;
        s.offset = 0;
        buffering = false;
        return signal(presented);
    }
    bool tick() {
        const auto state = client.status();
        if (s.owner.session && (!paused || !s.shown)) {
            if (state.state == State::ready && s.interactive) control_seen = true;
            const bool lacks_input = state.access == Access::control && !control_seen;
            auto action = wait.poll(now(),lacks_input);
            if (action == Action::end) return end(wait.notice);
            if (wait.blocked() && !freeze()) return false;
            if (action == Action::refresh && paused) deferred_refresh = true;
            else if (action == Action::refresh) {
                ++s.requests;
                if (!signal(refresh)) return false;
            }
            if (action == Action::check_control && !signal(check_control)) return false;
        }
        const bool budget = io.video_limit() != 0;
        if (!budget && s.interactive && platform.events.allowed() && !freeze()) return false;
        platform.events.configure(budget && !wait.blocked() && s.interactive && state.state == State::ready,
                                  buffering && restart ? 0 : s.width,buffering && restart ? 0 : s.height);
        if (!platform.watching()) return end(Notice::cancelled);
        if (!platform.events.flush([this](Event e){ return send(e); },now())) return false;
        if (s.owner.session && paused != platform.events.hidden) {
            paused = platform.events.hidden;
            if (paused) pause_begin = now();
            else {
                const auto t = now();
                wait.resume(t,t-pause_begin);
                if (deferred_refresh) deferred_refresh = wait.asked = false;
            }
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
            if (msg.data[4] == pulse || msg.data[4] == pending_picture) {
                const bool pending = msg.data[4] == pending_picture;
                Message expected;
                expected.set(pending ? pending_picture : pulse,s);
                if (n != int(header) || memcmp(expected.data,msg.data,header)) return false;
                if (!(pending ? wait.fragment(now()) : wait.progress(now()))) return end(wait.notice);
            } else if (msg.data[4] == abandon_picture) {
                Message expected;
                expected.set(abandon_picture,s);
                if (!buffering || !wait.asked || retrying || n != int(header) ||
                    memcmp(expected.data,msg.data,header)) return false;
                retrying = true;
                buffering = false;
                s.offset = s.interactive = 0;
                s.codec.reset();
            } else if (msg.data[4] == interactive) {
                Message expected;
                expected.set(interactive,s);
                if (n != int(header) || !s.shown || s.interactive || buffering ||
                    client.status().access != Access::control || memcmp(expected.data,msg.data,header)) return false;
                s.interactive = s.epoch;
            } else if (msg.data[4] != video || !append(msg,unsigned(n)-header))
                return end(wait.ended ? wait.notice : Notice::media_error);
        }
        return true;
    }
};
} // namespace

bool run(channel::Channel& io, Host& local, Broker& broker, Id handle, Client& client,
         const Frame& join, const wire::Link& link, bool host, const char* mode, Migration* migration) {
    auto& platform = local.platform;
    auto& stream = local.stream;
    FrameIntent intent;
    if (!strncmp(mode,"rate ",5)) {
        mode += 5;
        auto field = [&](unsigned& fps) {
            const auto digits = strspn(mode,"0123456789");
            if (!digits || digits > 2 || mode[digits] != ' ') return false;
            fps = 0;
            for (unsigned i = 0; i < digits; ++i) fps = fps*10+unsigned(*mode++-'0');
            ++mode;
            return true;
        };
        if (!field(intent.requested) || !field(host ? intent.device : intent.receiver) ||
            !intent.valid() || (host && intent.requested != 60)) return false;
    }
#ifdef ODESK_SCREEN_TEST
    if (!strcmp(mode,"bench-quota")) {
        if (!migration || io.leased_generation() != 1 || io.probe.file < 0 || io.probe.browser) return false;
        io.probe.quota = true;
        mode = "bench";
    }
    if (io.probe.file >= 0 && !strcmp(mode,"bench-load")) {
        io.probe.blocks = 1400;
        mode = "bench";
    }
#endif
    if (!platform.init(mode,host)) return false;
    const auto end = now()+185000;
    const auto start = now()+6000;
    if (!host && !platform.show(Notice::approval)) return false;
    bool cancelled = false;
    while (!io.screen_open() && now() < start) {
        if (!host && !platform.watching()) { cancelled = true; break; }
        channel::pause();
    }
    Sender sender{{},local,broker,handle,io};
    sender.device = intent.device;
    sender.managed = migration != nullptr;
#ifdef ODESK_SCREEN_TEST
    sender.drop_pulses = !strcmp(mode,"silent");
    sender.stall_packet = !strcmp(mode,"stall-packet");
    sender.late_control = !strcmp(mode,"web-late");
#endif
    Viewer viewer{{},platform,stream,client,io,link};
    viewer.intent = intent;
#ifdef ODESK_SCREEN_TEST
    const bool test = io.probe.file >= 0;
    const unsigned generations = !strcmp(mode,"migrate-twice") ? 3 :
        (!strcmp(mode,"migrate") || !strcmp(mode,"migrate-view")) ? 2 : 0;
    Id stop_after = 0;
    uint64_t began = now(), admit = 0, picture = 0, click = 0, ack = 0, feedback = 0;
#endif
    bool connected = !cancelled && io.screen_open() && (host || control(io,join));
    auto commands = [&]() {
        wire::Packet packet;
        if (host) sender.check_input_budget();
        for (unsigned batch = 0; batch < 32; ++batch) {
            const int n = io.read(packet.bytes,sizeof(packet.bytes));
            if (n <= 0) return n == 0;
            Frame m{};
            bool edge = host && n > 16 && !memcmp(packet.bytes,"ODI1",4);
            if (host && io.leased_generation()) sender.check_input_budget();
            bool closing_frame = !host && n > 5 && !memcmp(packet.bytes,"ODE1",4);
            unsigned skip = edge ? 16 : closing_frame ? 5 : 0;
            if (wire::decode(packet.bytes+skip,size_t(n)-skip,m) != wire::Error::ok ||
                wire::incoming(link,m) != wire::Error::ok) return false;
            if (closing_frame) {
                constexpr Notice reasons[] = {Notice::stopped, Notice::first_timeout, Notice::offline,
                                              Notice::media_error, Notice::expired, Notice::interrupted};
                if (m.kind != Kind::closed || packet.bytes[4] >= sizeof(reasons)/sizeof(*reasons) ||
                    !client.receive(m)) return false;
                return viewer.end(reasons[packet.bytes[4]]);
            } else if (edge) {
                Message h;
                memcpy(h.data,packet.bytes,16);
                Event e{unsigned(m[F::key]),m[F::down] != 0,
                        {unsigned(h.get(8,2)),unsigned(h.get(10,2))},unsigned(h.get(12))};
                if (!sender.edge(m,unsigned(h.get(4)),e)) return false;
            } else if (!(host ? sender.command(m) : viewer.command(m))) return false;
        }
        return true;
    };
#ifdef ODESK_WEB_RTC
    Id next_supervisor = 0;
#endif
    bool frozen = false;
    uint64_t fast_until = 0;
    while (connected && now() < end) {
        if (migration && !frozen) {
            const auto last = host ? sender.last_peer : viewer.wait.last_peer;
            const auto t = now();
            migration->silent_since = last && t >= last && t-last >= 5000 &&
                (host || !viewer.paused) ? last : 0;
            if (!host && viewer.wait.silent_until)
                migration->silent_since = viewer.wait.silent_until-15000;
        }
        const auto action = migration ? migration->poll(!io.screen_open()) : Handoff::keep;
        if (action == Handoff::stop) {
            if (host) sender.end(Notice::stopped);
            else viewer.end(Notice::stopped);
            break;
        }
        if (!host && client.status().state == State::recovering && now() >= client.status().deadline) {
            viewer.end(Notice::offline);
            break;
        }
        if (action == Handoff::freeze || action == Handoff::replaced) {
            if (host) {
                if (!frozen && stream.interactive) local.release_inputs(stream.owner);
                if (platform.decision() == Decision::stop ||
                    broker.status(handle,now()).state == State::ended) {
                    sender.end(Notice::stopped);
                    break;
                }
            } else {
                if (!frozen && !viewer.suspend()) break;
                if (!platform.watching()) { viewer.end(Notice::cancelled); break; }
            }
            frozen = action == Handoff::freeze;
            if (frozen) { channel::pause(); continue; }
            if (!io.screen_open()) break;
            if (host) {
                const auto q = sender.last_q, pointer = sender.motion;
                const auto sustainable = sender.rate.device_limit();
                static_cast<SenderState&>(sender) = {};
                sender.device = intent.device;
                sender.sustainable = sustainable;
                sender.managed = true;
                sender.last_q = q;
                sender.motion = pointer;
                sender.last_peer = now();
                if (!stream.owner.session || !local.attached(stream.owner) ||
                    !control(io,broker.admission(handle,now()))) break;
            }
            continue;
        }
        if (frozen || !io.screen_open()) break;
#ifdef ODESK_WEB_RTC
        if (io.web() && now() >= next_supervisor) {
            if (!io.web_supervisor_open()) { sender.end(Notice::cancelled); break; }
            next_supervisor = now()+50;
        }
#endif
        if (!commands()) {
            if (migration && !io.screen_open() && sender.result == Notice::interrupted &&
                viewer.result == Notice::interrupted) continue;
            break;
        }
        if (!host && !client.status().owner.session && now() >= end-85000) {
            viewer.result = Notice::expired;
            break;
        }
        const auto before_serial = stream.serial;
        if (!(host ? sender.tick() : viewer.tick())) {
            if (migration && !io.screen_open() && sender.result == Notice::interrupted &&
                viewer.result == Notice::interrupted) continue;
            break;
        }
#ifdef ODESK_SCREEN_TEST
        if (generations && host && stream.owner.generation >= generations && stream.shown) {
            if (!stop_after) stop_after = now()+500;
            if (now() >= stop_after) {
                const auto state = broker.status(handle,now());
                const bool verified = state.state == State::viewing ||
                    (state.state == State::ready && sender.applied == 2);
                sender.end(verified ? Notice::stopped : Notice::media_error);
                break;
            }
        }
        if (test) {
            const auto& o = stream.owner;
            const auto ms = now()-began;
            if (o.session && !admit) admit = ms;
            if (stream.frames && !picture) picture = ms;
            if (viewer.sent && !click) click = ms;
            if (viewer.acknowledged == 2 && !ack) ack = ms;
            if (stream.frames == 2 && !feedback) feedback = ms;
            if (ms > (io.probe.blocks > 1 ? 90000u : 20000u)) break;
            if (feedback) {
                if (io.probe.quota && !io.video_limit()) break;
                if (!stream.interactive || (host && !local.attached(o)) ||
                    !io.probe.tick(link.local,link.remote,link.minor,o.session,o.generation,o.permission)) break;
                if (!host && io.probe.completed && io.probe.done() && ack) {
                    viewer.end(Notice::cancelled);
                    break;
                }
            }
        }
#endif
        if (stream.serial != before_serial) {
            fast_until = media_now()+500;
            // Recheck stop/approval immediately after encoding, then start
            // sending. Waiting another OS tick here penalises every frame.
            if (host) continue;
        }
        io.screen_pause(media_now() < fast_until);
    }
    auto reason = host ? sender.result : viewer.result;
    if (now() >= end) reason = Notice::expired;
    if (cancelled) reason = Notice::cancelled;
#ifdef ODESK_SCREEN_TEST
    if (generations && !host && stream.frames >= generations &&
        viewer.receipts != (viewer.sent ? 2u : 0u)) reason = Notice::media_error;
#endif
    // No more event dispatch, capture or publication after this point. Close
    // the authenticated owner before draining the final control notification.
    platform.events.configure(false,0,0);
    Frame cancel{};
    if (host) {
        broker.stop_all();
        auto m = broker.termination(handle);
        if (!frozen && !sender.responded && m[F::source]) closing(io,m,reason);
    } else {
        if (reason != Notice::cancelled) platform.show(reason);
        cancel = client.cancel();
        if (connected && !frozen && cancel[F::source]) control(io,cancel);
        stream.clear();
    }
    platform.dismiss();
    const auto deadline = now()+150;
    bool confirmed = false;
    while (!frozen && io.screen_open() && now() < deadline) {
        if (!host && cancel[F::source]) {
            wire::Packet packet;
            Frame ack{};
            int n = io.read(packet.bytes,sizeof(packet.bytes));
            if (n < 0) break;
            if (n && wire::decode(packet.bytes,size_t(n),ack) == wire::Error::ok &&
                wire::incoming(link,ack) == wire::Error::ok && wire::matches(cancel,ack) &&
                ack[F::phase] == unsigned(wire::Phase::completed)) {
                confirmed = true;
                break;
            }
        } else if (io.drained() && now()+130 >= deadline) break;
        channel::pause();
    }
#ifdef ODESK_SCREEN_TEST
    if (host && !strcmp(mode,"cadence")) {
        const auto& r = sender.stats;
        const auto v = sender.rate.limits();
        printf("cadence %u %u %u %u %u %u %u %u %u %u %u %u\n",v.requested,v.negotiated(),
               r.peak,r.capture,r.acquired,r.encoded,stream.frames,r.idle,unsigned(now()-began),
               r.minimum,r.budget,r.last);
    }
    if (test) {
        const auto& p = io.probe;
        printf("probe %u %u %u %u %u %u %u %u %u %u %u\n",unsigned(admit),unsigned(picture),
               unsigned(click),unsigned(ack),unsigned(feedback),unsigned(p.received),unsigned(p.acknowledged),
               p.samples,p.played,unsigned(p.decoded),unsigned(p.completed && p.done()));
    }
#endif
    io.close();
#ifndef ODESK_SCREEN_TEST
    if (!host && reason != Notice::cancelled) {
        const auto leave = now()+2200;
        while (now() < leave && platform.watching()) channel::pause();
    }
#endif
    platform.close_view();
    const bool clean = platform.clean() && !local.captured && !local.notice.session &&
                       !stream.unit.bytes && !stream.owner.session && stream.codec.empty() &&
                       !broker.active() && io.released() && !platform.events.allowed() &&
                       (host || client.status().state == State::ended);
    printf("screen %u %u %u %u %u %u %s %u %u %u\n",local.opens,stream.frames,stream.packets,
           stream.keys,stream.changes,unsigned(clean),label(reason),stream.requests,stream.freezes,
           unsigned(host ? sender.responded : confirmed));
    fflush(stdout);
    return clean;
}
} // namespace odesk::screen
