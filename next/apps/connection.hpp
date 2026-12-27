#pragma once

#include "devices/directory.hpp"
#include "session/coordinator.hpp"

namespace odesk {
// Composition boundary for 04B: the session sees only an opaque, process-local target handle.
// The resolver and transport must authenticate the service, device and instance before bind().
class Connection final : private Host {
public:
    Connection(devices::Directory& book, Host& host, Transport& transport)
        : directory(book), local(host), session(*this, transport) {}
    ~Connection() { close(); }
    Connection(const Connection&) = delete;
    Connection& operator=(const Connection&) = delete;

    devices::Status begin(Id attempt, const devices::Target& to, devices::Verified proof,
                          devices::Network network, devices::Review review, Id verified_at,
                          bool force_relay = false) {
        using namespace devices;
        if (!attempt || binding.serial || proof.device.direction != Direction::outgoing)
            return Status::invalid;
        if (attempt <= last_started) return Status::stale;
        const Route selection = route(to, proof.device.actor, network, force_relay);
        if (selection == Route::blocked) return Status::blocked;
        // 03A only has an interactive ready state. Never turn a saved preview
        // preference or wall subscription into a control session.
        const auto* known = directory.find(proof.device);
        if (proof.device.actor == Origin::wall || (known && known->intent.view_only))
            return Status::denied;
        auto status = directory.bind(to, proof, network, Visit::ordinary, review, verified_at, binding);
        if (status != Status::ok) return status;
        last_started = attempt;
        path = selection;
        if (!session.begin(attempt, binding.serial)) {
            close();
            return Status::stale;
        }
        return Status::ok;
    }
    bool admit(Owner grant) {
        if (!directory.current(binding)) return false;
        bool ok = session.admit(grant);
        if (!session.active().attempt) close();
        return ok;
    }
    bool presented(Owner grant, Id when) {
        observed_at = when;
        return directory.current(binding) && session.presented(grant);
    }
    bool input_ready(Owner grant, Id when) {
        observed_at = when;
        return directory.current(binding) && session.input_ready(grant);
    }
    bool closed(Owner grant) {
        if (!session.closed(grant)) return false;
        close();
        return true;
    }
    void close() {
        session.stop(session.active().attempt);
        directory.release(binding);
        binding = {};
        path = devices::Route::blocked;
    }
    View view() const { return session.view(); }
    devices::Route selected_route() const { return path; }
    const devices::Binding& target() const { return binding; }

private:
    bool can_reuse_trust(Id) const override {
        // Host-side allowlists never authorize the opposite direction.
        return false;
    }
    bool attach_notice_and_stop(Owner grant) override { return local.attach_notice_and_stop(grant); }
    void detach(Owner grant) override { local.detach(grant); }
    void record_success(Owner grant) override {
        directory.record(binding, observed_at);
        local.record_success(grant);
    }
    devices::Directory& directory;
    Host& local;
    devices::Binding binding{};
    devices::Route path = devices::Route::blocked;
    Id observed_at = 0, last_started = 0;
    Coordinator session;
};
} // namespace odesk
