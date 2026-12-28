// Native 04C endpoint. Only the local harness owns stdin. No socket feeds these commands.
// All session traffic (including hello, Join, approvals and input) goes over SCTP.
#include "adapters/channel/channel.hpp"
#include "signaling/client.hpp"
#ifdef ODESK_SCREEN
#include "apps/screen.hpp"
#endif
#include <stdio.h>
#include <string.h>
#include <time.h>

namespace {
using namespace odesk;
using namespace odesk::signaling;
using wire::Kind;
using wire::F;
using wire::Phase;
using channel::now;
using devices::Origin;
using devices::Realm;
constexpr size_t max_line = 2 * channel::Channel::max_sdp + 32;
bool line(char* out, int capacity) {
    if (!fgets(out, capacity, stdin)) return false;
    size_t n = strcspn(out, "\r\n");
    if (!out[n]) return false;
    out[n] = 0;
    return true;
}
int digit(char c) {
    if (c >= '0' && c <= '9') return c-'0';
    if (c >= 'a' && c <= 'f') return c-'a'+10;
    return -1;
}
bool unhex(const char* src, uint8_t* dest, size_t length) {
    for (size_t i = 0; i < length; ++i) {
        int a = digit(src[i*2]), b = digit(src[i*2+1]);
        if (a < 0 || b < 0) return false;
        dest[i] = uint8_t(a*16+b);
    }
    return true;
}
void hex(const uint8_t* data, size_t length) {
    for (size_t i = 0; i < length; ++i) printf("%02x", unsigned(data[i]));
    puts("");
    fflush(stdout);
}
bool read_key(Fingerprint& key) {
    char text[68]{};
    return line(text, sizeof(text)) && devices::fingerprint(text, key);
}
Number number(const uint8_t* bytes) {
    Number n = 0;
    for (int i = 0; i < 8; ++i) n = (n << 8) | bytes[i];
    return n;
}
bool description(channel::Channel& rtc, bool offer, bool send) {
    char sdp[channel::Channel::max_sdp]{};
    if (send) {
        if (!rtc.local(offer, sdp)) return false;
        hex(reinterpret_cast<const uint8_t*>(sdp), strlen(sdp));
        return true;
    }
    char text[max_line]{};
    if (!line(text, sizeof(text))) return false;
    const auto n = strlen(text);
    return n && !(n % 2) && n/2 < sizeof(sdp) &&
        unhex(text, reinterpret_cast<uint8_t*>(sdp), n/2) && strlen(sdp) == n/2 &&
        rtc.remote(offer, sdp);
}
bool exchange(channel::Channel& rtc, bool host, const char* bind_address, const char* relay,
              unsigned first, unsigned last, unsigned wait) {
#ifdef ODESK_SCREEN_TEST
    const bool test = relay && !strncmp(relay,"probe ",6) && !strcmp(bind_address,"127.0.0.1");
    if (test) relay = relay[6] ? relay+6 : nullptr;
    bool web_test = false;
#endif
#ifdef ODESK_WEB_RTC
    const char* browser = host && relay && !strncmp(relay,"web ",4) ? relay+4 : nullptr;
    const bool with_sound=host && relay && !strncmp(relay,"web-sound ",10);
    if (with_sound) browser=relay+10;
    if (browser) relay = nullptr;
#ifdef ODESK_SCREEN_TEST
    if (test && host && relay && !strncmp(relay,"browser:",8)) {
        web_test = true;
        browser = bind_address;
        relay = relay[8] ? relay+8 : nullptr;
    }
#endif
#endif
    if (!rtc.create(bind_address,relay,uint16_t(first),uint16_t(last))) return false;
#ifdef ODESK_SCREEN
    if (!rtc.add_screen()) return false;
#endif
    bool offer = !host;
#ifdef ODESK_WEB_RTC
    if (browser) {
        if (!rtc.add_web(browser,with_sound)) return false;
        offer = true;
    }
#endif
#ifdef ODESK_SCREEN_TEST
    if (test && !rtc.add_probe(host,web_test)) return false;
#endif
    if (!description(rtc, true, offer) ||
        !description(rtc, false, !offer)) return false;
    const auto end = now()+wait;
    while (now() < end) {
        if (rtc.selected()) return true;
        channel::pause();
    }
    fprintf(stderr, "04C timeout during %s\n", rtc.progress());
    return false;
}

bool parse_proofs(const char* encoded, Proofs& proofs) {
    if (strlen(encoded) != 774) return false;
    Signature* fields[] = {&proofs.service, &proofs.host, &proofs.client};
    for (unsigned i = 0; i < 3; ++i) {
        const char* pos = encoded + i*258;
        if (!unhex(pos, fields[i]->key, 65) || !unhex(pos+130, fields[i]->signature, 64)) return false;
    }
    return true;
}

bool ice_options(const char*& ice, unsigned& first, unsigned& last, unsigned& wait) {
    unsigned* fields[] = {&first,&last,&wait};
    for (auto* value : fields) {
        const auto n = strspn(ice,"0123456789");
        if (!n || n > 5 || ice[n] != ' ') return false;
        *value = 0;
        for (size_t i = 0; i < n; ++i) *value = *value*10+unsigned(ice[i]-'0');
        ice += n+1;
    }
    if (first > last || last > 65535 || wait < 300 || wait > 10000) return false;
#ifdef ODESK_SCREEN_TEST
    // The managed mixed probe is restricted to its loopback TURN fixture.
    // exchange() separately requires a loopback bind for the probe prefix.
    if (!strncmp(ice,"probe turn:",11)) {
        const char* at = strchr(ice,'@');
        return at && !strncmp(at,"@127.0.0.1:",11) && !strchr(at+1,'@');
    }
#endif
    return !*ice || !strncmp(ice,"stun:",5) || !strncmp(ice,"turn:",5);
}
#ifdef ODESK_SCREEN
bool read_share(char*& args, unsigned& share) {
    const size_t digits = strspn(args,"0123456789");
    if (!digits || digits > 7 || args[digits] != ' ') return false;
    share = 0;
    for (size_t i = 0; i < digits; ++i) share = share*10+unsigned(args[i]-'0');
    args += digits+1;
    return share <= 2200000;
}
using Effects = screen::Host;
// A single owner on the screen thread. The supervisor can negotiate a standby
// transport, never accept a card, create a second session or choose a display.
struct HandoffDriver final : screen::Migration {
    using Result = screen::Handoff;
    enum class Stage { empty, offer, gathering, answer, checking, hello, paired, proof, verified };
    Stage stage{};
    channel::Channel& live;
    channel::Channel spare;
    Broker& broker;
    Client& client;
    const Number handle;
    const bool host;
    Claim claim;
    Login login;
    Frame own{};
    Owner previous{};
    Number until = 0, gather_end = 0, next_check = 0;
    unsigned tag = 0, wait = 0;
    bool frozen = false, switching = false, silent = false;
    char buffer[max_line+128]{};
    size_t used = 0;
    char sdp[channel::Channel::max_sdp]{};

