#include "updater/update_platform.h"
#include "updater/download_policy.h"

int main() {
  using namespace odesk::updater;
  for (int code : {0, 1, 2, ServiceUpgradeIncomplete::exit_code,
                   FileInstallFailure::install_failed, FileInstallFailure::restore_failed, -1}) {
    if (ApplicationExitTimeout::Matches(code)) return 1;
  }
  const std::string path = R"(D:\Program Files\Odesk\Odesk.exe)";
  for (auto pid : {0u, 120004u, 0x00ffffffu, 0x01000001u}) {
    const int result = ApplicationExitTimeout(pid).exit_code;
    if (!ApplicationExitTimeout::Matches(result)) return 2;
    const auto text = ApplicationExitTimeout::Describe(result, path);
    if (text.find("45 seconds") == std::string::npos) return 3;
    if (pid && pid <= ApplicationExitTimeout::pid_mask) {
      if (text.find(path) == std::string::npos ||
          text.find("PID " + std::to_string(pid) + ")") == std::string::npos) return 4;
    } else if (text.find("PID") != std::string::npos) return 5;
  }
  using namespace std::chrono_literals;
  const auto pid_code = ApplicationExitTimeout(12345).exit_code;
  const auto failed = windows_install::WithServiceResult(pid_code, false);
  if ((failed & ~windows_install::restore_error) != pid_code ||
      windows_install::WithServiceResult(pid_code, true) != pid_code) return 6;
  for (int code : {45, 46, 47, 48, 49}) {
    if (ApplicationExitTimeout::Matches(code) || windows_install::Failure(code).empty()) return 7;
  }
  DownloadPolicy slow, fast;
  const auto start = slow.since;
  slow.Observe(start + 2s, 750000, 20000000);
  slow.Observe(start + 4s, 1500000, 19000000);
  if (slow.limit != 1 || DownloadPolicy::BackgroundRate(true, 4) != 3072 ||
      DownloadPolicy::BackgroundRate(false, 1)) return 8;
  fast.Observe(fast.since + 2s, 3000000, 20000000);
  if (fast.limit != 2) return 9;
  fast.Observe(fast.since + 2s, 2000000, 19000000);
  if (fast.limit != 1 || !fast.settled) return 10;
  constexpr auto size = 64ULL * 1024 * 1024;
  if (DownloadPolicy::Timeout(1024 * 1024) != 30min ||
      DownloadPolicy::Timeout(size) <= std::chrono::seconds(size / (12 * 1024)) ||
      DownloadPolicy::Timeout(2ULL * 1024 * 1024 * 1024) > 74h) return 11;
  for (std::size_t count = 1; count <= 8; ++count) {
    const auto rate = DownloadPolicy::BackgroundRate(true, count);
    if (!rate || rate * count > 12 * 1024) return 12;
  }
  return 0;
}
