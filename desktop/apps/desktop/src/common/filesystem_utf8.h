#ifndef ODESK_COMMON_FILESYSTEM_UTF8_H_
#define ODESK_COMMON_FILESYSTEM_UTF8_H_

#include <filesystem>
#include <string>
#include <string_view>

namespace odesk {

inline std::filesystem::path PathFromUtf8(std::string_view value) {
#if defined(__cpp_char8_t)
  const auto *begin = reinterpret_cast<const char8_t *>(value.data());
  return std::filesystem::path(std::u8string(begin, begin + value.size()));
#else
  return std::filesystem::u8path(value.begin(), value.end());
#endif
}

inline std::string PathToUtf8(const std::filesystem::path& path) {
  const auto value = path.u8string();
  return {value.begin(), value.end()};
}

} // namespace odesk

#endif // ODESK_COMMON_FILESYSTEM_UTF8_H_
