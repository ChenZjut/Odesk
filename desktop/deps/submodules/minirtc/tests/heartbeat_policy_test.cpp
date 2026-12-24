#include "ws/heartbeat_policy.h"

int main() {
  using namespace std::chrono_literals;
  using Policy = minirtc::HeartbeatPolicy;
  const Policy::Time start{};
  Policy client;
  client.Open(start);
  client.Negotiated(30, start);
  if (client.ServerProbes() || client.RecordActivity(start + 59s, true) ||
      client.RecordActivity(start + 60s, false) ||
      !client.RecordActivity(start + 60s, true)) return 1;

  client.Open(start);
  client.Negotiated(60, start + 5s);
  if (client.ClientIdleSeconds() != 72 ||
      client.RecordActivity(start + 24s, true) ||
      !client.RecordActivity(start + 25s, false) ||
      client.RecordActivity(start + 60s, true)) return 2;
  client.LostIdleConnection(start + 74s, start + 60s);
  client.Open(start + 75s);
  if (client.ServerProbes()) return 3;
  client.Negotiated(60, start + 76s);
  if (client.ClientIdleSeconds() != 72) return 4;
  client.LostIdleConnection(start + 91s, start + 76s);
  client.Open(start + 92s);
  client.Negotiated(60, start + 93s);
  if (client.ClientIdleSeconds() != 20 ||
      !client.RecordActivity(start + 113s, true)) return 5;
  client.Open(start + 114s);
  client.Negotiated(20, start + 115s);
  if (client.ClientIdleSeconds() != 32) return 6;
  Policy other;
  other.Open(start);
  other.Negotiated(60, start);
  if (other.ClientIdleSeconds() != 72) return 7;
  return 0;
}
