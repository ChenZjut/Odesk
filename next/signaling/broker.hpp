#pragma once
#include "signaling/login.hpp"
#include "ports/observation.hpp"

namespace odesk::signaling {
// Local, serialized host API. Handles are local capabilities, never decoded from a frame.
enum class State { idle, joining, waiting, connecting, viewing, ready, recovering, ended };
enum class Hint { quiet, waiting, ask_owner, retry_manually, stopped };
enum class Action { none, query, request_frame, check_input, reconnect, renew, relogin };
struct Status {
    State state{};
    Owner owner{};
    Access access{};
    Cause cause{};
    Number deadline = 0;
    Hint hint{};
    bool online = false;
};
struct Surface {
    Number desktop, display;
    bool local_ui, before_login, can_stop, can_publish, can_input;
    bool protected_prompt = false; // local input origin can be distinguished from injected input
};
struct Entry {
    devices::Device device;
    Visit visit;
    Access limit;
    Number join_until, session_until; // absolute monotonic deadlines, exclusive
    unsigned uses;
    bool central; // additionally require a renewable <=30 s service lease
    Number presence = 0; // local portable supervisor instance, never supplied by the visitor
};
struct RecoveryTicket { uint8_t bytes[32]{}; };
struct Card {
    Number handle, desktop, until;
    devices::Verified visitor;
    Access requested;
    Visit visit;
};
struct Local {
    virtual Surface surface() const = 0;
    virtual bool prompt(const Card&) = 0;
    virtual void dismiss(Number handle) = 0;
    virtual bool attach(Owner, Access) = 0; // both persistent indicator and local stop path
    virtual bool attached(Owner) const = 0;
    virtual void detach(Owner) = 0;
    virtual void release_inputs(Owner) = 0;
    virtual bool publish(Owner) = 0;
    virtual void record_success(Owner) = 0;
    virtual bool key(Owner, uint16_t key, bool down) = 0;
protected:
    ~Local() = default;
};

class Broker {
public:
    static constexpr unsigned capacity = 16;
    Broker(devices::Directory& book, Number instance, Local& ui, Transport& io, Observer* obs = nullptr)
        : directory(book), host_instance(instance), local(ui), transport(io), observer(obs) {}
    Broker(const Broker&) = delete;
    Broker& operator=(const Broker&) = delete;
    ~Broker() { stop_all(); }

    // Trusted host creates eligibility after validating the entry credential.
    // Neither the login nor an incoming frame can issue eligibility or answer a card.
    Number issue(const Entry&, Number now);
    Number login(Login&, Number now);
    Frame receive(Number handle, const Frame&, Number now);
    Frame admission(Number handle, Number now);
    Frame termination(Number handle) const;
    Status status(Number handle, Number now);
    bool decide(Number handle, Number desktop, Access, Number now);
    bool cancel(Number handle);
    void stop_all();
    bool revoke(devices::Device);
    bool publish(Number handle, Owner, Number now);
    bool presented(Number handle, Owner, Number now);
    bool input_ready(Number handle, Owner, Number now);
    // If silence preceded the confirmed outage, charge both to the same window.
    bool disconnected(Number handle, Owner, bool signaling_only, Number now,
                      Number first_loss = UINT64_MAX);
    // A checked standby channel can replace a healthy desktop link. The old one
    // remains authoritative until the fresh login proof succeeds.
    bool migrate(Number handle, Owner, Number now);
    bool issue_ticket(Number handle, Owner, Number now, RecoveryTicket&);
    bool resume(Number handle, Login&, Number now, const RecoveryTicket* = nullptr);
    bool portable_present(Number credential, Number instance, Number now);
    void unplug(Number instance);
    bool retry_failed(Number handle, Owner, Number started, Number now);
    Action poll(Number handle, Number now, bool network_available);
    void tick(Number now);
    unsigned active() const;
private:
    struct Row {
        Entry entry{};
        Number credential = 0, high = 0, handle = 0, join_q = 0;
        Claim claim{};
        Fingerprint media_channel{};
        wire::Link link{};
        Status status{};
        Owner notice{};
        Number last_proof = 0;
        Number proof_due = 0, proof_until = 0, switch_end = 0;
        uint16_t last_key = 0;
        bool last_down = false, executed = false, first_key_after_loss = false;
        devices::Permission token{};
        Number desktop = 0, requested_display = 0;
        Number started = 0, lease = 0, renew_at = 0, lost = 0, retry_at = 0;
        Number signal_at = 0, signal_lost = 0, recovery_end = 0, stable_at = 0, last_q = 0;
        unsigned retries = 0, signal_tries = 0;
        bool prompted = false, attached = false, opened = false, sent = false;
        bool frame = false, input = false, queried = false, checked = false, success = false;
        bool before_login = false;
        bool revoke_confirmed = false;
        Number presence_until = 0;
        RecoveryTicket ticket{};
        bool ticket_live = false;
    };
    struct Rate { devices::Device source{}; Number until = 0; unsigned count = 0; };
    Rate limits[capacity]{};
    bool allow_card(devices::Device);
    devices::Directory& directory;
    Number host_instance, clock = 0, serial = 0;
    Local& local;
    Transport& transport;
    Observer* observer;
    Row rows[capacity]{};
    Row* lookup(Number);
    Row* current(Number handle, Number now);
    bool advance(Number now);
    void check(Row&);
    void close(Row&, Cause);
    void freeze(Row&);
    static void end_stability(Row&, Number first_loss);
    void emit(Step, const Row&, Cause = Cause::none);
    void accept(Row&, Access);
    void lease(Row&);
    void progress(Row&);
    void request(Row&);
    Frame join(Row&, const Frame&);
    Frame key(Row&, const Frame&);
};
} // namespace odesk::signaling
