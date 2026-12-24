#include <chrono>
#include <iostream>

#include "common/relay_share.h"
#include "media/resolution_adapter/low_bandwidth_limit.h"
#include "media/resolution_adapter/video_resolution_limit.h"
#include "qos/congestion_control.h"
#include "qos/web/web_qos_controller.h"
#include "transport/channel/bulk_data_channel.h"

#define CHECK(expr) do { if (!(expr)) { \
  std::cerr << __LINE__ << ": " << #expr << "\n"; return 1; \
} } while (false)

int main() {
  using namespace minirtc;
  using namespace std::chrono;
  constexpr int budget = 2200000;
  RelayShare native;
  CHECK(native.Update(budget, true) == budget);
  const auto lease = RelayShare::Clock::now();
  RelayBudgetSource host, controller;
  host.Set(1100000, lease);
  CHECK(native.Update(budget, true, lease) == budget / 2);
  controller.Set(0, lease);
  host.Set(1, lease);
  CHECK(native.Update(budget, true, lease + seconds(14)) == budget / 2);
  CHECK(native.Update(budget, true, lease + seconds(15)) == budget);
  controller.Set(800000, lease);
  host.Set(0, lease);
  CHECK(native.Update(budget, true, lease) == 800000);
  host.Set(1100000, lease + seconds(5));
  CHECK(native.Update(budget, true, lease + seconds(14)) == 800000);
  CHECK(native.Update(budget, true, lease + seconds(15)) == 1100000);
  {
    RelayBudgetSource transient;
    transient.Set(64000, lease);
    CHECK(native.Update(budget, true, lease) == 64000);
  }
  CHECK(native.Update(budget, true, lease) == 1100000);
  host.Set(0);
  CHECK(native.Update(budget, true) == budget);
  {
    RelayShare browser;
    CHECK(browser.Update(budget, false) == budget / 2);
    CHECK(native.Update(budget, true) == budget);
    CHECK(browser.Update(budget, true) == budget / 2);
    CHECK(native.Update(budget, true) == budget / 2);
    RelayShare third;
    CHECK(third.Update(budget, true) == budget / 3);
    CHECK(browser.Update(budget, true) == budget / 3);
    CHECK(third.Update(0, true) == 0);
    CHECK(browser.Update(budget, true) == budget / 2);
  }
  CHECK(native.Update(budget, true) == budget);
  CHECK(native.Update(0, false) == 0);
  CHECK(RelayLimit("0", 240, 30) == 0);
  for (auto bad : {"-1", "241", "24fps", "abc", "", "999999999999"})
    CHECK(RelayLimit(bad, 240, 30) == 30);
  CHECK(StartingBitrates::Parse("2200000", 0) == budget);
  CHECK(StartingBitrates::Parse("2.2M", 0) == 0);

  for (int cap : {0, 600000, budget}) {
    auto rates = StartingBitrates::Normalize(2500000, 4000000);
    CongestionControl gcc(rates, true, RelayQosConfig::FromEnvironment(),
                          kMaxScreenNetworkBitrateBps, cap);
    webrtc::ProcessInterval tick;
    tick.at_time = webrtc::Timestamp::Millis(1000);
    gcc.SetRelayPath(true, tick.at_time);
    gcc.OnProcessInterval(tick);
    const int expected = cap ? cap : rates.relay_bps;
    CHECK(gcc.LastRelayTargetBps() == expected);
    CHECK(gcc.GetPacingRates(tick.at_time).data_rate().bps() <= expected * 1.201);
    gcc.SetRelayPath(true, webrtc::Timestamp::Millis(2000), true);
    CHECK(gcc.LastRelayTargetBps() == expected);
    const auto direct = gcc.SetRelayPath(false, webrtc::Timestamp::Millis(3000), true);
    CHECK(direct.target_rate && direct.target_rate->target_rate.bps() == rates.direct_bps);
    CHECK(gcc.LastRelayTargetBps() == 0);
    gcc.SetRelayPath(true, webrtc::Timestamp::Millis(4000), true);
    CHECK(gcc.LastRelayTargetBps() == expected);
  }

  WebQosController web(1000, kMaxScreenNetworkBitrateBps);
  web.Start(1000);
  CHECK(web.SetRelayPath(true, 1000, 0).network_bps == 3000000);
  auto allocation = web.SetRelayPath(true, 1000, budget);
  CHECK(allocation.network_bps == budget);
  CHECK(allocation.video_bps == 1774000 && allocation.audio_bps == 96000);
  for (int t = 1500; t <= 9000; t += 500) {
    web.OnPacketSent(300000);
    web.OnReceiverEstimate(8000000, t);
    allocation = web.Update(t, 0);
    CHECK(allocation.network_bps <= budget);
    CHECK(web.SetRelayPath(true, t, budget).network_bps == allocation.network_bps);
  }
  web.SetRelayPath(false, 9000, budget);
  for (int t = 9500; t <= 17000; t += 500) {
    web.OnPacketSent(300000);
    web.OnReceiverEstimate(8000000, t);
    allocation = web.Update(t, 0);
  }
  CHECK(allocation.network_bps > budget);
  CHECK(web.SetRelayPath(true, 17000, 600000).network_bps <= 600000);

  BulkPacer pacer;
  auto now = BulkPacer::Clock::now() + seconds(2);
  auto allocate = [&](bool idle, int queue_ms, int cap) {
    return pacer.Allocate(4000000, 80000, 16000, idle ? 0 : 3900000,
                          idle, queue_ms, false, 44, now, cap);
  };
  CHECK(allocate(false, 0, budget) == 0);  // No file demand.
  CHECK(pacer.GetShare(1, 1000000, now).bytes_per_second == 32768);
  CHECK(allocate(false, 0, budget) == 32768 * 8);
  CHECK(allocate(false, 25, budget) == 8192 * 8);
  CHECK(allocate(false, 50, budget) == 0);
  CHECK(pacer.GetShare(1, 1000000, now).pause_new);
  CHECK(allocate(false, 30, budget) == 0);
  CHECK(allocate(false, 10, budget) == 32768 * 8);
  CHECK(allocate(false, 100, budget) == 0);
  now += milliseconds(150);
  CHECK(allocate(true, 0, budget) == 0);
  CHECK(pacer.GetShare(2, 1000000, now).bytes_per_second == 4096);
  for (int i = 0; i < 30; ++i) {
    now += milliseconds(25);
    pacer.OnDelivery(now);
    allocate(true, 0, budget);
    CHECK(pacer.GetShare(1, 1000000, now).bytes_per_second <= (budget - 96000) / 8);
  }
  CHECK(pacer.GetShare(1, 1000000, now).bytes_per_second == (budget - 96000) / 8);
  pacer.Allocate(4000000, 80000, 16000, 0, true, 0, false, 44, now, budget, true);
  CHECK(pacer.GetShare(1, 1000000, now).bytes_per_second == 32768);
  CHECK(allocate(false, 0, 0) == 8192 * 8);
  CHECK(pacer.Spend(1000, now).count() == 0);
  CHECK(pacer.Sample(now).spent_bytes_per_second > 0);

  LowBandwidthLimit limit;
  constexpr int full = 1920 * 1080;
  limit.Update(300000, 0);
  limit.Update(900000, 1499);
  CHECK(!limit.active());
  limit.Update(799999, 1500);
  limit.Update(799999, 3000);
  CHECK(limit.Limit(full) == 1280 * 720);
  limit.Update(399999, 3100);
  limit.Update(399999, 4600);
  CHECK(limit.Limit(full) == 960 * 540);
  CHECK(limit.Limit(640 * 360) == 640 * 360);
  CHECK(FitVideoResolution(1080, 1920, 0, 0, {}, limit.Limit(full)) == std::make_pair(540, 960));
  limit.Update(499999, 5000);
  limit.Update(500000, 6000);
  limit.Update(500000, 8500);
  limit.Update(500000, 10999);
  CHECK(limit.Limit(full) == 960 * 540);
  limit.Update(500000, 11000);
  CHECK(limit.Limit(full) == 1280 * 720);
  limit.Update(950000, 12000);
  limit.Update(0, 16000);
  limit.Update(950000, 17000);
  CHECK(limit.active());
  limit.Update(950000, 19500);
  limit.Update(950000, 22000);
  CHECK(!limit.active());
  for (int i = 0; i <= 6; ++i)
    limit.Update(i % 2 ? 390000 : 410000, 23000 + 250 * i);
  CHECK(limit.Limit(full) == 1280 * 720);
  limit.Update(390000, 25000);
  limit.Update(390000, 26500);
  CHECK(limit.Limit(full) == 960 * 540);
  limit = {};
  limit.Update(900000, 0, true);
  limit.Update(900000, 3000, true);  // Capture was suspended.
  CHECK(!limit.active());
  limit.Update(900000, 4500, true);
  CHECK(limit.Limit(full) == 1280 * 720);
  limit.Update(590000, 5000, true);
  limit.Update(590000, 6500, true);
  CHECK(limit.Limit(full) == 960 * 540);
  for (int t = 7000; t <= 14000; t += 1000)
    limit.Update(1500000, t, true, t != 11000);
  CHECK(limit.Limit(full) == 960 * 540);
  for (int t = 15000; t <= 17000; t += 1000)
    limit.Update(1500000, t, true);
  CHECK(limit.Limit(full) == 1280 * 720);
  for (int t = 18000; t <= 23000; t += 100)
    limit.Update(1500000, t, true, true, t % 200 != 0);
  CHECK(!limit.active());
  limit.Update(900000, 24000, true);
  limit.Update(900000, 25500, true);
  for (int t = 26000; t <= 32000; t += 100)
    limit.Update(1500000, t, true, true, t >= 29000 && t < 29500);
  CHECK(limit.Limit(full) == 1280 * 720);
  std::cout << "Relay budget, route recovery, bulk sharing and screen limits OK\n";
  return 0;
}
