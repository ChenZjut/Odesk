#pragma once
#include "signaling/broker.hpp"
#include "wire/delivery.hpp"

namespace odesk::signaling {
// One controller window. The link is authenticated by Login, never read from an admit event.
class Client {
public:
    explicit Client(devices::Directory& local) : directory(local) {}
    Client(const Client&) = delete;
    Client& operator=(const Client&) = delete;
    ~Client() { directory.release(binding); }
    Frame begin(Login&, const devices::Target&, devices::Network, devices::Review, Number now, Number utc);
    bool commit_history(Number utc);
    bool receive(const Frame&);
    Frame revoke(const Frame&, Number authenticated_attempt = 0);
    bool presented(Owner);
    bool lost(Owner);
    Frame cancel();
    Status status() const { return view; }
private:
    devices::Directory& directory;
    devices::Binding binding{};
    wire::Link link{};
    wire::Ticket join{};
    // A revocation can overtake the admission for the same session.
    Number withdrawn = 0;
    Status view{};
    bool frame = false, input = false;
    void ended(Cause);
    void progress();
};
} // namespace odesk::signaling
