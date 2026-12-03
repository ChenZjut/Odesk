#include "odesk/business_reporter.h"

#include <httplib.h>
#include <nlohmann/json.hpp>

#include <chrono>
#include <cstdlib>
#include <string>
#include <thread>
#include <utility>

#include "rd_log.h"

namespace odesk {

// rd_log 的日志宏展开为未限定的 get_logger()，这里把日志模块的实现引入本命名空间。
using crossdesk::get_logger;

namespace {

constexpr int kMaxAttempts = 3;
constexpr int kTimeoutSeconds = 2;

std::string EnvOr(const char* key, const char* fallback) {
  const char* value = std::getenv(key);
  return value && value[0] != '\0' ? std::string(value) : std::string(fallback);
}

// 逐次退避：首次立即发送，后续分别等待 250ms、500ms。
std::chrono::milliseconds RetryDelay(int attempt) {
  return std::chrono::milliseconds(250 * attempt);
}

void SendOnce(const std::string& base_url, const std::string& api_key,
              const std::string& body) {
  httplib::Client client(base_url);
  client.set_connection_timeout(kTimeoutSeconds);
  client.set_read_timeout(kTimeoutSeconds);
  client.set_write_timeout(kTimeoutSeconds);
  client.set_max_timeout(kTimeoutSeconds * 1000);

  httplib::Headers headers = {{"Content-Type", "application/json"}};
  if (!api_key.empty()) {
    headers.emplace("X-Odesk-Bind-Key", api_key);
  }

  auto result = client.Post("/devices/bind", headers, body, "application/json");
  if (!result) {
    LOG_WARN("Device binding report failed: {}", httplib::to_string(result.error()));
  } else if (result->status != 200) {
    LOG_WARN("Device binding report rejected: status={}, body={}", result->status,
             result->body);
  }
}

void ReportOnWorker(DeviceBinding binding) {
  const std::string base_url = EnvOr("ODESK_BIND_URL", "http://127.0.0.1:8081");
  const std::string api_key = EnvOr("ODESK_BIND_KEY", "");

  nlohmann::json payload = {
      {"device_id", binding.device_id},
      {"device_name", binding.device_name},
      {"platform", binding.platform},
      {"app_version", binding.app_version},
  };
  if (!binding.user_id.empty()) {
    payload["user_id"] = binding.user_id;
  }
  const std::string body = payload.dump();

  for (int attempt = 1; attempt <= kMaxAttempts; ++attempt) {
    SendOnce(base_url, api_key, body);
    if (attempt == kMaxAttempts) {
      break;
    }
    std::this_thread::sleep_for(RetryDelay(attempt));
  }
}

}  // namespace

void ReportDeviceBinding(DeviceBinding binding) {
  if (binding.device_id.empty()) {
    return;
  }
  try {
    std::thread(ReportOnWorker, std::move(binding)).detach();
  } catch (const std::exception& error) {
    LOG_WARN("Failed to start device binding reporter: {}", error.what());
  }
}

}  // namespace odesk
