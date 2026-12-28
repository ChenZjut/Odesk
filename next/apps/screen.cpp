#include "apps/screen.hpp"
#include "apps/audio.hpp"
#include "apps/decode_queue.hpp"
#include "adapters/screen/media_clock.hpp"
#include "session/send_queue.hpp"
#include "session/office.hpp"
#include "session/scene.hpp"
#include "session/formats.hpp"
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
    worker.stop();
    texture.reset();
    free(decoded);
    decoded = nullptr;
    codec.reset();
    free(unit.bytes);
    unit = {};
    owner = {};
    shown = false;
    video_stamp=displayed=0;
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
// Fixed big endian fields, no native ABI padding. One partial AU at a time.
constexpr unsigned header = 80, fragment = 4096;
static_assert(header+fragment <= channel::Channel::max_packet);
enum Type : uint8_t { ready = 1, video, presented, heartbeat, interactive, hidden, resumed,
                      pulse, refresh, retry_picture, check_control, pending_picture, abandon_picture, skipped,
                      format_offer, format_accept, pointer_update, attention, scene_ready };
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
    void view(const Stream& s,Tier tier,unsigned dpi) {
        set(heartbeat,s);
        data[4]=attention;
        data[5]=uint8_t(tier);
        put(48,dpi,2);
    }
    void cursor(const Stream& s,Pointer value) {
        set(heartbeat,s);
        data[4]=pointer_update;
        data[5]=uint8_t(value.mode);
        put(48,s.epoch);
        put(52,value.x,2);
        put(54,value.y,2);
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
        reason == Notice::interrupted ? 5 : reason == Notice::incompatible ? 6 : 0;
    return io.send(bytes.bytes,bytes.size+5);
}

struct FormatMessage {
    unsigned format=0, epoch=0, serial=0;
    video::Limits size{};
    void write(Message& m,Type type,const Stream& s) const {
        m.set(heartbeat,s);
        m.data[4]=type;
        m.put(48,epoch); m.put(52,serial);
        m.put(56,format,1); m.put(57,size.fps,1);
        m.put(58,size.width,2); m.put(60,size.height,2);
    }
};
void capabilities(Message& m,video::Caps c) {
    m.put(50,1,1); m.put(51,c.formats,1); m.put(52,c.hardware,1); m.put(53,c.required,1);
    m.put(54,c.limit.width,2); m.put(56,c.limit.height,2); m.put(58,c.limit.fps,1);
}
void trace_codec(const char* phase,unsigned format,unsigned backend) {
    fprintf(stderr,"09A %s %s %s\n",phase,video::name(format),video::backend(backend));
}
struct Sampling {
    uint64_t started = 0, encoded_at = 0, waiting = 0;
    unsigned blocked_ms = 0, paced_ms = 0;
    bool valid = false, pacing = false;
    int write(channel::Channel& io, const uint8_t* bytes, unsigned size) {
        bool paced = false;
        const int result = io.write_screen(bytes,size,false,&paced);
        if (waiting || !result) {
            const auto t = media_now();
            if (waiting) (pacing ? paced_ms : blocked_ms) += unsigned(t-waiting);
            waiting = result ? 0 : t;
            pacing = paced;
        }
        return result;
    }
};

struct RateStats {
    unsigned peak = 0, capture = 0, minimum = 121, budget = 121, last = 0;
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
    video::Caps remote{};
    video::Choice active{};
    FormatMessage offer{};
    bool negotiated=false, waiting_format=false, accepted=false;
    unsigned failed_formats=0, last_bps=0, repair_attempts=0;
    EncoderRate encoder_rate;
    bool receiving = false, paused = false, finished = false, after_resume=false;
    SendWindow flights{};
    CaptureSlot raw{};
    unsigned depth = 4, confirmed_epoch = 0, peak = 0, dropped = 0, superseded = 0;
    unsigned peak_queue = 0, peak_age = 0, peak_block = 0, peak_pace = 0, peak_encode = 0;
    unsigned repair_bytes = 0, video_bytes = 0;
    bool repairing = false;
    bool abandon = false;
    Id retry_after = 0, skip_since = 0, until = 0, last_peer = 0;
    Cadence rate{};
    Office office{};
    SceneHost policy{};
    Frame subscription{};
    unsigned scene_epoch=0, scene_serial=0;
    uint64_t next_scene=0;
    Attention view{};
    bool initial_scale=true;
    StableRate stable{};
    Motion reported=Motion::steady;
    Tier reported_tier=Tier::active;
    unsigned reported_dpi=96;
    bool painted=false;
    PointerChannel cursor{};
    unsigned duplicates=0, refinements=0, pointers=0, wakes=0, detail_bytes=0;
    uint64_t last_source=0;
    CaptureSchedule<1> schedule{};
    RefreshRetry refresh_retry{};
    Sampling sample{};
    RateStats stats{};
    unsigned device = 60, sustainable = 120;
    bool managed = false;
    unsigned skips = 0;
    video::TexturePlan gpu{};
    unsigned copies=0, readbacks=0, conversions=0, native=0, uploads=0, fallbacks=0;
#if defined(ODESK_SCREEN_TEST) && defined(_WIN32)
    bool synthetic_gpu=false, fail_gpu=false, timeout_gpu=false;
#endif
    bool first = true;
    Id motion = 0, last_q = 0;
    bool first_key = true;
    Id next_beat = 0, next_reset = 0;
    bool silent = false, responded = false;
    bool input_announced = false;
#ifdef ODESK_SCREEN_TEST
    unsigned applied = 0;
    bool burst = false, released_in_burst = false, backlog = false;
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
    video::Paths paths{};

    bool end(Notice reason) {
        if (result!=Notice::incompatible) result = reason;
        return false;
    }
    void invalidate_samples() {
        sample.valid = false;
        flights.invalidate_samples();
    }
    void interrupt() {
        office={};
        cursor={};
        rate.interrupt();
        schedule = {};
        refresh_retry = {};
        sample = {};
        flights.invalidate_samples();
        skip_since = 0;
    }
    void check_input_budget() {
        const auto limit = io.video_limit();
        const bool enabled = limit != 0;
        if (enabled != local.input_budget) interrupt();
        if (rate.budget(stable.apply(media_now(),limit))) invalidate_samples();
        // The local deadline applies even without a controller release. Keep
        // the confirmed display epoch so a renewal can resume a static screen.
        if (!enabled && local.input_budget && local.stream.interactive &&
            !local.platform.release_inputs()) local.failed = true;
        local.input_budget = enabled;
    }
    void rebuild() {
        auto& s = local.stream;
        s.worker.stop();
        s.texture.reset();
        accepted = waiting_format = false;
        local.release_inputs(s.owner);
        local.platform.refresh();
        s.codec.reset();
        s.offset = s.unit.size = 0;
        first = true;
        skips = 0;
        flights = {};
        raw = {};
        finished = false;
        retry_after = 0;
        interrupt();
    }

    bool edge(const Frame& m, unsigned epoch, Event event) {
#ifdef ODESK_WEB_RTC
        if (io.web() && (event.key != left_button || event.relative)) return false;
#endif
        auto& s = local.stream;
        const bool new_generation = first_key && s.owner.generation > 1;
        if (event.relative && (!local.platform.game_channel || policy.current!=Scene::game)) return false;
        if (m.kind != Kind::key || !epoch || epoch > s.epoch || !event.valid() ||
            !m[F::q] || m[F::q] < last_q || (new_generation ? m[F::q] == last_q :
                m[F::q]-last_q > 1)) return false;
        if (last_q == m[F::q] && (local.edge != event || local.edge_epoch != epoch)) return false;
        const bool fresh = m[F::q] > last_q;
        first_key = false;
        local.edge = event;
        local.edge_epoch = epoch;
        last_q = m[F::q];
        auto response = broker.receive(handle,m,now());
        if (fresh && response.kind == Kind::receipt && response[F::phase] == unsigned(wire::Phase::completed)
            && !paused && epoch==s.interactive && local.input_budget) {
            const auto ms=media_now();
            if (event.key==release_all) office={};
            if (event.key==left_button) office.button(event.down);
            if (event.key==17) office.modifier(event.down);
            const bool release=event.key==release_all ||
                (!event.down && (event.key==left_button || event.key==17));
            const bool cold=rate.plan().capture<rate.plan().target;
            if (!release && office.input(ms,event.key==wheel || event.key==horizontal) &&
                (policy.current!=Scene::game || cold)) {
                schedule={}; // one immediate poll per burst, never per wheel notch
                ++wakes;
            }
            if (!release) rate.wake(ms);
        }
#ifdef ODESK_SCREEN_TEST
        if (fresh && response.kind == Kind::receipt && response[F::phase] == unsigned(wire::Phase::completed)) {
            ++applied;
            if (burst && event.key == release_all && s.unit.key && s.offset && s.unit.size > 8192)
                released_in_burst = true;
        }
#endif
        if (response.kind == Kind::receipt &&
            response[F::phase] == unsigned(wire::Phase::rejected) &&
            response[F::reason] == unsigned(wire::Reason::denied)) {
            if (epoch != s.interactive) response = wire::receipt(m,wire::Phase::rejected,wire::Reason::stale);
            else if (!local.input_budget) response = wire::receipt(m,wire::Phase::rejected,wire::Reason::busy);
        }
        return !local.failed && response.kind == Kind::receipt && control(io,response);
    }

