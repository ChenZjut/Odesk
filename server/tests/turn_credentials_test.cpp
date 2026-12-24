#include "turn_credentials.h"
#include "ice_server_config_issuer.h"

#include <iostream>
#include <stdexcept>
#include <string>

int main() {
  int failures = 0;
  auto expect = [&failures](bool condition, const std::string& message) {
    if (!condition) {
      std::cerr << "FAIL: " << message << std::endl;
      ++failures;
    }
  };

  TurnCredentialIssuer issuer("test-secret", "turn.example.com", 3478, 3600);
  const TurnCredentials credentials = issuer.IssueAt("device-123", 1700000000);

  expect(credentials.host == "turn.example.com", "TURN host is preserved");
  expect(credentials.port == 3478, "TURN port is preserved");
  expect(credentials.expires_at == 1700003600,
         "TURN expiration includes configured TTL");
  expect(credentials.username == "1700003600:device-123",
         "TURN REST username contains expiry and user id");
  expect(credentials.password == "leVRZCuGzm2O76WuoBJJD8KDmio=",
         "TURN password matches HMAC-SHA1 test vector");

  const auto deployment = [](const std::string& extra, const std::string& full = "") {
    return IceServerConfigIssuer(IceServerConfigIssuer::DeploymentServers(
        full, "turn.example.com:3478", true, extra), "test-secret", 3600);
  };
  const auto defaults = deployment("").PublicServers();
  expect(defaults.size() == 2 && defaults[0]["urls"].size() == 1,
         "default deployment keeps one STUN endpoint");
  const auto added = deployment(R"(["stun:TURN.EXAMPLE.COM","stun:[2001:db8::1]:3478"])");
  const auto public_servers = added.PublicServers();
  expect(public_servers.size() == 2 && public_servers[0]["urls"].size() == 2 &&
             public_servers[0]["urls"][1] == "stun:[2001:db8::1]:3478" &&
             public_servers[1] == defaults[1], "extra STUN preserves TURN and removes duplicates");
  const auto issued = added.Issue("native-device").at("ice").at("servers");
  expect(issued[0] == public_servers[0] && issued[1].contains("credential"),
         "STUN endpoints receive no TURN credentials");
  expect(deployment("not-json", "[]").PublicServers().empty(),
         "complete override takes precedence even when empty");
  for (const auto* bad : {"not-json", "{}", "[1]", R"(["turn:other.example.com"])",
                          R"(["stun:bad.example.com:0"])",
                          R"(["stun:a","stun:b","stun:c","stun:d","stun:e","stun:f","stun:g","stun:h"])"}) {
    bool rejected = false;
    try {
      (void)deployment(bad);
    } catch (const std::invalid_argument&) {
      rejected = true;
    }
    expect(rejected, "invalid or excessive additional STUN list rejected");
  }

  if (failures > 0) {
    std::cerr << failures << " failure(s)" << std::endl;
    return 1;
  }
  return 0;
}
