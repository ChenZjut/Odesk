/*
 * @Author: DI JUNKUN
 * @Date: 2026-10-20
 * Copyright (c) 2026 by DI JUNKUN, All Rights Reserved.
 */

#ifndef _UPDATE_PLATFORM_H_
#define _UPDATE_PLATFORM_H_

#include "updater/update_core.h"
#include <memory>
#ifdef _WIN32
#include <stdexcept>
#endif
#include <vector>

namespace odesk::updater {
#ifdef _WIN32
// Only the coordinator writes the user-visible result. Preserve a failed
// service restart alongside the original failure, including a verified PID.
namespace windows_install {
inline constexpr int preparation = 45;
inline constexpr int service_stop = 46;
inline constexpr int process_scan = 47;
inline constexpr int launch = 48;
inline constexpr int unknown_result = 49;
inline constexpr int restore_error = 0x10000000;
inline constexpr int WithServiceResult(int code, bool restored) {
  return restored ? code : (code | restore_error);
}
inline std::string Failure(int code) {
  switch (code) {
    case 2: return "The update helper could not validate the job or obtain administrator access.";
    case preparation: return "Update staging or package verification failed. Check free space and retry.";
    case service_stop: return "Could not stop OdeskService. No application files were replaced.";
    case process_scan: return "Could not verify the running Odesk processes. No files were replaced.";
    case launch: return "Could not start the verified Windows installer. No files were replaced.";
    default: return "Could not verify installer completion (code " + std::to_string(code) +
                    "). Check the installation before restarting Odesk.";
  }
}
}  // namespace windows_install

// The elevated worker must not write diagnostics through user-controlled
// paths. A private Windows exit-code range carries one path-verified PID
// back to the coordinator. Never truncate a PID or use it to stop a process.
class ApplicationExitTimeout : public std::runtime_error {
 public:
  static constexpr int tag = 0x2D000000;
  static constexpr int pid_mask = 0x00FFFFFF;
  explicit ApplicationExitTimeout(std::uint32_t pid)
      : std::runtime_error("Timed out waiting for Odesk to exit"),
        exit_code(tag | (pid <= pid_mask ? static_cast<int>(pid) : 0)) {}
  static bool Matches(int code) { return (code & ~pid_mask) == tag; }
  static std::string Describe(int code, const std::string& application) {
    const int pid = code & pid_mask;
    return std::string("Odesk did not exit within 45 seconds. No files were replaced. ") +
        (pid ? "Still running: " + application + " (PID " + std::to_string(pid) + "). "
             : "Could not confirm that all copies have exited. ") +
        "Close other Odesk sessions and retry.";
  }
  const int exit_code;
};

class FileInstallFailure : public std::runtime_error {
 public:
  static constexpr int install_failed = 43;
  static constexpr int restore_failed = 44;
  explicit FileInstallFailure(int code) : std::runtime_error(code == restore_failed
      ? "Windows could not restore all Odesk files. Run the full installer in the original directory."
      : code == install_failed
          ? "Windows could not replace the Odesk files. Close other copies, check disk space and retry."
          : windows_install::Failure(code)),
      exit_code(code) {}
  const int exit_code;
};

class ServiceUpgradeIncomplete : public std::runtime_error {
 public:
  // The Windows installer returns this code after copying the application.
  static constexpr int exit_code = 42;
  explicit ServiceUpgradeIncomplete(const fs::path& application) : std::runtime_error(
      "Odesk files were installed but the Windows service upgrade is incomplete. "
      "Run this command from an administrator command prompt:\n\"" +
      PathUtf8(application) + "\" --service-repair") {}
};
#endif
fs::path ExecutablePath();
fs::path HelperPath(const fs::path& application);
bool SupportedInstallation(const fs::path& application);
bool IsPrivileged();
bool OwnedJobDirectory(const fs::path& job);
void Launch(const fs::path& executable, const std::vector<std::string>& arguments);
#ifdef _WIN32
int Run(const fs::path& executable, const std::vector<std::string>& arguments,
        bool elevate = false);
void InstallPackage(const fs::path& package, const fs::path& application);
bool RestoreServices();
#else
// Only explicit helper outcomes permit a restart. Other exit codes (including
// signals and errors from the authorization tool) leave installation state unknown.
enum class InstallResult {
  kInstalled = 0,
  kNotStarted = 45,
  kVerifiedAfterFailure = 46,
  kRepairRequired = 47
};
int Run(const fs::path& executable, const std::vector<std::string>& arguments,
        std::string* output = nullptr);
bool InstalledExecutable(const fs::path& path);
InstallResult InstallPackage(const fs::path& package, const fs::path& application,
                             const Artifact& artifact);
void NotifyRepairRequired(const std::string& message);
#endif
int RunElevated(const fs::path& executable, const fs::path& job);
void WaitForApplicationExit(const fs::path& application);
std::vector<std::string> RestartArguments();
void Restart(const fs::path& application, const std::vector<std::string>& arguments);
// Pin relocated helper files against changes during elevation (Windows).
std::shared_ptr<void> PinHelper(const fs::path& helper);

class MaintenanceLock {
 public:
  explicit MaintenanceLock(const fs::path& application);
  ~MaintenanceLock();
  MaintenanceLock(const MaintenanceLock&) = delete;
  MaintenanceLock& operator=(const MaintenanceLock&) = delete;
 private:
  std::intptr_t handle_ = -1;
#ifndef _WIN32
  int status_reader_ = -1;
#endif
};
bool MaintenanceActive(const fs::path& application);
}  // namespace odesk::updater

#endif
