#pragma once

#include <string>

namespace odesk {

// 设备绑定上报内容，字段与业务服务 POST /devices/bind 的请求体一一对应。
struct DeviceBinding {
  std::string device_id;
  std::string device_name;
  std::string platform;
  std::string app_version;
  std::string user_id;
};

// 异步上报设备绑定信息：调用方立即返回，网络请求在后台线程完成。
// 失败时最多重试 3 次，不影响信令连接与远程会话。
void ReportDeviceBinding(DeviceBinding binding);

}  // namespace odesk
