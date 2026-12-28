#pragma once
#include "adapters/channel/channel.hpp"
#include "adapters/screen/codec.hpp"
#include "adapters/screen/worker.hpp"
#include "adapters/screen/texture.hpp"
#include "signaling/client.hpp"

namespace odesk::screen {
struct Stream {
    Codec codec;
    video::Worker worker;
    Texture texture;
    uint8_t* decoded = nullptr;
    Unit unit{};
    Owner owner{};
    bool shown = false; // current generation only, totals below span handoffs
    unsigned epoch = 0, serial = 0, offset = 0;
    unsigned width = 0, height = 0, interactive = 0;
    bool create(Owner);
    void clear();
    ~Stream() { clear(); }
    unsigned frames = 0, packets = 0, keys = 0, changes = 0;
    unsigned requests = 0, freezes = 0;
    uint64_t video_stamp=0, displayed=0;
};
struct Host final : signaling::Local, Transport {
    Platform platform;
    Stream stream;
    signaling::Card card{};
    Owner notice{};
    Id generation = 0;
    unsigned opens = 0;
    bool prompting = false, captured = false;
    bool input_budget = true; // transient send budget, independent of approval
    signaling::Surface surface() const override;
    bool prompt(const signaling::Card&) override;
    void dismiss(Id) override;
    bool attach(Owner, devices::Access) override;
    bool attached(Owner) const override;
    void detach(Owner) override;
    bool open(Owner) override;
    void close(Owner) override;
    bool publish(Owner) override;
    void record_success(Owner) override {}
    Event edge{};
    unsigned edge_epoch = 0;
    unsigned suspended = 0;
    bool failed = false;
    void release_inputs(Owner) override;
    bool key(Owner, uint16_t, bool) override;
    bool apply(Owner, unsigned epoch, Event);
};

enum class Handoff { keep, freeze, replaced, stop };
struct Migration {
    Id silent_since = 0; // first missing peer evidence, never the reconnect clock
    bool files=false;
    virtual void transfer(bool permitted,bool busy) = 0;
    virtual Handoff poll(bool transport_down) = 0;
};
bool run(channel::Channel&, Host&, signaling::Broker&, Id, signaling::Client&,
         const wire::Frame&, const wire::Link&, bool host, const char* mode,
         Migration* migration = nullptr);
} // namespace odesk::screen
