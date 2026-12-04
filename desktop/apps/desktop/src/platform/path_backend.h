#ifndef ODESK_PLATFORM_PATH_BACKEND_H_
#define ODESK_PLATFORM_PATH_BACKEND_H_

#include <filesystem>
#include <string>

namespace odesk::platform {

std::filesystem::path GetExecutableDirectory();
std::filesystem::path GetConfigPath(const std::string& app_name);
std::filesystem::path GetCachePath(const std::string& app_name);
std::filesystem::path GetLogPath(const std::string& app_name);

}  // namespace odesk::platform

#endif  // ODESK_PLATFORM_PATH_BACKEND_H_
