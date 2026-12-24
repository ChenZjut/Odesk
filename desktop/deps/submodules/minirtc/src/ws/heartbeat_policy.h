#ifndef MINIRTC_WS_HEARTBEAT_POLICY_H_
#define MINIRTC_WS_HEARTBEAT_POLICY_H_

#include <chrono>

namespace minirtc {

// Per WsClient, serialized by ping_mtx_. Only the idle fallback survives
// transport replacement. A successful TCP handshake alone proves no liveness.
class HeartbeatPolicy {
 public:
  using Time = std::chrono::steady_clock::time_point;

  void Open(Time now) {
    opened_ = now;
    negotiated_ = 0;
    stable_ = false;
  }
  void Negotiated(int seconds, Time now) {
    if (seconds != 60 && seconds != 20) return;
    if (!negotiated_) authenticated_ = now;
    negotiated_ = seconds;
  }
  bool ServerProbes() const { return negotiated_ != 0; }
  int Interval() const { return negotiated_; }
  int ClientIdleSeconds() const {
    // Give a healthy server its usual 12 s scheduling margin. On a path
    // which dropped a long-idle socket, send a single earlier client ping.
    return negotiated_ == 60 && short_idle_ ? 20 : negotiated_ + 12;
  }
  void LostIdleConnection(Time now, Time last_activity) {
    if (negotiated_ == 60 && now - last_activity >= std::chrono::seconds(15))
      short_idle_ = true;
  }
  bool RecordActivity(Time now, bool heartbeat) {
    if (stable_) return false;
    if (ServerProbes()) {
      if (now - authenticated_ < std::chrono::seconds(20)) return false;
    } else if (!heartbeat || now - opened_ < std::chrono::seconds(60)) {
      return false;
    }
    stable_ = true;
    return true;
  }

 private:
  Time opened_{}, authenticated_{};
  int negotiated_ = 0;
  bool stable_ = false;
  bool short_idle_ = false;
};

}  // namespace minirtc

#endif