    unsigned window() const { return policy.current==Scene::game ? lower(2,depth) : depth; }
    bool report_scene(const Frame& m,Feedback type) {
        const bool denied=type==Feedback::refused;
        auto reply=wire::receipt(m,denied ? wire::Phase::rejected : wire::Phase::completed,
                                 denied ? wire::Reason::denied : wire::Reason::ok);
        wire::Packet packet;
        if (wire::encode(reply,packet)!=wire::Error::ok || packet.size+24>sizeof(packet.bytes)) return false;
        const auto p=rate.plan();
        Message h;
        memcpy(h.data,"ODS1",4);
        h.data[4]=uint8_t(type);
        h.data[5]=uint8_t(policy.current);
        h.data[6]=uint8_t(rate.constraint());
        h.data[7]=uint8_t(p.target);
        h.data[8]=uint8_t(p.capture);
        h.put(12,policy.revision);
        h.put(16,++scene_serial);
        h.put(20,p.bps);
        memmove(packet.bytes+24,packet.bytes,packet.size);
        memcpy(packet.bytes,h.data,24);
        next_scene=now()+2000;
        return io.send(packet.bytes,packet.size+24);
    }
    bool scene_command(const Frame& m,bool query) {
        auto& s=local.stream;
        if (!local.platform.menu.supported || !s.shown || !local.publish(s.owner) ||
            m[F::q]>UINT32_MAX || m[F::s]!=s.owner.session || m[F::g]!=s.owner.generation ||
            m[F::p]!=s.owner.permission || m[F::d]!=s.owner.display ||
            m[F::stream]!=s.epoch || m[F::layout]!=s.epoch || scene_epoch!=s.epoch ||
            broker.status(handle,now()).owner!=s.owner) return true;
        const auto q=unsigned(m[F::q]);
        if (q<policy.latest || q<subscription[F::q]) return true;
        if (query) {
            subscription=m;
            return report_scene(m,Feedback::snapshot);
        }
        const auto was=policy.current;
        const auto result=policy.set(q,Scene(m[F::mode]),!paused && io.video_limit() &&
            (local.platform.scene_mask & (1u<<m[F::mode])));
        subscription=m;
        if (was!=policy.current) {
            if (was==Scene::game && !local.platform.release_inputs()) return false;
            invalidate_samples();
        }
        rate.prefer(policy.current);
        return report_scene(m,result);
    }
    bool command(const Frame& m,bool relative=false) {
        if (relative && (m.kind!=Kind::move || !local.platform.game_channel || policy.current!=Scene::game))
            return false;
        if (m.kind==Kind::video) return scene_command(m,false);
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
            Event e{move,false,{unsigned(m[F::x]),unsigned(m[F::y])},0,relative};
            if (!e.valid()) return false;
            const bool applied=local.apply(o,unsigned(m[F::stream]),e);
            if (applied && !paused) {
                const auto ms=media_now();
                if (relative) {
                    if (rate.plan().capture<rate.plan().target) schedule={};
                    rate.wake(ms);
                } else if (office.drag(ms)) rate.wake(ms);
            }
            return applied || (!local.failed && local.suspended == m[F::stream]);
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
#ifdef ODESK_SCREEN_TEST
        // Hold media ACKs after first paint until ten captures have completed.
        // Stream 0 (including stop) remains live throughout the test.
        if (backlog && s.frames == 1 && !finished) return true;
#endif
        Message msg;
        const int n = io.read_screen(msg.data,sizeof(msg.data));
        if (n == 0) return true;
        if (n != int(header) || !msg.valid(s,n)) return false;
        Type type = Type(msg.data[4]);
#ifdef ODESK_WEB_RTC
        if (io.web_audio() && unsigned(type)==20) {
            Message expected;
            expected.set(heartbeat,s);
            expected.data[4]=20;
            expected.data[5]=msg.data[5];
            if (msg.data[5]>1 || memcmp(expected.data,msg.data,header)) return false;
            local.platform.sound.playing=msg.data[5] && s.shown && s.interactive;
            return true;
        }
#endif
        if (type==attention) {
            Message expected;
            const auto tier=Tier(msg.data[5]);
            const auto dpi=unsigned(msg.get(48,2));
            expected.view(s,tier,dpi);
            if (local.platform.game_channel && msg.data[50]>=10 && msg.data[50]<=120)
                expected.data[50]=msg.data[50];
            if (!receiving || !s.shown || tier>Tier::wall || dpi<72 || dpi>480 ||
                memcmp(msg.data,expected.data,header) ||
                (tier==Tier::wall)!=(view.tier==Tier::wall)) return false;
            if (!paused) {
                // The first monitor sample establishes the starting density.
                // It is not a zoom gesture and must not replay a still picture.
                if (initial_scale) view.dpi=view.scale=dpi;
                initial_scale=false;
                view.request(media_now(),tier,dpi);
                if (msg.data[50]) rate.receiver_hz(msg.data[50]);
            }
            return true;
        }
        if (type==format_accept) {
            Message expected;
            offer.write(expected,format_accept,s);
            if (!waiting_format || memcmp(msg.data,expected.data,header)) return false;
            waiting_format=false;
            accepted=true;
            last_peer=now();
            return true;
        }
        bool web = false;
#ifdef ODESK_WEB_RTC
        web = io.web();
#endif
        const bool skip = web && type == skipped && depth > 1 && flights.size() > 1 &&
                          !flights.front().barrier;
        if (type != ready && type != presented && type != heartbeat && type != hidden && type != resumed &&
            type != refresh && type != retry_picture && type != check_control && !skip)
            return false;
        // Reliable media can cross a request issued while the next picture
        // was being sent. Never discard half of a packet sequence.
        if (type == refresh && msg.get(52) < s.serial) return true;
        Message expected;
        expected.set(type,s);
        const bool enable_window = web && type == presented && !s.shown && msg.data[64] == 4;
        if (enable_window) expected.data[64] = 4;
        if (type == presented || type == retry_picture || skip) {
            if (!flights.size()) return false;
            const auto& f = flights.front();
            expected.put(48,f.epoch);
            expected.put(52,f.serial);
            expected.put(56,f.stamp,8);
        }
        FrameIntent intent{60,60,device};
        if (type == ready) {
            // The wall must be cheap from the very first capture. Lock the
            // subscription to view-only until the next authenticated join.
            if (!web && msg.data[59]==1) {
                if (broker.status(handle,now()).access!=Access::view) return false;
                expected.data[59]=1;
                view.wanted=view.tier=Tier::wall;
            }
            if (!web && msg.data[50]==1) {
                remote={msg.data[51],msg.data[52],msg.data[53],
                        {unsigned(msg.get(54,2)),unsigned(msg.get(56,2)),msg.data[58]}};
                if (!remote.valid()) return false;
                capabilities(expected,remote);
                negotiated=true;
            }
            // Default all-zero ready stays byte-compatible with existing
            // native pairs and browsers. Only desktop peers may lower caps.
            if (web) intent.receiver = 30;
            else if (msg.data[48] || msg.data[49]) {
                intent.requested = expected.data[48] = msg.data[48];
                intent.receiver = expected.data[49] = msg.data[49];
                if (!local.platform.game_channel && (intent.requested>60 || intent.receiver>60)) return false;
            }
        }
        const auto failure=negotiated && type==retry_picture ? msg.data[64] : 0;
        if (failure>2 || (failure && !active.format)) return false;
        if (failure) expected.data[64]=uint8_t(failure);
        if (memcmp(msg.data,expected.data,header)) return false;
        last_peer = now();
        if (type == refresh || type == retry_picture) {
            if (!receiving || paused || !local.publish(s.owner)) return false;
            if (type == refresh && (flights.size() || abandon)) return true;
            if (waiting_format) return type==refresh;
            if (failure && ++repair_attempts>4) return end(Notice::media_error);
            if (failure) remote.hardware &= ~video::bit(active.format);
            if (failure==2) failed_formats |= video::bit(active.format);
            // The built-in AVC receiver rejected an optional driver's bitstream.
            // Retry using the known interoperable encoder, even for a manual AVC pin.
            if (type==retry_picture && !after_resume && active.format==video::avc && active.encoder && !failure) {
                trace_codec("avc_interop",active.format,active.encoder);
                paths.backends[video::avc]=0;
                paths.caps.hardware &= ~video::bit(video::avc);
            }
            if (!failure && !after_resume && last_peer < next_reset) return type == refresh;
            after_resume=false;
            next_reset = last_peer+1000;
            ++s.requests;
            repairing = true;
            // A failed decode invalidates the remaining prediction chain.
            // The peer drains already published siblings through the next IDR.
            flights = {};
            if (s.unit.size && !s.offset) {
                // No envelope has left this endpoint. Reuse its serial.
                --s.serial;
                if (s.epoch != confirmed_epoch) { --s.epoch; --s.changes; }
                s.unit.size = 0;
            }
            if (s.unit.size) {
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
            if (paths.caps.required>video::avc || remote.required>video::avc)
                intent.device=lower(intent.device,lower(paths.caps.limit.fps,remote.limit.fps));
            if (receiving || !rate.begin(intent,io.relayed(),sustainable)) return false;
            if (!negotiated) {
                if (paths.caps.required>video::avc) return end(Notice::incompatible);
                if (web) paths={}; // preserve the validated single AVC RTP profile
                else {
                    // Native clients without the optional SDK can still use
                    // constrained AVC with VideoToolbox or the built-in decoder.
                    paths.caps.formats=1;
                    paths.caps.hardware&=1;
                }
            }
            depth = web ? 1 : 4;
            rate.budget(stable.apply(media_now(),io.video_limit()));
            receiving = true;
        } else if (type == hidden || type == resumed) {
            if (!receiving || paused == (type == hidden)) return false;
            paused = type == hidden;
            if (view.wanted!=Tier::wall)
                view.request(media_now(),paused ? Tier::background : Tier::active,view.scale);
            after_resume=!paused;
            interrupt();
            if (!paused) {
                until = last_peer+15000;
                flights.resume(until);
            }
        } else if (type == presented || skip) {
            after_resume=false;
            Flight f;
            if (!flights.retire(unsigned(msg.get(48)),unsigned(msg.get(52)),msg.get(56,8),f)) return false;
            if (skip) { ++superseded; return true; }
            if (enable_window) depth = 4;
            if (!s.shown && !broker.presented(handle,s.owner,now())) return false;
            auto state = broker.status(handle,now());
            if (state.access == Access::control && f.barrier && f.epoch == s.epoch &&
                !s.interactive && s.epoch != local.suspended) {
                if (!s.shown && !input_announced && !announce_input()) return false;
                if (broker.status(handle,now()).state != State::ready) return false;
                msg.set(interactive,s);
                if (io.write_screen(msg.data,header,true) != 1) return false;
                s.interactive = s.epoch;
            }
            confirmed_epoch = f.epoch;
            s.shown = true;
            const auto ms = media_now();
            if (f.sample && ms >= f.sent) {
                f.cost.return_ms = unsigned(ms-f.sent);
                rate.presented(ms,f.cost);
#ifdef ODESK_SCREEN_TEST
                if (s.frames%10==0 && getenv("ODESK_TEST_TRACE_COST"))
                    fprintf(stderr,"cost %u %u %u %u %u %u %u => %u %u %u\n",s.frames,
                        f.cost.work_ms,f.cost.blocked_ms,f.cost.return_ms,f.cost.bytes,
                        f.cost.paced_ms,f.cost.depth,rate.plan().target,rate.plan().bps,unsigned(rate.constraint()));
#endif
            }
            ++s.frames;
        }
        return true;
    }

    bool reset_capture(bool device_error=false) {
        auto& s=local.stream;
        if (!gpu.retries) next_beat=0;
        local.release_inputs(s.owner);
        s.worker.stop();
        s.texture.reset();
        s.codec.reset();
        first=true;
        skips=0;
        raw={};
        retry_after=now()+150;
        interrupt();
        return gpu.lost(device_error);
    }
    video::Limits bounds(unsigned width,unsigned height) const {
        const auto limits=rate.limits();
        video::Limits size{(width+1)&~1u,(height+1)&~1u,
            lower(io.relayed()?30u:120u,lower(limits.device,limits.negotiated()))};
        if (size.fps>60 && (!local.platform.game_channel || !negotiated ||
            !video::fast_pair(paths,remote,size,failed_formats,active.format))) size.fps=60;
        return size;
    }
    void disable_texture() {
        auto& s=local.stream;
        s.worker.stop();
        s.texture.reset();
        gpu.reject();
        ++fallbacks;
    }
    void idle() {
        ++stats.idle;
        const auto ms=media_now();
        if (!raw.stamp && !office.warm(ms)) rate.idle(ms);
    }
    bool acquire(bool retry_slot=false) {
        Stream& s = local.stream;
        Image src{};
        const auto began = media_now();
        const auto result = local.platform.acquire(src);
        if (result == Capture::finished) { finished = true; return true; }
        if (result == Capture::idle) {
            idle();
            if (retry_slot) refresh_retry.miss(began,rate.plan().capture>=60);
            return true;
        }
        if (result == Capture::rebuild) return reset_capture();
        if (result == Capture::device_lost) return reset_capture(true);
        if (result != Capture::image) return false;
        ++stats.acquired;
        refresh_retry.image(began);
        rate.source(src.refresh_fps);
        const bool moved=src.scroll;
        bool changed = first || raw.changed || src.width != s.width || src.height != s.height;
        if (changed) {
            office={};
            cursor={};
            rate.interrupt();
            local.release_inputs(s.owner);
            s.codec.reset();
            s.worker.stop();
            s.texture.reset();
            accepted=false;
        }
#ifdef ODESK_SCREEN_TEST
        if (burst && s.serial == 1) s.codec.reset(); // same layout, new IDR
#endif
        // A wake may poll in the same clock millisecond as a normal tick.
        // Keep the wire timestamp strictly increasing even on that boundary.
        bool copied=src.time_ms && src.time_ms>=last_source;
#ifdef _WIN32
        const auto choice=changed ? video::choose(paths,remote,bounds(src.width,src.height),
            io.relayed(),failed_formats,active.format) : active;
        if (copied && gpu.try_native(choice.encoder,src.width,src.height)) {
            bool staged=false;
            if (src.native) staged=s.texture.copy(src.native);
#ifdef ODESK_SCREEN_TEST
            else if (synthetic_gpu) {
                staged=s.texture.synthetic(src,timeout_gpu);
                if (!staged) disable_texture();
            }
#endif
            if (staged) ++copies;
            if ((src.native || staged) && (!staged || !s.texture.ref().supports(choice.encoder))) {
                trace_codec("texture_unavailable",choice.format,choice.encoder);
                disable_texture();
            }
        }
#endif
        if (copied && s.texture.empty()) {
            if (src.readback) {
                const auto read=src.readback(src.source,src);
                if (read!=Capture::image) {
                    local.platform.release();
                    if (read==Capture::device_lost) return reset_capture(true);
                    return read==Capture::rebuild && reset_capture();
                }
                ++readbacks;
            }
            copied=s.codec.convert(src,lower(60,rate.limits().negotiated()),negotiated);
            if (copied) ++conversions;
        }
        if (!local.platform.release()) return reset_capture();
        if (!copied || !local.attached(s.owner)) return false;
        last_source=src.time_ms;
        if (!changed && s.texture.empty() && s.codec.duplicate()) {
            ++duplicates;
            idle();
            return true;
        }
        rate.wake(began);
        office.image(began,moved);
        if (src.time_ms<=s.unit.stamp) src.time_ms=s.unit.stamp+1;
        if (raw.stamp || skips) ++dropped;
        if (skips) {
            skips = 0;
            if (changed) skip_since = 0;
        }
        raw = {src.width,src.height,src.time_ms,media_now(),changed};
        sample = {};
        sample.started = began;
        sample.valid = !changed;
        return true;
    }
    bool encode(bool changed,bool refine=false) {
        Stream& s = local.stream;
        const auto began = media_now();
        const auto saved=raw;
        const auto previous_stamp=s.unit.stamp;
        if (raw.stamp) {
            s.width = raw.width;
            s.height = raw.height;
            s.unit.stamp = raw.stamp;
            sample.started += began-raw.ready; // exclude time waiting for admission
            raw = {};
        }
        // A weak first lease must not overstate the codec's capacity when
        // bandwidth subsequently recovers. Size for the path's possible peak.
        const auto size=bounds(s.width,s.height);
        const auto ceiling=size.fps;
        rate.encoder(ceiling==120);
        const auto p = rate.plan();
        if (changed) {
            active=video::choose(paths,remote,size,io.relayed(),failed_formats,active.format);
            if (!active.format) {
                trace_codec("no_common_codec",paths.caps.required ? paths.caps.required : remote.required,0);
                return end(Notice::incompatible);
            }
            if (negotiated) trace_codec("encode",active.format,active.encoder);
        }
        if (active.encoder) {
            // A one-bit rounding change between leases must not reopen a GPU
            // worker. Round down, never outside the live transport ceiling.
            // Use the same grant snapshot as this frame. An expiry during
            // encoding is enforced by the pacer, not a zero-rate GPU job.
            const unsigned encoder_bps=encoder_rate.select(began,p.bps,changed);
            if (last_bps!=encoder_bps) s.worker.stop();
            last_bps=encoder_bps;
            video::Job job{active.format,active.encoder,1,size.width,size.height,ceiling,encoder_bps,
                           size.width*size.height*3/2,0};
            bool encoded=false;
            if (!s.texture.empty()) {
                job.texture=s.texture.ref();
                job.size=0;
#if defined(ODESK_SCREEN_TEST) && defined(_WIN32)
                if (fail_gpu) job.texture.low^=1; // force rejection in the child, never reset the user's GPU
#endif
                encoded=s.worker.process(job,nullptr,s.unit.bytes) && (!changed || job.key);
                if (encoded) ++native;
                else {
                    trace_codec("texture_failed",active.format,active.encoder);
                    s.worker.stop();
                    Image backup{};
                    const bool restored=s.texture.map(backup) && backup.width==s.width && backup.height==s.height &&
                        s.codec.convert(backup,lower(60,rate.limits().negotiated()),true);
                    disable_texture();
                    if (!restored) {
                        s.unit.stamp=previous_stamp;
                        s.unit.size=0;
                        local.platform.refresh();
                        return reset_capture();
                    }
                    ++readbacks;
                    ++conversions;
                    job.texture={};
                    job.size=job.raw();
                }
            }
            if (!encoded) {
                ++uploads;
                encoded=s.worker.process(job,s.codec.i420(),s.unit.bytes);
            }
            if (!encoded || (changed && !job.key)) {
                trace_codec("encoder_failed",active.format,active.encoder);
                paths.remove(active.format,active.encoder);
                s.worker.stop();
                local.release_inputs(s.owner);
                raw=saved;
                raw.changed=true;
                s.unit.stamp=previous_stamp;
                s.unit.size=0;
                accepted=false;
                return !local.failed;
            }
            s.unit.width=size.width; s.unit.height=size.height;
            s.unit.size=job.size; s.unit.key=job.key!=0;
        } else if (!s.codec.software_encoder() ||
                   !s.codec.encode(s.unit,began,p.bps,refine ? lower(5,p.capture) : p.capture) ||
                   (changed && !s.unit.key)) return false;
        sample.encoded_at = media_now();
        peak_encode = higher(peak_encode,unsigned(sample.encoded_at-began));
        if (!s.unit.size) {
            if (refine) { s.unit.stamp=previous_stamp; return true; }
            if (!skip_since) skip_since = sample.encoded_at;
            sample.valid = false;
            ++skips;
            return sample.encoded_at-skip_since < 3000;
        }
        ++stats.encoded;
        if (refine) { ++refinements; detail_bytes+=s.unit.size; }
        skip_since = 0;
        skips = 0;
        if (changed) { ++s.epoch; ++s.changes; }
        ++s.serial;
        if (changed && negotiated) offer={active.format,s.epoch,s.serial,size};
        s.keys += s.unit.key;
        first = false;
        gpu.published();
        until = now()+(s.shown ? 15000 : 20000);
        return true;
    }

    bool published(Stream& s) {
        const auto ms = media_now();
        Flight f{s.epoch,s.serial,s.unit.stamp,ms,until,s.unit.size};
        f.barrier = s.epoch != confirmed_epoch;
        f.sample = sample.valid && !f.barrier;
        f.cost = {unsigned(sample.encoded_at-sample.started),sample.blocked_ms,0,
                  s.unit.size,sample.paced_ms,window(),s.unit.key};
        if (!flights.push(f)) return false;
        peak = higher(peak,flights.size());
        peak_queue = higher(peak_queue,flights.bytes());
        peak_block = higher(peak_block,sample.blocked_ms);
        peak_pace = higher(peak_pace,sample.paced_ms);
        (repairing ? repair_bytes : video_bytes) += s.unit.size;
        repairing = false;
        s.offset = s.unit.size = 0;
        sample = {};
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
        if (late_control && flights.size() && !input_announced) {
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
        if (silent && t-last_peer < 5000 && !s.unit.size && !flights.size()) {
            silent = false;
            rebuild();
        }
        if (!receiving) return true;
        const auto ms = media_now();
        const auto old=view;
        view.tick(ms);
        if (!paused && old.dpi!=view.dpi && view.tier==Tier::active) {
            office.scaled(ms);
            rate.wake(ms);
        }
        const auto activity=office.motion(ms);
        if (rate.view(view.tier,view.dpi,activity!=Motion::steady) || old.tier!=view.tier) {
            invalidate_samples();
            schedule={};
        }
        // Migration::poll announces the owner on the tick following first paint.
        if (managed && painted && (reported_tier!=view.tier || reported_dpi!=view.dpi || activity!=reported)) {
            printf("@attention %u %u %u %u\n",unsigned(s.owner.generation),unsigned(view.tier),
                   view.dpi,unsigned(activity));
            fflush(stdout);
            reported=activity;
            reported_tier=view.tier;
            reported_dpi=view.dpi;
        }
        painted=s.shown;
        if (paused) return true;
        const auto video_bps = io.video_limit();
#ifdef ODESK_SCREEN_TEST
        if (io.probe.start && video_bps && s.interactive && local.attached(s.owner) &&
            !io.probe.audio_tick()) return false;
#endif
        if (rate.budget(stable.apply(ms,video_bps))) invalidate_samples();
        // Reserve room for transport headers as bitrate recovers. The
        // supervisor's actual lease remains the strict outer boundary.
        const auto path_bps=io.relayed() ? lower(video_bps,rate.plan().bps*11/10) : video_bps;
        io.shape_screen(path_bps);
        if (flights.size()) peak_age = higher(peak_age,unsigned(ms-flights.front().sent));
        if (raw.stamp) peak_age = higher(peak_age,unsigned(ms-raw.ready));
        if (s.unit.size && sample.encoded_at) peak_age = higher(peak_age,unsigned(ms-sample.encoded_at));
        if (managed && stats.next && ms >= stats.next) {
            printf("@queue %u %u %u %u %u %u %u %u %u %u %u %u\n",unsigned(s.owner.generation),
                   flights.size(),peak,peak_queue,peak_age,peak_block,peak_pace,peak_encode,
                   dropped,superseded,video_bytes,repair_bytes);
            fflush(stdout);
            peak = flights.size(); peak_queue = flights.bytes();
            peak_age = peak_block = peak_pace = peak_encode = 0;
            dropped = superseded = video_bytes = repair_bytes = 0;
        }
        stats.record(rate,managed,s,ms);
        if (local.platform.menu.supported && s.shown && !silent && s.epoch==confirmed_epoch &&
            view.tier!=Tier::wall && local.publish(s.owner)) {
            if (scene_epoch!=s.epoch) {
                Message m;
                m.set(heartbeat,s);
                m.data[4]=scene_ready;
                m.put(48,s.epoch);
                const int sent=io.write_screen(m.data,header,true);
                if (sent<0) return false;
                if (sent) scene_epoch=s.epoch;
            } else if (subscription[F::stream]==s.epoch && now()>=next_scene &&
                       io.control_buffered()<4096 && !report_scene(subscription,Feedback::sample)) return false;
        }
        bool due = t >= next_beat;
#ifdef ODESK_SCREEN_TEST
        // Resume heartbeats after the refresh request but withhold the picture.
        if (drop_pulses && s.frames && !s.requests) due = false;
#endif
        if (due) {
            Message msg;
            // A rebuilding capture or a skipped encode means an update is
            // expected. Ordinary idle acquisition never arms the stall timer.
            bool pending = video_bps && s.shown && (gpu.retries || skips);
#ifdef ODESK_WEB_RTC
            if (io.web()) pending = false;
#endif
            msg.set(pending ? pending_picture : pulse,s);
            const int written = io.write_screen(msg.data,header,true);
            if (written < 0) return false;
            if (written) next_beat = t+1000;
        }
        if ((s.unit.size && t >= until) || flights.expired(t)) return end(Notice::media_error);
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
        // On return finish an already started unit and drain feedback before
        // rebuilding. Never start another acquisition for a silent peer.
        if (!video_bps || (silent && (t-last_peer >= 5000 || !s.unit.size))) return true;
        if (local.platform.pointer_channel && s.shown && confirmed_epoch==s.epoch &&
            !first && !raw.changed && !silent && !abandon) {
            cursor.latest=local.platform.pointer;
            if (cursor.ready(ms)) {
                if (!cursor.latest.valid() || !local.publish(s.owner)) return false;
                Message m;
                m.cursor(s,cursor.latest);
                const int sent=io.write_screen(m.data,header);
                if (sent<0) return false;
                if (sent) { cursor.commit(ms,io.relayed()); ++pointers; }
            }
        }
        if (!s.unit.size) {
            if (finished && !raw.stamp && !flights.size()) return end(Notice::stopped);
            if (flights.size() && (flights.front().barrier || depth == 1)) return true;
            const bool room = flights.room(window(),path_bps);
            const unsigned needs[] = {rate.plan().capture};
            if (t < retry_after || (raw.changed && flights.size())) return true;
            const bool regular = !finished && schedule.poll(ms,needs,rate.source_limit());
            const bool realtime=!finished && !raw.stamp && !skips && room && needs[0]>=60 &&
                policy.current==Scene::game && !io.relayed();
            const bool retry=refresh_retry.take(ms,regular,realtime);
            const bool poll=regular || retry;
            if (!poll && !raw.stamp) return true;
            // Recheck the authenticated owner before acquisition and again AFTER
            // conversion/encode. A close can free s.unit while checking the gate.
            if (status.owner != s.owner || !local.publish(s.owner)) return false;
            // Rate control can skip the last change on a static desktop. In that
            // case retry the owned I420 copy without waiting for another DXGI event.
            const bool resampled = skips && poll && !finished && ms >= skip_since+100;
            if (resampled && !acquire()) return end(Notice::media_error);
            if (skips) {
                if (room) {
                    // A rate-control skip has no ACK. The retry does, and
                    // must not include the gap spent waiting for the codec.
                    sample={};
                    sample.started=media_now();
                    sample.valid=true;
                    if (!encode(false)) return end(Notice::media_error);
                }
                return true;
            }
            const unsigned fresh=policy.current==Scene::game && needs[0] ?
                (1000+needs[0]-1)/needs[0] : 100;
            if (!resampled && !finished && ((!raw.changed && poll) || (room && raw.stale(ms,fresh))) &&
                !acquire(regular && realtime))
                return end(Notice::media_error);
            if (room && raw.stamp && !(raw.changed && flights.size())) {
                if (!encode(raw.changed)) return end(Notice::media_error);
            } else if (poll && !finished && !first && !raw.stamp && s.shown &&
                       confirmed_epoch==s.epoch && !flights.size() && !repairing &&
                       policy.current!=Scene::game && view.tier==Tier::active &&
                       office.take(ms,rate.plan().bps,rate.limitation()!=Constraint::queue)) {
                // Reuse our retained I420 or GPU texture. No new capture, codec
                // reset, IDR request, layout change or congestion sample.
                sample={};
                sample.started=ms;
                raw={s.width,s.height,ms>s.unit.stamp ? ms : s.unit.stamp+1,ms,false};
                if (!encode(false,true)) return end(Notice::media_error);
            }
            return true; // service queued cancellation before sending anything
        }
        if (negotiated && !accepted) {
            if (waiting_format) return true;
            if (!broker.publish(handle,s.owner,now()) || !local.attached(s.owner)) return false;
            Message m;
            offer.write(m,format_offer,s);
            const int written=io.write_screen(m.data,header,true);
            waiting_format=written==1;
            return written>=0;
        }
        if (!s.offset && !flights.room(window(),path_bps,s.unit.size)) return true;
#ifdef ODESK_WEB_RTC
        if (io.web()) {
            // Stream 2 carries ownership and layout. The browser explicitly
            // enables pipelining after matching the first RTP timestamp.
            if (!broker.publish(handle,s.owner,now()) || !local.attached(s.owner)) return false;
            Message msg;
            msg.set(video,s);
            const int sent = sample.write(io,msg.data,header);
            if (sent <= 0) return sent == 0;
            if (!local.attached(s.owner) || !io.send_h264(s.unit.bytes,s.unit.size,s.unit.stamp))
                return end(Notice::media_error);
            ++s.packets;
            return published(s);
        }
#endif
        for (unsigned batch = 0; batch < 2; ++batch) {
#ifdef ODESK_SCREEN_TEST
            if (stall_packet && s.frames == 1 && !s.requests && s.offset) return true;
            // Hold the link between fragments to exercise release under backpressure.
            if (burst && s.serial == 2 && s.offset && !released_in_burst) return true;
#endif
            if (!broker.publish(handle,s.owner,now())) return false;
            Message msg;
            msg.set(video,s);
            unsigned chunk = s.unit.size-s.offset;
            chunk = lower(chunk,Dispatch::fragment(io.relayed(),path_bps));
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
            if (s.offset == s.unit.size) return published(s);
        }
        return true;
    }
};

struct ViewerState {
    SceneClient scene{};
    unsigned sent_view=0;
    uint64_t next_view=0;
    FormatMessage proposal{};
    unsigned format=video::avc, decoder=0, codec_retries=0;
    Wait wait{};
    Notice shown = Notice::approval, result = Notice::interrupted;
    Id pause_begin = 0;
    bool retrying = false, control_seen = false;
    Id motion = 0, sent = 0, acknowledged = 0, release_fence = 0;
#ifdef ODESK_SCREEN_TEST
    unsigned receipts = 0;
#endif
    unsigned outstanding[Dispatch::control_slots]{};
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
    video::Paths paths{};
    bool negotiated=false;
    DecodeQueue inbox;
    Presentation clock{};
    unsigned resumes=0;
    void sample() {
        if (!s.owner.session || !s.epoch || paused) return;
        const auto ms=media_now();
        if (clock.bind({s.owner.generation,s.owner.display,platform.monitor,s.epoch,
                        s.width,s.height,platform.refresh_hz},ms)) {
            platform.measured=false;
            platform.decoded_fps=platform.presented_fps=0;
        }
        if (inbox.size() || buffering || wait.picture_due) clock.expect(ms);
        if (!clock.tick(ms)) return;
        const auto& r=clock.last;
        platform.measured=true;
        platform.decoded_fps=r.decoded;
        platform.presented_fps=r.presented;
        fprintf(stderr,"09C epoch=%u size=%ux%u hz=%u decoded_fps=%u presented_fps=%u depth=%u queue_ms=%llu decode_ms=%llu render_ms=%llu freeze_ms=%llu\n",
            s.epoch,s.width,s.height,Presentation::rate(platform.refresh_hz),r.decoded,r.presented,r.depth,
            (unsigned long long)r.queue_ms,(unsigned long long)r.decode_ms,
            (unsigned long long)r.render_ms,(unsigned long long)r.freeze_ms);
    }
    bool end(Notice reason) { result = reason; return false; }
    bool announce(Notice n) {
        if (n!=Notice::live && n!=Notice::view_only) platform.pointer={};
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
        inbox.clear();
        clock.hide(media_now());
        s.clear();
        const auto q = sent, pointer = motion;
        static_cast<ViewerState&>(*this) = {};
        auto& menu=platform.menu;
        menu.selected=menu.confirmed.scene;
        menu.change=menu.retry=menu.clear=0;
        menu.confirmed={};
        menu.state=Pending::waiting;
        scene.select(menu.selected,false);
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
    Frame scene_frame() const {
        auto m=input(Kind::video,scene.q);
        m[F::d]=s.owner.display;
        m[F::stream]=m[F::layout]=scene.epoch;
        m[F::mode]=unsigned(scene.wanted);
        return m;
    }
    bool scene_tick() {
        auto& menu=platform.menu;
        if (!menu.supported || platform.wall) return true;
        if (menu.clear) {
            if (menu.persistent) { puts("@picture clear"); fflush(stdout); }
            menu.clear=menu.remember=scene.remember=false;
        }
        if (menu.change) {
            scene.select(menu.selected,menu.remember && menu.persistent);
            menu.change=0;
        }
        if (!s.shown || !scene.epoch || scene.epoch!=s.epoch || io.control_buffered()>4096) {
            if (scene.state==Pending::waiting || scene.epoch!=s.epoch) menu.state=Pending::waiting;
            return true;
        }
        const auto action=scene.poll(now(),menu.retry);
        menu.retry=false;
        menu.state=scene.state;
        if (action==SceneClient::none) return true;
        const auto m=scene_frame();
        if (action==SceneClient::send) return control(io,m);
        wire::Packet packet;
        if (wire::encode(m,packet)!=wire::Error::ok || packet.size+4>sizeof(packet.bytes)) return false;
        memmove(packet.bytes+4,packet.bytes,packet.size);
        memcpy(packet.bytes,"ODQ1",4);
        return io.send(packet.bytes,packet.size+4);
    }
    bool scene_reply(const Frame& m,const uint8_t* bytes) {
        if (!platform.menu.supported || platform.wall || m.kind!=Kind::receipt ||
            m[F::ref]!=unsigned(Kind::video) || bytes[4]>unsigned(Feedback::sample) ||
            bytes[9] || bytes[10] || bytes[11]) return false;
        const auto type=Feedback(bytes[4]);
        const bool denied=type==Feedback::refused;
        if (m[F::phase]!=unsigned(denied ? wire::Phase::rejected : wire::Phase::completed) ||
            m[F::reason]!=unsigned(denied ? wire::Reason::denied : wire::Reason::ok)) return false;
        if (!s.shown || s.epoch!=scene.epoch || platform.menu.change || !wire::matches(scene_frame(),m)) return true;
        Message h;
        memcpy(h.data,bytes,24);
        Effect effect{unsigned(h.get(12)),unsigned(h.get(16)),unsigned(h.get(20)),
                      bytes[7],bytes[8],Scene(bytes[5]),Limit(bytes[6])};
        if (scene.receive(now(),s.epoch,unsigned(m[F::q]),type,effect)) {
            auto& menu=platform.menu;
            menu.confirmed=scene.confirmed;
            menu.state=scene.state;
            if (scene.save && menu.persistent && !menu.change && !menu.clear && menu.remember) {
                printf("@picture %u\n",unsigned(effect.scene));
                fflush(stdout);
            }
            scene.save=false;
        }
        return true;
    }
    bool send(Event e) {
        if (!s.interactive || s.interactive != s.epoch || client.status().state != State::ready) return false;
        // Discard work queued by a native event pump that crossed expiry.
        if (e.key != release_all && !io.video_limit()) return true;
        if (release_fence > acknowledged) return true;
        const auto buffered = io.control_buffered();
        if (e.key == move) {
            if (buffered >= Dispatch::motion_high_water) return true;
            auto m = input(Kind::move,++motion);
            m[F::layout] = m[F::stream] = s.epoch;
            m[F::d] = s.owner.display; m[F::x] = e.point.x; m[F::y] = e.point.y;
            if (!e.relative) return control(io,m);
            wire::Packet packet;
            if (!platform.game_channel || wire::encode(m,packet)!=wire::Error::ok ||
                packet.size+4>sizeof(packet.bytes)) return false;
            memmove(packet.bytes+4,packet.bytes,packet.size);
            memcpy(packet.bytes,"ODR1",4);
            return io.send(packet.bytes,packet.size+4);
        }
        // ODI1 binds a 03B ordered key to the visible generation, click position
        // and optional scalar. It is private to this pair of screen probes.
        // On overload replace unsent work with an ordered release fence.
        // No Q holes, fabricated receipts or replay after the pressure ends.
        if (sent-acknowledged >= Dispatch::normal_slots || buffered >= Dispatch::control_high_water) {
            e = {release_all};
            release_fence = sent+1;
        }
        auto m = input(Kind::key,++sent);
        outstanding[sent%Dispatch::control_slots] = s.epoch;
        m[F::key] = e.key; m[F::down] = e.down;
        wire::Packet packet;
        Message msg;
        if (wire::encode(m,packet) != wire::Error::ok || packet.size+16 > sizeof(msg.data)) return false;
        memcpy(msg.data,e.relative ? "ODR2" : "ODI1",4);
        msg.put(4,s.epoch); msg.put(8,e.point.x,2); msg.put(10,e.point.y,2); msg.put(12,e.value);
        memcpy(msg.data+16,packet.bytes,packet.size);
        return io.send(msg.data,16+packet.size);
    }
    bool signal(Type type,unsigned failure=0) {
        Message msg;
        msg.set(type,s);
        if (type==presented || type==retry_picture) {
            if (!inbox.size()) return false;
            const auto& f=inbox.front();
            msg.put(48,f.epoch);
            msg.put(52,f.serial);
            msg.put(56,f.unit.stamp,8);
        }
        if (type==ready && negotiated) capabilities(msg,paths.caps);
        if (type==ready && platform.wall) msg.data[59]=1;
        if (type==retry_picture) msg.data[64]=uint8_t(failure);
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
                    if (outstanding[q%Dispatch::control_slots] == s.epoch) s.interactive = 0;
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
        if (platform.wall && (!platform.attention_channel || state.access!=Access::view)) return false;
        wait.admit(now());
        // Negotiate the receiver's capability. The current monitor is local
        // and may change mid-session. Pace presentation and its ACK dynamically.
        beat = now()+1000;
        if (state.owner.generation > 1) wait.notice = Notice::refreshing;
        return (state.access == Access::view || state.access == Access::control) &&
               s.create(state.owner) && announce(wait.notice) && signal(ready);
    }
    bool request_retry(bool resuming=false) {
        unsigned failure=0;
        if (!resuming && negotiated && decoder && codec_retries++<4) {
            trace_codec("decoder_failed",format,decoder);
            paths.remove(format,decoder);
            failure=(paths.caps.formats & video::bit(format)) ? 1 : 2;
        } else if (retrying || wait.asked) return end(Notice::media_error);
        retrying = wait.asked = true;
        wait.notice = Notice::refreshing;
        if (!freeze()) return false;
        ++s.requests;
        s.interactive = 0;
        s.codec.reset();
        s.worker.stop();
        const bool sent_retry=signal(retry_picture,failure);
        inbox.clear();
        return sent_retry;
    }
    bool select_format(const Message& m) {
        if (!negotiated || proposal.format || buffering || inbox.size() || !s.owner.session) return false;
        FormatMessage plan{m.data[56],s.epoch+1,s.serial+1,
            {unsigned(m.get(58,2)),unsigned(m.get(60,2)),m.data[57]}};
        Message expected;
        plan.write(expected,format_offer,s);
        if (memcmp(expected.data,m.data,header) || !plan.size.valid() ||
            !paths.caps.allows(plan.format,plan.size) ||
            (plan.size.fps>60 && (!platform.game_channel || io.relayed() ||
              intent.negotiated()<120 || paths.caps.limit.fps<120 ||
              !(paths.caps.hardware&video::bit(plan.format)) || !paths.caps.limit.covers(plan.size))) ||
            !wait.fragment(now())) return false;
        proposal=plan;
        s.interactive=0;
        platform.events.configure(false,0,0);
        plan.write(expected,format_accept,s);
        return io.write_screen(expected.data,header,true)==1;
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
                if (inbox.size()) return false;
                platform.pointer={};
                if (negotiated) {
                    if (!proposal.format || proposal.epoch!=epoch || proposal.serial!=serial ||
                        proposal.size.width!=width || proposal.size.height!=height) return false;
                    format=proposal.format;
                    decoder=paths.caps.limit.covers(proposal.size) ? paths.first(format) : 0;
                    if (!decoder && format!=video::avc) return false;
                    trace_codec("decode",format,decoder);
                    proposal={};
                    s.worker.stop();
                    s.codec.reset();
                }
                s.interactive = 0;
                platform.events.configure(false,0,0);
            } else if (proposal.format) return false;
            s.width = visible_w; s.height = visible_h;
            s.epoch = epoch; s.serial = serial;
            s.unit = {s.unit.bytes,size,width,height,key,stamp};
            buffering = true;
            sample();
        }
        Message expected;
        expected.set(video,s);
        if (memcmp(msg.data,expected.data,header)) return false;
        if (!wait.fragment(now())) return end(wait.notice);
        memcpy(s.unit.bytes+s.offset,msg.data+header,length);
        s.offset += length;
        ++s.packets;
        if (s.offset < size) return true;
        if (retrying && !restart) {
            // Ordered fragments already on the wire belong to the failed
            // chain. Validate framing but never decode or acknowledge them.
            s.offset = 0;
            buffering = false;
            return true;
        }
        s.unit.hevc=format==video::hevc;
        s.offset=0;
        buffering=false;
        if (!inbox.push({s.unit,s.epoch,s.serial,s.width,s.height,restart,false,media_now()})) return false;
        clock.queued(inbox.size());
        return true;
    }
    bool decode(Received& f) {
        const auto began=media_now();
        const auto& unit=f.unit;
#ifdef ODESK_SCREEN_TEST
        // Validate the native Mac parser against actual Annex B encoder output.
        if (format==video::avc || format==video::hevc) {
            Avcc packet;
            auto* data = static_cast<uint8_t*>(malloc(unit.size+4096));
            const bool parsed = packet.parse(unit,data,unit.size+4096);
            free(data);
            if (!parsed) return false;
        }
#endif
        auto& picture=f.picture;
        bool external=decoder!=0;
#ifdef ODESK_MAC_VIEW
        // Native VT returns an IOSurface consumed by Metal. The optional
        // worker remains the fallback for HEVC software or AV1 decoding.
        if (decoder==video::vt && (format==video::avc || format==video::hevc)) external=false;
#endif
        if (external) {
            const unsigned width=unit.width,height=unit.height;
            video::Job job{format,decoder,0,width,height,30,1800000,unit.size,unsigned(unit.key)};
#ifndef _WIN32
            if (!s.decoded) s.decoded=static_cast<uint8_t*>(malloc(video::max_raw));
            if (!s.decoded) return request_retry();
#endif
            if (!s.worker.process(job,unit.bytes,s.decoded)) return request_retry();
            const auto* pixels=s.decoded ? s.decoded : s.worker.borrowed();
            if (!pixels) return request_retry();
            picture={pixels,pixels+width*height,pixels+width*height*5/4,width,height,width,width/2};
        }
#ifdef ODESK_MAC_VIEW
        if (!platform.prepare_view(unit,f.restart,external ? &picture : nullptr)) return request_retry();
#else
        if (!decoder && !s.codec.decode(unit,f.restart,picture)) return request_retry();
#endif
        f.decoded=true;
        sample();
        clock.decoded(f.arrival,began,media_now());
        return true;
    }
    bool dispatch() {
        if (!inbox.size()) return true;
        auto& f=inbox.front();
        if (!f.decoded && !decode(f)) return false;
        if (!inbox.size()) return true; // decoder requested a new prediction chain
        const auto began=media_now();
        if (!clock.ready(began)) return true;
        platform.events.configure(io.video_limit() && !wait.blocked() && s.interactive &&
                                  client.status().state==State::ready,f.width,f.height);
#ifdef ODESK_MAC_VIEW
        if (!platform.present_view()) return request_retry();
#else
        if (!platform.display(f.picture)) return request_retry();
#endif
        sample();
        s.video_stamp=f.unit.stamp;
        s.displayed=media_now();
        clock.presented(began,s.displayed);
        if (!wait.show(now())) return end(wait.notice);
        if (!s.shown && !client.presented(s.owner)) return false;
        s.shown = true;
        retrying = false;
        if (!announce(wait.notice)) return false;
        ++s.frames;
        s.changes+=f.restart;
        s.keys+=f.unit.key;
        if (!signal(presented)) return false;
        inbox.pop();
        if ((buffering || inbox.size()) && !wait.fragment(now())) return end(wait.notice);
        return true;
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
        if (!budget) platform.pointer={};
        if (!budget && s.interactive && platform.events.allowed() && !freeze()) return false;
        platform.events.configure(budget && !wait.blocked() && s.interactive && state.state == State::ready,
                                  buffering && restart ? 0 : s.width,buffering && restart ? 0 : s.height);
        if (!platform.watching()) return end(Notice::cancelled);
        auto& ev=platform.events;
        if (ev.active() && platform.menu.change && platform.menu.confirmed.scene==Scene::game &&
            platform.menu.selected!=Scene::game) ev.capture(false,false);
        if (!ev.flush([this](Event e){ return send(e); },now(),io.relayed())) return false;
        if (s.owner.session && paused != platform.events.hidden) {
            paused = platform.events.hidden;
            sent_view=0;
            if (paused) {
                platform.pointer={};
                pause_begin = now();
                clock.hide(media_now());
                platform.measured=false;
            }
            else {
                const auto t = now();
                wait.resume(t,t-pause_begin);
                if (deferred_refresh) deferred_refresh = wait.asked = false;
            }
            if (!signal(paused ? hidden : resumed)) return false;
            if (!paused && s.shown && now()-pause_begin>=250 && !retrying && !wait.asked) {
                ++resumes;
                wait.notice=Notice::refreshing;
                if (!freeze() || !wait.fragment(now())) return false;
                if (inbox.size()) {
                    if (!request_retry(true)) return false;
                } else if (!buffering && !proposal.format) {
                    ++s.requests;
                    if (!signal(refresh)) return false;
                }
            }
        }
        if (s.owner.session && now() >= beat) {
            if (!signal(heartbeat)) return false;
            beat = now()+1000;
        }
        if (paused) return true;
        if (!scene_tick()) return false;
        sample();
        if (platform.attention_channel && s.shown && now()>=next_view) {
            const auto tier=platform.wall ? Tier::wall : platform.foreground ? Tier::active : Tier::background;
            const auto dpi=lower(480,higher(72,platform.dpi));
            const unsigned hz=platform.game_channel ?
                lower(platform.software_decode ? 60 : 120,Presentation::rate(platform.refresh_hz)) : 0;
            const unsigned key=(unsigned(tier)*1000+dpi)*128+hz;
            if (sent_view!=key) {
                Message m;
                m.view(s,tier,dpi);
                m.data[50]=uint8_t(hz);
                const auto sent=io.write_screen(m.data,header,true);
                if (sent<0) return false;
                if (sent) sent_view=key;
            }
            next_view=now()+100;
        }
        for (unsigned batch = 0; batch < 32 && !inbox.full(); ++batch) {
            Message msg;
            const int n = io.read_screen(msg.data,sizeof(msg.data));
            if (!n) break;
            if (!msg.valid(s,n)) return false;
            if (msg.data[4]==scene_ready) {
                Message expected;
                expected.set(heartbeat,s);
                expected.data[4]=scene_ready;
                expected.put(48,s.epoch);
                if (!platform.menu.supported || !s.shown || n!=int(header) ||
                    memcmp(expected.data,msg.data,header)) return false;
                scene.bind(s.epoch);
                continue;
            }
            if (msg.data[4]==pointer_update) {
                Pointer value{Pointer::Mode(msg.data[5]),unsigned(msg.get(52,2)),unsigned(msg.get(54,2))};
                Message expected;
                expected.cursor(s,value);
                if (!s.shown || n!=int(header) || !value.valid() ||
                    memcmp(expected.data,msg.data,header)) return false;
                if (budget && !wait.blocked() && !proposal.format && !retrying) platform.pointer=value;
            } else if (msg.data[4]==format_offer) {
                if (n!=int(header) || !select_format(msg)) return false;
            } else if (msg.data[4] == pulse || msg.data[4] == pending_picture) {
                const bool pending = msg.data[4] == pending_picture;
                Message expected;
                expected.set(pending ? pending_picture : pulse,s);
                if (n != int(header) || memcmp(expected.data,msg.data,header)) return false;
                if (!(pending ? wait.fragment(now()) : wait.progress(now()))) return end(wait.notice);
            } else if (msg.data[4] == abandon_picture) {
                Message expected;
                expected.set(abandon_picture,s);
                if (!buffering || !wait.asked || n != int(header) ||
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
        return dispatch();
    }
};
} // namespace

bool run(channel::Channel& io, Host& local, Broker& broker, Id handle, Client& client,
         const Frame& join, const wire::Link& link, bool host, const char* mode, Migration* migration) {
    auto& platform = local.platform;
    auto& stream = local.stream;
    FrameIntent intent;
    bool web_audio=false;
#ifdef ODESK_WEB_RTC
    web_audio=io.web_audio();
#endif
    platform.files=migration && migration->files;
    auto& sound=platform.sound;
    sound={};
    if (!strncmp(mode,"sound ",6)) {
        mode+=6;
        if (*mode<'1' || *mode>'7' || mode[1]!=' ') return false;
        sound.allow=unsigned(*mode-'0');
        if ((sound.allow&audio::quiet) && !(sound.allow&audio::send)) return false;
        mode+=2;
    }
    if (web_audio) { sound.allow=audio::send; sound.playing=false; }
    audio::Duplex duplex(io,sound,host,web_audio);
    if (!strncmp(mode,"picture ",8)) {
        mode+=8;
        if (mode[0]<'0' || mode[0]>'7' || mode[1]!=' ') return false;
        unsigned choice=unsigned(mode[0]-'0');
        mode+=2;
        if (host) {
            if (!(choice&1)) return false;
            platform.scene_mask=choice;
        } else {
            if (choice%4>2) return false;
            platform.menu.persistent=choice>=4;
            platform.menu.choose(Scene(choice%4));
        }
    }
    video::Paths paths{};
    const bool extended=!strncmp(mode,"codec ",6);
    if (extended) {
        mode+=6;
        auto number=[&](unsigned& v) {
            const auto n=strspn(mode,"0123456789");
            if (!n || n>4 || mode[n]!=' ') return false;
            v=0;
            for (unsigned i=0;i<n;++i) v=10*v+unsigned(*mode++-'0');
            ++mode;
            return true;
        };
        auto& cap=paths.caps;
        if (!number(cap.required) || !number(cap.limit.width) || !number(cap.limit.height) ||
            !number(cap.limit.fps)) return false;
        for (unsigned f=1;f<=3;++f) {
            auto& mask=paths.backends[f];
            if (!number(mask) || (mask&~510u)) return false;
            if (mask) cap.formats|=video::bit(f);
            if (mask&~(1u<<video::software)) cap.hardware|=video::bit(f);
        }
        if (!cap.valid()) return false;
    }
    if (!strncmp(mode,"rate ",5)) {
        mode += 5;
        auto field = [&](unsigned& fps) {
            const auto digits = strspn(mode,"0123456789");
            if (!digits || digits > 3 || mode[digits] != ' ') return false;
            fps = 0;
            for (unsigned i = 0; i < digits; ++i) fps = fps*10+unsigned(*mode++-'0');
            ++mode;
            return true;
        };
        if (!field(intent.requested) || !field(host ? intent.device : intent.receiver) ||
            !intent.valid() || (host && intent.requested != 60)) return false;
    }
#ifdef ODESK_SCREEN_TEST
    // Standalone single-session tests have no lease supervisor.
    const bool small_direct=!strcmp(mode,"weak-av1");
    if (small_direct) {
        if (migration || io.relayed() || (host && !io.set_share(2))) return false;
    } else if (!strncmp(mode,"weak",4) && (migration || !io.relayed() || !io.set_share(2200000))) return false;
    if (!strcmp(mode,"audio") && io.relayed() && !io.set_share(2200000)) return false;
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
    if (!platform.game_channel) {
        intent.requested=lower(intent.requested,60);
        intent.receiver=lower(intent.receiver,60);
        intent.device=lower(intent.device,60);
        paths.caps.limit.fps=lower(paths.caps.limit.fps,60);
    }
    if (!host && !strncmp(mode,"wall ",5)) {
        platform.wall=true;
        mode+=5;
    }
    if (platform.wall) sound.allow=0;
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
    sender.paths=paths;
#if defined(ODESK_SCREEN_TEST) && defined(_WIN32)
    sender.synthetic_gpu=host && (!strcmp(mode,"formats") || !strcmp(mode,"texture") || !strcmp(mode,"v3")) && getenv("ODESK_TEST_TEXTURE");
    sender.fail_gpu=sender.synthetic_gpu && !strcmp(getenv("ODESK_TEST_TEXTURE"),"reject");
    sender.timeout_gpu=sender.synthetic_gpu && !strcmp(getenv("ODESK_TEST_TEXTURE"),"timeout");
#endif
    sender.device = intent.device;
    sender.managed = migration != nullptr;
#ifdef ODESK_SCREEN_TEST
    sender.drop_pulses = !strcmp(mode,"silent");
    sender.burst = !strcmp(mode,"burst");
    sender.backlog = !strcmp(mode,"backlog");
    sender.stall_packet = !strcmp(mode,"stall-packet");
    sender.late_control = !strcmp(mode,"web-late");
#endif
    Viewer viewer{{},platform,stream,client,io,link};
    viewer.paths=paths;
    viewer.negotiated=extended;
    viewer.intent = intent;
#ifdef ODESK_SCREEN_TEST
    const bool test = io.probe.file >= 0;
    bool shared_once=false,audio_ready=false;
    const unsigned generations = !strcmp(mode,"migrate-twice") ? 3 :
        (!strcmp(mode,"migrate") || !strcmp(mode,"migrate-view")) ? 2 : 0;
    Id stop_after = 0, local_revision=0;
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
            const bool delta=host && n>4 && !memcmp(packet.bytes,"ODR1",4);
            const bool button=host && n>16 && !memcmp(packet.bytes,"ODR2",4);
            const bool edge=button || (host && n>16 && !memcmp(packet.bytes,"ODI1",4));
            if (host && io.leased_generation()) sender.check_input_budget();
            bool closing_frame = !host && n > 5 && !memcmp(packet.bytes,"ODE1",4);
            const bool query=host && n>4 && !memcmp(packet.bytes,"ODQ1",4);
            const bool effect=!host && n>24 && !memcmp(packet.bytes,"ODS1",4);
            unsigned skip = edge ? 16 : closing_frame ? 5 : (delta || query) ? 4 : effect ? 24 : 0;
            if (wire::decode(packet.bytes+skip,size_t(n)-skip,m) != wire::Error::ok ||
                wire::incoming(link,m) != wire::Error::ok) return false;
            if (delta) {
                if (!sender.command(m,true)) return false;
            } else if (effect) {
                if (!viewer.scene_reply(m,packet.bytes)) return false;
            } else if (query) {
                if (m.kind!=Kind::video || !sender.scene_command(m,true)) return false;
            } else if (closing_frame) {
                constexpr Notice reasons[] = {Notice::stopped, Notice::first_timeout, Notice::offline,
                                              Notice::media_error, Notice::expired, Notice::interrupted, Notice::incompatible};
                if (m.kind != Kind::closed || packet.bytes[4] >= sizeof(reasons)/sizeof(*reasons) ||
                    !client.receive(m)) return false;
                return viewer.end(reasons[packet.bytes[4]]);
            } else if (edge) {
                Message h;
                memcpy(h.data,packet.bytes,16);
                Event e{unsigned(m[F::key]),m[F::down] != 0,
                        {unsigned(h.get(8,2)),unsigned(h.get(10,2))},unsigned(h.get(12)),button};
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
#ifdef ODESK_SCREEN_TEST
        if (host && small_direct) {
            // Software AV1 is direct-only. Exercise the real local cap,
            // without pretending it passed a TURN hardware trial.
            const auto phase=1+(now()-began)/6000;
            if (phase!=local_revision) {
                local_revision=phase;
                if (!io.apply({1,phase,channel::VideoLease::max_safe,phase==2?300000u:1760000u})) return false;
            }
        }
#endif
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
            duplex.pause();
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
        if (sound.allow || platform.files) {
            const auto status=host ? broker.status(handle,now()) : client.status();
            const bool granted=status.state==State::ready && status.access==Access::control &&
                status.owner==stream.owner && !platform.wall && (!host || (local.publish(stream.owner) &&
                platform.decision()==Decision::allow_control && sender.view.wanted!=Tier::wall));
            const bool recovering=status.state==State::recovering ||
                (status.state==State::connecting && status.access==Access::control);
            const bool held=host ? sender.paused || sender.silent : viewer.paused || viewer.wait.blocked();
#ifdef ODESK_SCREEN_TEST
            if (granted && !host && !shared_once && stream.interactive && (sound.allow&audio::send))
                shared_once=sound.share=true;
#endif
            // A new layout temporarily gates pointer input. It does not
            // withdraw an existing audio grant for this same owner.
            const bool opening=!stream.interactive && !duplex.established(stream.owner);
            duplex.step(stream.owner,granted,recovering || (granted && (held || !stream.shown || opening)),
                        media_now(),stream.video_stamp,stream.displayed);
            if (platform.files)
                migration->transfer(granted && !held && stream.shown && stream.interactive,
                                    host && (sender.repairing || stream.unit.size));
#ifdef ODESK_SCREEN_TEST
            if (!host && !audio_ready && duplex.played>=5 && !strcmp(mode,"audio")) {
                audio_ready=true;
                puts("audio-ready");
                fflush(stdout);
            }
#endif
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
                    !io.probe.tick(link.local,link.remote,link.minor,o.session,o.generation,o.permission,
                                   host && stream.unit.size)) break;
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
    duplex.pause();
#ifdef ODESK_SCREEN_TEST
    if (sound.allow && !web_audio) printf("sound %u %u %u %u %u\n",duplex.sent,duplex.received,duplex.played,duplex.peak,duplex.last_played);
#endif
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
        viewer.inbox.clear();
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
    if (host && (!strcmp(mode,"office") || !strcmp(mode,"office-short")))
        printf("office %u %u %u %u %u %u %u %u\n",sender.duplicates,sender.refinements,sender.pointers,sender.wakes,
            sender.stats.idle,sender.detail_bytes,sender.active.format,sender.active.encoder);
    if (host && (!strcmp(mode,"cadence") || !strcmp(mode,"game") || !strcmp(mode,"v3") || !strncmp(mode,"weak",4))) {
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
    if (host && sender.stats.acquired)
        fprintf(stderr,"10A duplicates=%u detail_frames=%u detail_bytes=%u pointer_updates=%u wakes=%u idle=%u\n",
                sender.duplicates,sender.refinements,sender.detail_bytes,sender.pointers,sender.wakes,sender.stats.idle);
    if (!host) fprintf(stderr,"09C decoded=%u presented=%u depth=%u epochs=%u resumes=%u longest_freeze_ms=%llu\n",
        viewer.clock.total_decoded,viewer.clock.total_presented,viewer.clock.high_water,viewer.clock.resets,
        viewer.resumes,(unsigned long long)viewer.clock.longest);
    if (host && sender.stats.acquired)
        fprintf(stderr,"09B encoder=%s gpu_copies=%u texture_frames=%u readbacks=%u cpu_convert=%u raw_ipc=%u fallback=%u resets=%u device_losses=%u\n",
                video::backend(sender.active.encoder),sender.copies,sender.native,sender.readbacks,
                sender.conversions,sender.uploads,sender.fallbacks,sender.gpu.resets,sender.gpu.device_losses);
#ifdef ODESK_SCREEN_TEST
    if (host && sender.burst && !sender.released_in_burst) return false;
    if (!host && (!strcmp(mode,"office") || !strcmp(mode,"office-short") ||
                  !strcmp(mode,"restore") || !strcmp(mode,"recover") || !strcmp(mode,"stall-packet") ||
                  !strcmp(mode,"static") || !strcmp(mode,"hd") || !strcmp(mode,"bad-frame")))
        printf("presentation %u %u %u %u %u %llu\n",viewer.clock.total_decoded,viewer.clock.total_presented,
            viewer.clock.high_water,viewer.clock.resets,viewer.resumes,(unsigned long long)viewer.clock.longest);
    if (!strncmp(mode,"weak",4)) printf("path %u %u\n",host ? sender.active.format : viewer.format,host ? sender.active.encoder : viewer.decoder);
    if (!strcmp(mode,"formats") || !strcmp(mode,"codec-repair") || !strcmp(mode,"texture") || !strcmp(mode,"lost-release"))
        printf("formats %u %u %u %u %u %u %u %u %u\n",host ? sender.active.format : viewer.format,
               host ? sender.active.encoder : viewer.decoder,sender.copies,sender.native,
               sender.readbacks,sender.conversions,sender.uploads,sender.fallbacks,sender.gpu.resets);
#endif
    const bool clean = platform.clean() && !local.captured && !local.notice.session &&
                       !stream.unit.bytes && !stream.owner.session && stream.codec.empty() &&
                       stream.worker.idle() && stream.texture.empty() && !stream.decoded && !viewer.inbox.size() &&
                       !broker.active() && io.released() && !platform.events.allowed() &&
                       (host || client.status().state == State::ended);
    printf("screen %u %u %u %u %u %u %s %u %u %u\n",local.opens,stream.frames,stream.packets,
           stream.keys,stream.changes,unsigned(clean),label(reason),stream.requests,stream.freezes,
           unsigned(host ? sender.responded : confirmed));
    fflush(stdout);
    return clean;
}
} // namespace odesk::screen