    HandoffDriver(channel::Channel& io, Broker& b, Client& c, Number h, bool sender, Claim initial)
        : live(io), broker(b), client(c), handle(h), host(sender), claim(initial) {}

    Status status() { return host ? broker.status(handle,now()) : client.status(); }
    void request_lease() {
        if (const auto g = live.leased_generation()) {
            printf("@need-lease %u\n",unsigned(g));
            fflush(stdout);
        }
    }
    void reply(const char* value) {
        printf("@%u %s\n",tag,value);
        fflush(stdout);
        tag = 0;
    }
    void binary(const uint8_t* bytes, size_t size) {
        printf("@%u ",tag);
        hex(bytes,size);
        tag = 0;
    }
    void discard() {
        spare.close();
        stage = Stage::empty;
        tag = 0;
    }
    bool freeze() {
        if (frozen) return true;
        auto s = status();
        if (!previous.session || s.owner != previous) return false;
        const auto t = now();
        const auto first = silent_since ? silent_since : UINT64_MAX;
        if (host ? !broker.disconnected(handle,s.owner,false,t,first) : !client.lost(s.owner,t,first)) return false;
        if (status().state != State::recovering) return false;
        frozen = true;
        return true;
    }
    bool begin(char* args) {
        unsigned share;
        if (!read_share(args,share)) return false;
        char* split = strchr(args,' ');
        if (!split || split == args || split-args > 64 || strncmp(split," ice ",5)) return false;
        *split = 0;
        const char* ice = split+5;
        unsigned first, last;
        if (!ice_options(ice,first,last,wait)) return false;
        gather_end = now()+(!strncmp(ice,"stun:",5) ? 1250 : 3500);
        if (!spare.create(args,*ice ? ice : nullptr,uint16_t(first),uint16_t(last)) ||
            previous.generation >= UINT32_MAX || !spare.set_share(share,uint32_t(previous.generation)+1) ||
            !spare.add_screen() || (!host && !spare.start_local(true))) return false;
        stage = host ? Stage::offer : Stage::gathering;
        if (host) reply("ok");
        return true;
    }
    bool remote(const char* data) {
        const auto n = strlen(data);
        if (!n || n%2 || n/2 >= sizeof(sdp)) return false;
        sdp[n/2] = 0;
        if (!unhex(data,reinterpret_cast<uint8_t*>(sdp),n/2) || strlen(sdp) != n/2 ||
            !spare.remote(host,sdp)) return false;
        if (host) {
            if (!spare.start_local(false)) return false;
            stage = Stage::gathering;
        } else {
            stage = Stage::checking;
            reply("ok");
        }
        return true;
    }
    bool progress() {
        const auto t = now();
        if (!tag || t < next_check) return true;
        next_check = t+5;
        if (stage == Stage::gathering) {
            const auto ready = spare.gather(sdp,t >= gather_end);
            if (ready < 0) return false;
            if (ready) {
                stage = host ? Stage::checking : Stage::answer;
                binary(reinterpret_cast<const uint8_t*>(sdp),strlen(sdp));
            }
        } else if (stage == Stage::checking || stage == Stage::hello) {
            if (t >= until) return false;
            if (stage == Stage::checking) {
                if (!spare.screen_open() || !spare.selected()) return true;
                const auto hi = claim.host_instance, ci = claim.visitor.instance;
                own = wire::hello(host ? wire::Role::host : wire::Role::desktop,host ? hi:ci,host ? ci:hi);
                wire::Packet p;
                if (wire::encode(own,p) != wire::Error::ok || !spare.send(p.bytes,p.size)) return false;
                stage = Stage::hello;
            }
            wire::Packet p;
            const int n = spare.read(p.bytes,sizeof(p.bytes));
            if (!n) return true;
            Frame peer{};
            wire::Link next{};
            if (n < 0 || wire::decode(p.bytes,size_t(n),peer) != wire::Error::ok ||
                wire::negotiate(own,peer,host ? wire::Role::desktop:wire::Role::host,next) != wire::Error::ok)
                return false;
            remote_hello = peer;
            stage = Stage::paired;
            printf("@%u selected %s %s\n",tag,spare.local_type(),spare.remote_type());
            fflush(stdout);
            tag = 0;
        }
        return true;
    }
    Frame remote_hello{};
    bool prove(const char* key) {
        if (!devices::fingerprint(key,claim.channel)) return false;
        const bool upgrade = !frozen && host;
        if (!upgrade && !freeze()) return false;
        auto s = status();
        const auto t = now();
        if (upgrade && !broker.migrate(handle,previous,t)) return false;
        frozen = true;
        if ((!upgrade && s.state != State::recovering) || s.owner != previous ||
            (host && broker.poll(handle,t,true) != signaling::Action::reconnect)) return false;
        claim.session = previous.session;
        claim.generation = uint32_t(previous.generation);
        claim.permission = uint32_t(previous.permission);
        claim.access = s.access;
        Challenge challenge{};
        if (!login.begin(claim,host ? own:remote_hello,host ? remote_hello:own,t,challenge)) return false;
        stage = Stage::proof;
        binary(challenge.bytes,challenge.length);
        return true;
    }
    // One pending packet and one unconsumed delivery. The parent handles
    // local file descriptors. This thread never performs disk I/O.
    uint8_t packet[channel::Channel::file_packet]{};
    unsigned pending=0, file_generation=0;
    bool delivered=false, idle=false;
    void transfer(bool permitted,bool busy) override {
        if (!permitted || frozen || !previous.session || status().owner!=previous) return;
        if (file_generation!=previous.generation) {
            pending=0;
            delivered=idle=false;
            file_generation=unsigned(previous.generation);
            printf("@bulk-up %u\n",file_generation);
            fflush(stdout);
        }
        live.file_budget(!idle);
        if (idle) return;
        if (!delivered) {
            uint8_t data[channel::Channel::file_packet];
            const auto size=live.read_file(data);
            if (size>0) {
                printf("@bulk-data %u ",file_generation);
                hex(data,unsigned(size));
                delivered=true;
            }
        }
        if (pending && !busy && live.write_file(packet,pending)) {
            pending=0;
            printf("@bulk-sent %u\n",file_generation);
            fflush(stdout);
        }
    }
    bool command(char* line) {
        if (files && !strncmp(line,"bulk ",5)) {
            char* args=line+5;
            unsigned g;
            if (!read_share(args,g) || frozen || !g || g!=file_generation || previous.generation!=g)
                return true;
            if (!strcmp(args,"read")) delivered=false;
            else if (!strcmp(args,"idle")) idle=true;
            else {
                const size_t n=strlen(args);
                if (!pending && n && !(n%2) && n/2<=sizeof(packet) && unhex(args,packet,n/2))
                    pending=unsigned(n/2);
            }
            return true;
        }
        if (!strcmp(line,"stop")) return false;
        if (!strcmp(line,"revoke")) {
            if (host) broker.revoke(claim.visitor.device);
            return false;
        }
        if (!strcmp(line,"pause")) return freeze();
#ifdef ODESK_SCREEN_TEST
        if (!strncmp(line,"payload ",8))
            return !frozen && live.video_limit() && live.probe.permit(line+8);
#endif
        if (!strncmp(line,"lease ",6)) {
            // Accept updates before first paint and while a spare is probing.
            // The spare can receive no credit until the authenticated switch.
            channel::VideoLease lease;
            if (!lease.parse(line+6)) return false;
            if (live.apply(lease)) {
                printf("@lease %u %llu\n",unsigned(lease.generation),(unsigned long long)lease.version);
                fflush(stdout);
            }
            return true;
        }
        if (!strcmp(line,"discard") && stage != Stage::proof && stage != Stage::verified) {
            discard();
            return true;
        }
        const size_t digits = strspn(line,"0123456789");
        if (!digits || digits > 8 || line[digits] != ' ' || tag || !previous.session) return false;
        for (size_t i = 0; i < digits; ++i) tag = tag*10+unsigned(line[i]-'0');
        if (!tag) return false;
        char* cmd = line+digits+1;
        if (!strncmp(cmd,"begin ",6) && stage == Stage::empty) {
            if (!begin(cmd+6)) { reply("down"); discard(); }
        } else if (!strncmp(cmd,"remote ",7) && stage == (host ? Stage::offer:Stage::answer)) {
            if (!remote(cmd+7)) return false;
        } else if (!strcmp(cmd,"pair") && stage == Stage::checking) {
            until = now()+wait;
        } else if (!strncmp(cmd,"prove ",6) && stage == Stage::paired) {
            if (!prove(cmd+6)) return false;
        } else if (!strncmp(cmd,"verify ",7) && stage == Stage::proof) {
            Proofs proofs{};
            if (!parse_proofs(cmd+7,proofs) || !login.finish(proofs,now())) return false;
            stage = Stage::verified;
            reply("ok");
        } else if (!strcmp(cmd,"switch") && stage == Stage::verified) {
            if (!frozen || !spare.screen_open() || status().owner != previous ||
                (host ? !broker.resume(handle,login,now()) : !client.resume(login,now())) ||
                !live.replace(spare)) return false;
            frozen = false;
            switching = true;
            stage = Stage::empty;
            reply("ok");
            request_lease();
        } else return false;
        return true;
    }
    Result poll(bool down) override {
        auto s = status();
        if ((s.state == State::ready || s.state == State::viewing) && s.owner != previous) {
            previous = s.owner;
            printf("@ready %llu %u %u %llu %u\n",(unsigned long long)previous.session,
                   unsigned(previous.generation),unsigned(previous.permission),
                   (unsigned long long)previous.display,unsigned(s.access));
            fflush(stdout);
        }
        if (!frozen && previous.session && silent != bool(silent_since)) {
            silent = bool(silent_since);
            puts(silent ? "@silent" : "@alive");
            fflush(stdout);
        }
        if (down && !frozen) {
            if (!freeze()) return Result::stop;
            puts("@down");
            fflush(stdout);
        }
        const int n = channel::parent_input(buffer+used,int(sizeof(buffer)-used-1));
        if (n < 0) return Result::stop;
        used += size_t(n);
        buffer[used] = 0;
        while (char* end = strchr(buffer,'\n')) {
            *end = 0;
            if (!command(buffer)) return Result::stop;
            const size_t offset = size_t(end-buffer)+1;
            used -= offset;
            memmove(buffer,buffer+offset,used+1);
        }
        if (!progress()) { reply("down"); discard(); }
        if (switching) { switching = false; return Result::replaced; }
        if (frozen && status().state == State::ended) return Result::stop;
        return frozen ? Result::freeze : Result::keep;
    }
};
#else
constexpr Access request = Access::control;
struct Effects final : Local, Transport {
    unsigned cards = 0, notices = 0, streams = 0, frames = 0, keys = 0;
    bool prompt(const Card&) override { ++cards; return true; }
    void dismiss(Number) override { --cards; }
    Surface surface() const override { return {1, 1, true, false, true, true, true, true}; }
    bool attach(Owner, Access) override { ++notices; return true; }
    bool attached(Owner) const override { return notices == 1; }
    void detach(Owner) override { --notices; }
    bool open(Owner) override { ++streams; return notices == 1; }
    void close(Owner) override { --streams; }
    void release_inputs(Owner) override {}
    void record_success(Owner) override {}
    bool publish(Owner) override { ++frames; return true; }
    bool key(Owner, uint16_t, bool) override { ++keys; return true; }
    bool clean() const { return !cards && !streams && !notices; }
};
#endif

// The local broker knows admission before capture opens. A presentation is
// stronger evidence than a candidate, a completed login or an input grant.
struct MeterEvents final : Observer {
    channel::Channel& channel;
    bool managed = false;
    explicit MeterEvents(channel::Channel& io) : channel(io) {}
    void observe(Step step, Owner owner, Cause, Id) override {
        bool browser = false;
#ifdef ODESK_WEB_RTC
        browser = channel.web();
#endif
        if (!(managed || browser)) return;
        if (step == Step::admitted) puts("@admit");
        else if (step != Step::presented) return;
        else if (browser) printf("@web-paint %s %s\n",channel.local_type(),channel.remote_type());
        else printf("@paint %u\n",unsigned(owner.generation));
        fflush(stdout);
    }
};

struct Endpoint {
    channel::Channel& rtc;
    const bool host;
    Claim claim{};
    devices::Directory directory;
    Effects effects;
    MeterEvents events;
    Broker broker;
    Client client;
    Number handle = 0, sent_q = 0, ack_q = 0;
    Frame join{}, sample{}, cancellation{};
    wire::Packet packet{};
    wire::Link link{};
    bool stamped = false;

