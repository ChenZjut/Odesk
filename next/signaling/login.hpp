#pragma once
#include "signaling/crypto.hpp"
#include "devices/directory.hpp"
#include "wire/protocol.hpp"

namespace odesk::signaling {
using devices::Number;
using devices::Access;
using devices::Visit;
using devices::Fingerprint;
using wire::Frame;

struct Claim {
    devices::Verified visitor;       // expected identity from local policy, verified by finish()
    Fingerprint host;
    Number host_instance;
    Visit visit;
    Access access;
    Number credential, attempt;
    Number session = 0;
    uint32_t generation = 0, permission = 0;
    Fingerprint channel{};           // fresh transport binding, never a user supplied address
};
struct Proofs { Signature service, host, client; };
struct Challenge { uint8_t bytes[256]{}; size_t length = 0; };

class Broker;
class Login {
public:
    Login() = default;
    Login(const Login&) = delete;
    Login& operator=(const Login&) = delete;
    bool begin(const Claim&, const Frame& host_hello, const Frame& visitor_hello,
               Number now, Challenge&);
    bool finish(const Proofs&, Number now);
private:
    friend class Broker;
    friend class Client;
    enum class Stage { empty, issued, authenticated };
    Stage stage{};
    Claim expected{};
    wire::Link link{};
    Number began = 0, checked = 0;
    Challenge challenge{};
    bool consume(Number now, Claim&, wire::Link&);
};
} // namespace odesk::signaling