    static constexpr devices::Origin local_platform() {
#if defined(_WIN32)
        return devices::Origin::windows;
#elif defined(__APPLE__)
        return devices::Origin::mac;
#else
        return devices::Origin::linux;
#endif
    }
    Endpoint(channel::Channel& rtc, bool is_host, Claim c)
        : rtc(rtc), host(is_host), claim(c),
          directory({1, is_host ? local_platform() : c.visitor.device.actor,
                     is_host ? c.host : c.visitor.device.peer}, c.attempt),
          events(rtc), broker(directory, c.host_instance, effects, effects, is_host ? &events : nullptr),
          client(directory) {}

    bool send(const Frame& m, bool presented = false) {
        wire::Packet p;
        if (wire::encode(m, p) != wire::Error::ok) return false;
        if (presented) {
            // Local test extension. Preserve the complete versioned wire packet.
            if (p.size == sizeof(p.bytes)) return false;
            memmove(p.bytes+1, p.bytes, p.size);
            p.bytes[0] = 'P';
            ++p.size;
        }
        return rtc.send(p.bytes, p.size);
    }
    bool receive(Frame& m, bool& echo) {
        const auto deadline = now()+6000;
        while (now() < deadline) {
            int n = rtc.read(packet.bytes, sizeof(packet.bytes));
            if (n < 0) return false;
            if (!n) { channel::pause(); continue; }
            echo = packet.bytes[0] == 'P';
            if (echo) {
                wire::Packet pending;
                return host && stamped && wire::encode(sample, pending) == wire::Error::ok &&
                    size_t(n) == pending.size+1 && !memcmp(packet.bytes+1, pending.bytes, pending.size);
            }
            return wire::decode(packet.bytes, size_t(n), m) == wire::Error::ok;
        }
        return false;
    }
    bool authenticate(const devices::Target& target, Number join_until) {
        const auto& who = claim.visitor;
        auto role = host ? wire::Role::host : wire::Role::desktop;
        auto expected = host ? wire::Role::desktop : wire::Role::host;
        if (host && who.device.actor == devices::Origin::web) expected = wire::Role::web;
        Frame own = wire::hello(role, host ? claim.host_instance : who.instance,
                               host ? who.instance : claim.host_instance);
#ifdef ODESK_SCREEN
        if (!host) own[F::optional] |= screen::pointer_hint;
        else own[F::optional] |= screen::attention_hint;
        own[F::optional] |= screen::scene_hint | screen::game_hint;
#endif
        Frame peer{};
        bool echo = false;
        if (!send(own) || !receive(peer, echo) || echo ||
            wire::negotiate(own, peer, expected, link) != wire::Error::ok) return false;
#ifdef ODESK_SCREEN
        effects.platform.pointer_channel = host && (peer[F::optional] & screen::pointer_hint);
        effects.platform.attention_channel = !host && (peer[F::optional] & screen::attention_hint);
        effects.platform.menu.supported = (peer[F::optional] & screen::scene_hint) &&
            (link.caps & unsigned(wire::Cap::video));
        effects.platform.game_channel=effects.platform.menu.supported && (peer[F::optional]&screen::game_hint);
#endif
        if (host) {
            Number id = broker.issue({who.device, claim.visit, claim.access, join_until ? join_until : now()+90000,
                                      now()+180000, 1, false}, now());
            if (id != claim.credential) return false;
        }
        Login login;
        Challenge challenge{};
        if (!login.begin(claim, host ? own : peer, host ? peer : own, now(), challenge)) return false;
        hex(challenge.bytes, challenge.length);
        Proofs proofs{};
        char encoded[780]{};
        if (!line(encoded,sizeof(encoded)) || !parse_proofs(encoded,proofs)) return false;
        if (!login.finish(proofs, now())) return false;
        if (host) return (handle = broker.login(login, now())) != 0;
        const auto policy = target.service.realm == Realm::lan ? devices::Network::ip_only : devices::Network::id_only;
        join = client.begin(login, target, policy, devices::Review::confirmed, now(), Number(time(nullptr)));
        return join.kind == Kind::join;
    }
#ifdef ODESK_SCREEN
    bool pump() {
        puts("authenticated");
        fflush(stdout);
        char start[160]{};
        if (!line(start, sizeof(start))) return false;
        if (!strncmp(start,"managed ",8)) {
            if (claim.visit != Visit::ordinary || claim.visitor.device.service.realm != Realm::hosted ||
                claim.visitor.device.actor == Origin::web) return false;
            HandoffDriver driver(rtc,broker,client,handle,host,claim);
            unsigned share;
            char* args = start+8;
            if (!read_share(args,share) || !rtc.set_share(share)) return false;
            if (!strncmp(args,"files ",6)) { driver.files=true; args+=6; }
            events.managed = true;
            driver.request_lease();
            return screen::run(rtc,effects,broker,handle,client,join,link,host,args,&driver);
        }
        return screen::run(rtc, effects, broker, handle, client, join, link, host, start);
    }
#else
    Status status() { return host ? broker.status(handle, now()) : client.status(); }
    Frame command(Kind kind, Number q) {
        Frame m{kind, link.minor};
        const auto o = status().owner;
        m[F::source] = link.local; m[F::target] = link.remote;
        m[F::s] = o.session; m[F::g] = o.generation; m[F::p] = o.permission; m[F::q] = q;
        if (kind == Kind::display || kind == Kind::move) {
            m[F::d] = o.display; m[F::layout] = m[F::stream] = 1;
        }
        if (kind == Kind::key) { m[F::key] = 45; m[F::down] = q % 2; }
        return m;
    }
    bool host_read(const Frame& m, bool echo) {
        if (echo) {
            stamped = false;
            return broker.presented(handle, status().owner, now());
        }
        if (wire::incoming(link, m) != wire::Error::ok) return false;
        if (m.kind == Kind::receipt) {
            broker.receive(handle, m, now());
            return !broker.termination(handle)[F::source];
        }
        if (m.kind == Kind::move) {
            const auto s = status();
            return s.state == State::ready && m[F::s] == s.owner.session &&
                m[F::g] == s.owner.generation && m[F::p] == s.owner.permission &&
                m[F::d] == s.owner.display && m[F::layout] == 1 && m[F::stream] == 1;
        }
        if (m.kind == Kind::display || m.kind == Kind::fileList || m.kind == Kind::clipWrite)
            return send(wire::receipt(m, Phase::rejected, wire::Reason::denied));
        auto reply = broker.receive(handle, m, now());
        return reply.kind == Kind::receipt && send(reply);
    }
    bool client_read(const Frame& m) {
        if (wire::incoming(link, m) != wire::Error::ok) return false;
        const auto o = status().owner;
        // Approval, input or frame may have crossed the cancellation in flight.
        if (status().state == State::ended && m[F::a] == claim.attempt &&
            (m.kind == Kind::admit || m.kind == Kind::inputReady || m.kind == Kind::firstFrame))
            return true;
        if (m.kind == Kind::firstFrame) {
            if (m[F::a] != o.attempt || m[F::s] != o.session || m[F::g] != o.generation ||
                m[F::p] != o.permission || m[F::d] != o.display || m[F::stream] != 1 ||
                m[F::layout] != 1 || stamped || status().state != State::connecting) return false;
            sample = m;
            stamped = true;
            return true;
        }
        if (m.kind == Kind::revoke) return send(client.revoke(m, claim.attempt));
        if (m.kind == Kind::receipt) {
            auto kind = Kind(m[F::ref]);
            if (kind == Kind::cancel) return wire::matches(cancellation, m) && m[F::phase] == unsigned(Phase::completed);
            if (kind == Kind::key) {
                if (ack_q && wire::matches(command(kind, ack_q), m) && m[F::phase] == unsigned(Phase::completed))
                    return true;
                const auto q = ack_q+1;
                if (q > sent_q || !wire::matches(command(kind, q), m) || m[F::phase] != unsigned(Phase::completed))
                    return false;
                ack_q = q;
                return true;
            }
            if (kind == Kind::display || kind == Kind::fileList || kind == Kind::clipWrite)
                return m[F::s] == o.session && m[F::phase] == unsigned(Phase::rejected) &&
                    m[F::reason] == unsigned(wire::Reason::denied);
            if (kind == Kind::join && status().state == State::ended) return wire::matches(join, m);
        }
        return client.receive(m);
    }
    bool run(const char* cmd) {
        const auto s = status();
        if (!strcmp(cmd, "status")) return true;
        if (!strcmp(cmd, "read")) {
            Frame m{};
            bool echo = false;
            if (!receive(m, echo)) return false;
            return host ? host_read(m, echo) : client_read(m);
        }
        if (host) {
            if (!strcmp(cmd, "approve") || !strcmp(cmd, "view")) {
                const auto access = *cmd == 'v' ? Access::view : Access::control;
                return broker.decide(handle, 1, access, now()) && send(broker.admission(handle, now()));
            }
            if (!strcmp(cmd, "deny")) {
                if (s.state != State::waiting) return false;
                broker.decide(handle, 1, Access::none, now());
                return send(broker.termination(handle));
            }
            if (!strcmp(cmd, "revoke"))
                return broker.revoke(claim.visitor.device) && send(broker.termination(handle));
            if (!strcmp(cmd, "input")) {
                auto m = broker.admission(handle, now());
                m.kind = Kind::inputReady; m[F::control] = 0;
                return broker.input_ready(handle, s.owner, now()) && send(m);
            }
            if (!strcmp(cmd, "sample")) {
                if (stamped || !broker.publish(handle, s.owner, now())) return false;
                sample = broker.admission(handle, now());
                sample.kind = Kind::firstFrame; sample[F::control] = 0;
                stamped = true;
                return send(sample);
            }
            return false;
        }
        if (!strcmp(cmd, "join")) return s.state == State::joining && send(join);
        if (!strcmp(cmd, "cancel")) {
            if (s.state == State::ended) return false;
            stamped = false;
            cancellation = client.cancel();
            return send(cancellation);
        }
        if (!strcmp(cmd, "present")) {
            if (!stamped || !client.presented(s.owner)) return false;
            stamped = false;
            return send(sample, true);
        }
        if (s.state != State::ready) return false;
        if (!strcmp(cmd, "key")) {
            if (!send(command(Kind::key, sent_q+1))) return false;
            ++sent_q;
            return true;
        }
        if (!strcmp(cmd, "repeat")) return sent_q && send(command(Kind::key, sent_q));
        if (!strcmp(cmd, "move")) {
            auto m = command(Kind::move, 1);
            m[F::x] = 8; m[F::y] = 9;
            return send(m);
        }
        if (!strcmp(cmd, "display")) {
            auto m = command(Kind::display, 1);
            m[F::width] = 1280; m[F::height] = 720;
            return send(m);
        }
        if (!strcmp(cmd, "file")) {
            auto m = command(Kind::fileList, 1);
            m[F::t] = 1; m[F::directory] = 1;
            return send(m);
        }
        if (!strcmp(cmd, "clip")) {
            auto m = command(Kind::clipWrite, 1);
            m[F::focus] = m[F::content] = 1;
            m.data = reinterpret_cast<const uint8_t*>("test"); m.size = 4;
            return send(m);
        }
        return false;
    }
    bool pump() {
        char cmd[40]{};
        puts("authenticated");
        fflush(stdout);
        while (line(cmd, sizeof(cmd))) {
            if (!strcmp(cmd, "close")) {
                if (host) broker.stop_all();
                else client.cancel();
                return effects.clean();
            }
            const bool ok = run(cmd);
            auto s = status();
            printf("%s %u %u %u %u %u %u %u\n", ok ? "ok" : "blocked", unsigned(s.state),
                   effects.cards, effects.notices, effects.streams, effects.frames, effects.keys, unsigned(ack_q));
            fflush(stdout);
            if (!ok && !strcmp(cmd, "read")) return false;
        }
        return false;
    }
#endif
};
int attempt(bool host) {
    char address[260]{}, locator[260]{}, realm[12]{};
    Fingerprint deployment{}, server{}, client{};
    if (!line(address, sizeof(address)) || !line(locator, sizeof(locator)) || !line(realm, sizeof(realm)) ||
        !read_key(deployment) || !read_key(server) || !read_key(client)) return 2;
    const bool lan = !strcmp(realm, "ip");
    if (!lan && strcmp(realm, "id")) return 2;
    const devices::Service service{lan ? Realm::lan : Realm::hosted, deployment};
    devices::Target target{};
    if (!devices::parse(service, locator, target)) return 3;
    channel::Channel rtc;
    Visit visit = Visit::ordinary;
    Number join_until = 0;
#ifdef ODESK_WEB_RTC
    const Number began = now();
#endif
    char route[1024]{};
    if (!line(route, sizeof(route))) return 4;
    unsigned first = 0, last = 0, wait = 10000;
    const bool routed = !strncmp(route,"ice ",4);
    const char* ice = route;
    if (routed) {
        ice += 4;
        if (!ice_options(ice,first,last,wait)) return 4;
    }
    if ((lan && *ice) || !exchange(rtc,host,address,*ice ? ice : nullptr,first,last,wait)) return 4;
    if (routed) {
        printf("selected %s %s\n",rtc.local_type(),rtc.remote_type());
        fflush(stdout);
    }
    Fingerprint binding{};
    if (!read_key(binding)) return 5;
    // Instance and attempt identifiers share the channel lifetime. A rebuild changes all three.
    const Number hi = number(binding.bytes), ci = number(binding.bytes+8), a = number(binding.bytes+16);
    char actor[12]{};
    if (!line(actor, sizeof(actor))) return 5;
    Origin origin;
#ifdef ODESK_WEB_RTC
    if (rtc.web()) {
        if (strcmp(actor,"web")) return 5;
        origin = Origin::web;
    } else
#endif
    if (!strcmp(actor, "win32")) origin = Origin::windows;
    else if (!strcmp(actor, "darwin")) origin = Origin::mac;
    else if (!strcmp(actor, "linux")) origin = Origin::linux;
    else return 5;
    const devices::Device visitor{service, client, origin, devices::Direction::incoming};
#ifdef ODESK_SCREEN
    char intent[12]{};
    if (!line(intent,sizeof(intent)) || (strcmp(intent,"view") && strcmp(intent,"control"))) return 5;
    const Access request = !strcmp(intent,"control") ? Access::control : Access::view;
    if (request == Access::control && origin != Origin::mac && origin != Origin::web) return 5;
#ifdef ODESK_WEB_RTC
    if (rtc.web()) {
        // Only the local issuer supplies the signed entry type and remaining lifetime.
        // Count from before ICE so that a slow exchange cannot extend a grant.
        char kind[4]{}, budget[8]{};
        if (!line(kind,sizeof(kind)) || !line(budget,sizeof(budget)) || !*budget) return 5;
        if (!strcmp(kind,"1")) visit = Visit::invitation;
        else if (!strcmp(kind,"2")) visit = Visit::pairing;
        else if (!strcmp(kind,"4")) visit = Visit::limited_password;
        else return 5;
        unsigned duration = 0;
        for (const char* p = budget; *p; ++p) {
            if (*p < '0' || *p > '9') return 5;
            duration = duration*10+unsigned(*p-'0');
        }
        if (!duration || duration > 90000) return 5;
        join_until = began+duration;
    }
#endif
#endif
    Claim c{{visitor, ci}, server, hi, visit, request, 1, a};
    c.channel = binding;
    Endpoint app(rtc, host, c);
    if (!app.authenticate(target,join_until)) return 6;
    if (!app.pump()) return 7;
    rtc.close();
    return 0;
}
} // namespace

#ifdef ODESK_SCREEN_TEST
void report_resources();
#endif
int main(int argc, char** argv) {
    if (argc != 2 || (strcmp(argv[1],"host") && strcmp(argv[1],"client"))) return 1;
    odesk::channel::initialize();
    int result = 0;
    char cmd[24]{};
    while (line(cmd, sizeof(cmd)) && !strcmp(cmd, "start")) {
        result = attempt(!strcmp(argv[1], "host"));
        if (result) {
            fprintf(stderr, "04C %s ended at step %d\n", argv[1], result);
            break;
        }
#ifdef ODESK_SCREEN_TEST
        report_resources();
#else
        puts("closed");
#endif
        fflush(stdout);
    }
    odesk::channel::shutdown();
    return result;
}
