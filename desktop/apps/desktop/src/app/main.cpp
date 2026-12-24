#ifdef _WIN32
#ifdef ODESK_DEBUG
#pragma comment(linker, "/subsystem:\"console\"")
#else
#pragma comment(linker, "/subsystem:\"windows\" /entry:\"mainCRTStartup\"")
#endif
#endif

#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <iostream>
#include <memory>
#include <string>
#include <system_error>
#include <utility>

#ifdef _WIN32
#include <cstdio>

#include "platform/windows/autostart_task.h"
#include "platform/windows/executable_path.h"
#include "platform/windows/privacy/privacy_display_off.h"
#include "platform/windows/gui/slint_backend.h"
#include "platform/windows/gui/runtime/vb_cable_setup.h"
#include "platform/windows/runtime_daemon.h"
#include "platform/windows/service/autostart_control.h"
#include "platform/windows/service/portable_host_policy.h"
#include "platform/windows/virtual_display/usbmmidd_virtual_display.h"
#include "service_host.h"
#include "service_lifetime.h"
#include "shutdown_order.h"
#include "unattended_config.h"
#include "unattended_power.h"
#include "shared_identity.h"
#endif

#include "config_center.h"
#include "path_manager.h"
#include "platform/autostart_backend.h"
#include "platform/instance_activation.h"
#include "platform/single_instance.h"
#include "rd_log.h"
#include "render.h"
#if ODESK_HAS_UPDATER
#include "updater/update_platform.h"
#endif

// 便携版目标由 xmake 定义 ODESK_PORTABLE=1；其余目标按安装版处理。
#ifndef ODESK_PORTABLE
#define ODESK_PORTABLE 0
#endif

#ifdef __linux__
#include <unistd.h>

#include "SimpleIni.h"
#include "platform/linux/headless/headless_console.h"
#include "platform/linux/headless/headless_session.h"
#include "platform/linux/privacy/privacy_guard.h"
#include "platform/linux/runtime_daemon.h"
#include "platform/linux/x11_greeter.h"
#endif

#ifdef __APPLE__
#include "platform/macos/runtime_daemon.h"
#include "platform/macos/privacy/privacy_display_off.h"
#endif

#ifdef _WIN32
namespace {

void EnsureConsoleForCli() {
  static bool console_ready = false;
  if (console_ready) {
    return;
  }

  if (!AttachConsole(ATTACH_PARENT_PROCESS)) {
    DWORD error = GetLastError();
    if (error != ERROR_ACCESS_DENIED) {
      AllocConsole();
    }
  }

  FILE* stream = nullptr;
  freopen_s(&stream, "CONOUT$", "w", stdout);
  freopen_s(&stream, "CONOUT$", "w", stderr);
  freopen_s(&stream, "CONIN$", "r", stdin);
  SetConsoleOutputCP(CP_UTF8);
  console_ready = true;
}

void PrintServiceCliUsage() {
  std::cout
      << "Odesk service management commands\n"
      << "  --service-install    Install the sibling odesk_service.exe\n"
      << "  --service-repair     Update the service path and restart it\n"
      << "  --service-uninstall  Remove the installed Windows service\n"
      << "  --service-start      Start the Windows service\n"
      << "  --service-stop       Stop the Windows service\n"
      << "  --service-sas        Ask the service to send Secure Attention "
         "Sequence\n"
      << "  --service-ping       Ping the service over named pipe IPC\n"
      << "  --service-status     Query service runtime status\n"
      << "  --service-help       Show this help\n";
  std::cout
      << "  --unattended-enable  Enable the shared device identity before login\n"
      << "  --unattended-disable Stop the machine host and disable boot "
         "startup\n"
      << "  --unattended-status  Show machine host status and connection "
         "credentials\n";
}

std::filesystem::path GetSiblingServiceExecutablePath() {
  return odesk::platform::SiblingExecutablePath(L"odesk_service.exe");
}

bool IsServiceCliCommand(const char* arg) {
  if (arg == nullptr) {
    return false;
  }

  return std::strcmp(arg, "--service-install") == 0 ||
         std::strcmp(arg, "--service-repair") == 0 ||
         std::strcmp(arg, "--unattended-enable") == 0 ||
         std::strcmp(arg, "--unattended-disable") == 0 ||
         std::strcmp(arg, "--unattended-status") == 0 ||
         std::strcmp(arg, "--purge-unattended-profile") == 0 ||
         std::strcmp(arg, "--purge-local-data") == 0 ||
         std::strcmp(arg, "--service-uninstall") == 0 ||
         std::strcmp(arg, "--service-start") == 0 ||
         std::strcmp(arg, "--service-stop") == 0 ||
         std::strcmp(arg, "--service-sas") == 0 ||
         std::strcmp(arg, "--service-ping") == 0 ||
         std::strcmp(arg, "--service-status") == 0 ||
         std::strcmp(arg, "--service-help") == 0;
}

void TryStartManagedWindowsService() {
  const auto service_path = GetSiblingServiceExecutablePath();
  const auto registration =
      odesk::QueryOdeskServiceRegistration(service_path.wstring());
  if (registration != odesk::ServiceRegistrationState::current) {
    // The optional portable service can be repaired from its existing prompt.
    // Never start a host belonging to a different copy on ordinary launch.
    return;
  }

#if ODESK_PORTABLE
  // A sibling input helper is fine. Do not restart a machine host that the
  // portable launch just stopped, even when its registration points here.
  bool unattended = false;
  if (!odesk::QueryUnattendedEnabled(unattended) || unattended ||
      odesk::SharedHostIdentity::GuiPresent()) return;
#endif
  if (odesk::SupportsServiceAutostart() && odesk::IsUnattendedEnabled() &&
      !odesk::IsSharedIdentityServiceConfigured()) {
    if (!odesk::RepairOdeskService(service_path.wstring()))
      odesk::get_logger()->warn("Could not prepare the service for shared-identity migration");
    return;
  }
  odesk::StartOdeskService();
}

int HandleServiceCliCommand(const std::string& command) {
  EnsureConsoleForCli();

  if (command == "--service-help") {
    PrintServiceCliUsage();
    return 0;
  }

  if (command.rfind("--unattended-", 0) == 0) {
    if (!odesk::IsAdministratorProcess()) {
      std::cerr << "Run this command from an administrator terminal.\n";
      return 1;
    }
    if (command == "--unattended-status") {
      std::cout << odesk::ReadUnattendedStatus() << '\n';
      return 0;
    }
    const bool enabled = command == "--unattended-enable";
    std::string error;
    if (!odesk::SetServiceAutostart(enabled, error)) {
      std::cerr << error << '\n';
      return 1;
    }
    std::cout << (enabled
        ? "Unattended host enabled for boot startup with the GUI's device ID and password.\n"
        : "Unattended host disabled.\n");
    return 0;
  }

  if (command == "--service-repair") {
    std::filesystem::path service_path = GetSiblingServiceExecutablePath();
    if (service_path.empty()) {
      std::cerr << "Failed to locate odesk_service.exe" << std::endl;
      return 1;
    }
    if (!std::filesystem::exists(service_path)) {
      std::cerr << "Service binary not found: " << service_path.string()
                << std::endl;
      return 1;
    }

    const bool success = odesk::RepairOdeskService(service_path.wstring());
    std::cout << (success ? "install ok" : "install failed") << std::endl;
    return success ? 0 : 1;
  }

  if (command == "--service-uninstall") {
    bool success = odesk::UninstallOdeskService();
    std::cout << (success ? "uninstall ok" : "uninstall failed") << std::endl;
    return success ? 0 : 1;
  }

  if (command == "--service-start") {
    bool success = odesk::StartOdeskService();
    std::cout << (success ? "start ok" : "start failed") << std::endl;
    return success ? 0 : 1;
  }

  if (command == "--service-stop") {
    bool success = odesk::StopOdeskService();
    std::cout << (success ? "stop ok" : "stop failed") << std::endl;
    return success ? 0 : 1;
  }

  if (command == "--service-sas") {
    std::cout << odesk::QueryOdeskService("sas") << std::endl;
    return 0;
  }

  if (command == "--service-ping") {
    std::cout << odesk::QueryOdeskService("ping") << std::endl;
    return 0;
  }

  if (command == "--service-status") {
    std::cout << odesk::QueryOdeskService("status") << std::endl;
    return 0;
  }

  PrintServiceCliUsage();
  return 1;
}

}  // namespace
#endif

static bool HasArgument(int argc, char* argv[], const char* argument) {
  for (int i = 1; i < argc; ++i) {
    if (std::strcmp(argv[i], argument) == 0) return true;
  }
  return false;
}

#if defined(_WIN32) && ODESK_PORTABLE
namespace {
using odesk::portable_host::Decision;
using odesk::portable_host::Service;

struct ServiceSnapshot {
  Service state = Service::unknown;
  DWORD pid = 0;
};

ServiceSnapshot InspectHostService() {
  SC_HANDLE manager = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
  if (!manager) return {};
  SC_HANDLE service = OpenServiceW(manager, odesk::kOdeskServiceName, SERVICE_QUERY_STATUS);
  const auto error = service ? ERROR_SUCCESS : GetLastError();
  CloseServiceHandle(manager);
  if (!service) return {error == ERROR_SERVICE_DOES_NOT_EXIST ? Service::missing : Service::unknown};
  SERVICE_STATUS_PROCESS status{};
  DWORD needed = 0;
  const bool queried = QueryServiceStatusEx(service, SC_STATUS_PROCESS_INFO,
      reinterpret_cast<LPBYTE>(&status), sizeof(status), &needed) != FALSE;
  CloseServiceHandle(service);
  if (!queried) return {};
  if (status.dwCurrentState == SERVICE_STOPPED) return {Service::stopped};
  if (status.dwCurrentState == SERVICE_STOP_PENDING) return {Service::stopping};

  // The portable input helper uses the same service name. It does not
  // independently register a device when machine hosting is disabled.
  bool sibling = false, unattended = false;
  odesk::QueryOdeskServiceRegistration(GetSiblingServiceExecutablePath().wstring(),
                                       nullptr, nullptr, &sibling);
  if (sibling && odesk::QueryUnattendedEnabled(unattended) && !unattended &&
      !odesk::SharedHostIdentity::GuiPresent()) return {Service::helper};
  return {Service::active, status.dwProcessId};
}

ServiceSnapshot WaitForHostStop() {
  auto snapshot = InspectHostService();
  const auto until = GetTickCount64() + 5000;
  while (snapshot.state == Service::stopping && GetTickCount64() < until) {
    Sleep(100);
    snapshot = InspectHostService();
  }
  return snapshot;
}

bool StopConfirmedHost(DWORD pid) {
  odesk::platform::SingleInstanceGuard command;
  std::string error;
  if (command.TryAcquire(odesk::platform::InstanceRole::kServiceCli, error) !=
      odesk::platform::InstanceResult::kAcquired) return false;
  const auto current = WaitForHostStop();
  if (current.state == Service::stopped || current.state == Service::missing) return true;
  // A different service may have started while the confirmation was open.
  if (current.state != Service::active || !pid || current.pid != pid) return false;
  if (!odesk::StopOdeskService(20000, pid)) return false;
  const auto after = InspectHostService().state;
  return after == Service::stopped || after == Service::missing;
}

bool ResolveInstalledHostConflict(bool interactive, std::shared_ptr<void>& reservation) {
  const bool coexist = odesk::portable_host::AllowMultiple(std::getenv("ODESK_ALLOW_MULTI_HOST"));
  odesk::portable_host::watch_service = false;
  if (coexist) return true;
  const auto snapshot = WaitForHostStop();
  const auto decision = odesk::portable_host::Decide(snapshot.state, interactive);
  if (decision == Decision::exit) return false;
  if (decision == Decision::wait || decision == Decision::warn) {
    if (interactive)
      MessageBoxW(nullptr,
          L"无法确认 Odesk 服务已经停止。请稍后重试，或使用安装版。\n\n"
          L"Cannot confirm the Odesk service has stopped. Retry later or use the installed version.",
          L"Odesk", MB_OK | MB_ICONWARNING | MB_SETFOREGROUND);
    return false;
  }
  if (decision == Decision::ask) {
    const int choice = MessageBoxW(nullptr,
        L"本机的 Odesk 服务正在运行。继续启动便携版可能产生两个设备号。\n\n"
        L"“是”  停止服务并启动便携版，这会中断服务上的远程会话。\n"
        L"“否”  允许本次同时运行，仅用于对比测试。\n"
        L"“取消”  退出便携版，保留现有服务。\n\n"
        L"Yes stops the service and disconnects its sessions. No runs both for testing. "
        L"Cancel keeps the service and exits the portable app.",
        L"Odesk", MB_YESNOCANCEL | MB_DEFBUTTON3 | MB_ICONWARNING | MB_SETFOREGROUND);
    if (choice == IDNO) return true;
    if (choice != IDYES) return false;
    if (!StopConfirmedHost(snapshot.pid)) {
      MessageBoxW(nullptr,
          L"服务状态已变化或无法停止。请检查管理员权限，或改用安装版。\n\n"
          L"The service changed or could not be stopped. Check administrator access.",
          L"Odesk", MB_OK | MB_ICONERROR | MB_SETFOREGROUND);
      return false;
    }
  }
  if (snapshot.state != Service::missing && snapshot.state != Service::helper &&
      odesk::IsAdministratorProcess() && odesk::SharedHostIdentity::Configured()) {
    reservation = odesk::SharedHostIdentity::ReservePortableHost();
    if (!reservation && interactive)
      MessageBoxW(nullptr,
          L"无法独占宿主，便携版已取消启动。\n\nCould not reserve exclusive host ownership.",
          L"Odesk", MB_OK | MB_ICONWARNING | MB_SETFOREGROUND);
    if (!reservation) return false;
  }
  odesk::portable_host::watch_service =
      odesk::portable_host::NeedsServiceWatch(!!reservation, coexist);
  return true;
}
}  // namespace
#endif

static odesk::platform::InstanceResult AcquireInstance(
    odesk::platform::SingleInstanceGuard& guard,
    odesk::platform::InstanceRole role) {
  std::string error;
  const auto result = guard.TryAcquire(role, error);
  if (result == odesk::platform::InstanceResult::kAlreadyRunning) {
    std::cerr << "Odesk is already running for this user.\n";
  } else if (result == odesk::platform::InstanceResult::kError) {
    std::cerr << "Odesk cannot start: " << error << '\n';
  }
  return result;
}

static int ExitForExistingInstance(
    odesk::platform::InstanceResult result, bool interactive_launch) {
  if (interactive_launch &&
      result == odesk::platform::InstanceResult::kAlreadyRunning) {
    std::string error;
    if (!odesk::platform::RequestInstanceActivation(error)) {
      std::cerr << error << '\n';
#ifdef _WIN32
      MessageBoxW(nullptr,
                  L"Odesk is already running, but its window could not be "
                  L"activated.\n\nIt may still be starting or be running in "
                  L"another Windows session. Please check the system tray.",
                  L"Odesk", MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND);
#endif
    }
  }
  return result == odesk::platform::InstanceResult::kAlreadyRunning ? 0 : 1;
}

static int RunApplication(int argc, char* argv[], bool login_launch) {
  // The instance guards are held before any configuration or logger is opened.
  auto path_manager = std::make_unique<odesk::PathManager>("Odesk");
  odesk::InitLogger(path_manager->GetLogPath());

  // The first configuration save runs before the GUI creates its cache.
  const auto cache_path = path_manager->GetCachePath();
  path_manager->CreateDirectories(cache_path);

#ifdef _WIN32
  odesk::get_logger()->info(
      "Odesk executable: {}",
      std::filesystem::path(odesk::platform::CurrentExecutablePath()).u8string());
#endif

  if (HasArgument(argc, argv, "--child")) {
    // Compatibility with a supervisor from an older, still-running build.
    odesk::Render render;
    return render.Run(login_launch);
  }

#ifdef _WIN32
  TryStartManagedWindowsService();
#endif

  // Keep the startup configuration: loading it also repairs invalid settings.
  auto config = std::make_unique<odesk::ConfigCenter>(cache_path / "config.ini");
  bool enable_daemon = config->IsEnableDaemon();
#if defined(__APPLE__) || (defined(__linux__) && !defined(__OHOS__))
  if (!config->MigrateAutostart()) {
    odesk::get_logger()->warn(
        "Could not migrate the legacy autostart entry");
  }
#endif

#ifdef __linux__
  // The headless supervisor owns the display and application lifetime. A
  // detached daemon would outlive its display; systemd can restart the whole
  // session instead.
  if (std::getenv("ODESK_HEADLESS_ACTIVE") ||
      odesk::HeadlessConsole::Instance().active()) enable_daemon = false;

  auto& runtime_daemon = odesk::platform::LinuxRuntimeDaemon::Instance();
  runtime_daemon.Initialize(
      argc, argv, !std::getenv("ODESK_HEADLESS_ACTIVE") &&
                      !odesk::HeadlessConsole::Instance().active());
#elif defined(_WIN32)
  auto& runtime_daemon = odesk::platform::WindowsRuntimeDaemon::Instance();
  runtime_daemon.Initialize();
#elif defined(__APPLE__)
  auto& runtime_daemon = odesk::platform::MacRuntimeDaemon::Instance();
  runtime_daemon.Initialize(argc, argv);
#endif
#if defined(__linux__) || defined(_WIN32) || defined(__APPLE__)
  std::string daemon_error;
  if (!runtime_daemon.SetEnabled(enable_daemon, daemon_error)) {
    odesk::get_logger()->warn("Could not start daemon: {}", daemon_error);
  }
#endif
  odesk::Render render(std::move(config));
  const int result = render.Run(login_launch);
#if defined(__linux__) || defined(_WIN32) || defined(__APPLE__)
  runtime_daemon.Shutdown(result != 0);
#endif
  return result;
}

int main(int argc, char* argv[]) {
#ifdef __linux__
  const bool login_host = HasArgument(argc, argv, "--x11-login");
  if (login_host && argc != 2) return 2;
  if (argc == 2 && std::strcmp(argv[1], "--x11-login-eligible") == 0) {
    odesk::PathManager paths("Odesk");
    std::error_code error;
    return getuid() && odesk::platform::InstalledLoginAutostart() &&
        std::filesystem::is_regular_file(paths.GetCachePath() / "config.ini", error) ? 0 : 1;
  }
  if (argc == 2 && std::strcmp(argv[1], "--x11-login-profile") == 0) {
    if (!odesk::X11Greeter::AuthorizedPeer(STDIN_FILENO)) return 1;
    odesk::Render render;
    return render.ServeX11LoginProfile();
  }
#endif
#ifdef _WIN32
  if (argc > 1 && std::strcmp(argv[1], "--windows-privacy-display-guard") == 0) {
    odesk::PathManager paths("Odesk");
    odesk::InitLogger(paths.GetLogPath(), "odesk-display-guard");
    return odesk::RunWindowsPrivacyDisplayGuard(argc, argv);
  }
#endif
#ifdef __APPLE__
  if (argc == 2 && std::strcmp(argv[1], "--mac-privacy-display-guard") == 0) {
    odesk::PathManager paths("Odesk");
    odesk::InitLogger(paths.GetLogPath(), "odesk-display-guard");
    return odesk::RunMacPrivacyDisplayGuard();
  }
#endif
#if defined(__APPLE__) || (defined(__linux__) && !defined(__OHOS__))
  if (argc == 2 && std::strcmp(argv[1], "--autostart-migrate") == 0) {
    odesk::PathManager paths("Odesk");
    const auto config = paths.GetCachePath() / "config.ini";
    std::error_code error;
    if (!std::filesystem::exists(config, error))
      return !error && odesk::platform::MigrateLegacyAutostart("Odesk") ? 0 : 1;
    odesk::platform::SingleInstanceGuard client;
    std::string reason;
    const auto acquired = client.TryAcquire(odesk::platform::InstanceRole::kClient, reason);
    if (acquired == odesk::platform::InstanceResult::kError) return 1;
    odesk::InitLogger(paths.GetLogPath(), "odesk-autostart-cli");
    return odesk::ConfigCenter::MigrateAutostartFromFile(
        config.string(), acquired == odesk::platform::InstanceResult::kAlreadyRunning) ? 0 : 1;
  }
#endif
#ifdef __APPLE__
  if (argc >= 2 &&
      std::strcmp(argv[1], odesk::platform::kMacDaemonArgument) == 0) {
    return odesk::platform::RunMacRuntimeDaemon(argc, argv);
  }
#endif
#ifdef _WIN32
  if (argc >= 2 &&
      std::strcmp(argv[1], odesk::platform::kWindowsDaemonArgument) == 0) {
    return odesk::platform::RunWindowsRuntimeDaemon();
  }
  // Apply in every GUI process, including legacy --child launches. The watcher
  // keeps the default shutdown priority so it ends before this remote host.
  const DWORD shutdown_error = odesk::ConfigureWindowsShutdownOrder(
      odesk::WindowsShutdownRole::host);
  if (shutdown_error != ERROR_SUCCESS) {
    std::cerr << "Could not configure Windows host shutdown order, error="
              << shutdown_error << '\n';
  }
#endif
#ifdef __linux__
  // Run before GUI, configuration, logging or display initialization.
  if (argc >= 2 &&
      std::strcmp(argv[1], odesk::platform::kLinuxDaemonArgument) == 0) {
    return odesk::platform::RunLinuxRuntimeDaemon(argc, argv);
  }
  if (argc == 2 &&
      std::strcmp(argv[1], odesk::kLinuxPrivacyGuardArgument) == 0) {
    return odesk::RunLinuxPrivacyGuard();
  }
  auto& console = odesk::HeadlessConsole::Instance();
  if (argc == 2 && std::strcmp(argv[1], "--headless-help") == 0) {
    odesk::PathManager paths("Odesk");
    CSimpleIniA config;
    config.SetUnicode(true);
    config.LoadFile((paths.GetCachePath() / "config.ini").string().c_str());
    const auto language = config.GetLongValue(
        "Settings", "language", odesk::ConfigCenter::kSystemLanguageSetting);
    console.SetLanguage(static_cast<int>(odesk::ConfigCenter::LanguageFromSetting(language)));
    std::cout << console.Text("console_cli_help");
    return 0;
  }
#endif
#ifdef _WIN32
  if (argc > 1 && std::strcmp(argv[1], "--unattended-host") == 0) {
    // Internal service entry point: never elevate an ordinary invocation into
    // a SYSTEM host, and never open the GUI or the per-user daemon here.
    if (argc != 4 || !odesk::IsLocalSystemProcess() ||
        !odesk::RepairUnattendedDirectory(false) ||
        (!odesk::IsUnattendedEnabled() &&
         !odesk::SharedHostIdentity::GuiPresent()))
      return 1;
    const std::string name(argv[2]);
    if (name.rfind("Global\\OdeskUnattendedStop-", 0) != 0) return 1;
    const std::wstring wide_name(name.begin(), name.end());
    HANDLE stop = OpenEventW(SYNCHRONIZE, FALSE, wide_name.c_str());
    if (!stop) return 1;
    const std::string lifetime_name(argv[3]);
    odesk::ServiceLifetimeWatcher lifetime;
    if (!lifetime.Start(
            std::wstring(lifetime_name.begin(), lifetime_name.end()))) {
      CloseHandle(stop);
      return 1;
    }
    // Runtime members can log during construction. Select the protected host
    // log before constructing Render, not after its logger has already opened.
    const auto log_directory = odesk::UnattendedLogPath();
    if (log_directory.empty()) {
      CloseHandle(stop);
      return 1;
    }
    odesk::InitLogger(log_directory);
    odesk::UnattendedPower power(wide_name);
    odesk::Render render;
    const int result = render.RunUnattended(stop, power);
    CloseHandle(stop);
    return result;
  }
  // Installer maintenance must not start the GUI or the process supervisor.
  if (argc == 2 && (std::strcmp(argv[1], "--install-display-driver") == 0 ||
                    std::strcmp(argv[1], "--install-audio-driver") == 0)) {
    if (!odesk::IsAdministratorProcess()) return ERROR_ELEVATION_REQUIRED;
    odesk::PathManager paths("Odesk");
    odesk::InitLogger(paths.GetLogPath(), "odesk-driver-setup");
    if (std::strcmp(argv[1], "--install-audio-driver") == 0)
      return static_cast<int>(odesk::InstallVbCableDriver());
    std::string error;
    const auto result = odesk::InstallUsbmmiddDriver(odesk::LocateUsbmmiddPackage(), &error);
    if (!error.empty()) odesk::get_logger()->warn("Virtual display driver setup: {}", error);
    return static_cast<int>(result);
  }
  if (argc == 2 && (std::strcmp(argv[1], "--autostart-migrate") == 0 ||
                    std::strcmp(argv[1], "--autostart-uninstall") == 0)) {
    odesk::PathManager paths("Odesk");
    odesk::InitLogger(paths.GetLogPath(),
                          "odesk-autostart-cli");
    std::string migration_error;
    const bool success =
        std::strcmp(argv[1], "--autostart-migrate") == 0
            ? odesk::MigrateServiceAutostart(false, migration_error)
            : odesk::platform::RemoveInstalledAutostart("Odesk");
    return success ? 0 : 1;
  }
  if (argc == 2 &&
      std::strcmp(argv[1], odesk::kSlintRendererProbeArgument) == 0) {
    return odesk::RunSlintRendererProbe();
  }
  if (argc > 1 && IsServiceCliCommand(argv[1])) {
    EnsureConsoleForCli();
    if (std::strcmp(argv[1], "--service-install") == 0) {
      return odesk::RunServiceInstallCommand(GetSiblingServiceExecutablePath().wstring());
    }
    const bool purge_local_data = std::strcmp(argv[1], "--purge-local-data") == 0;
    if (purge_local_data || std::strcmp(argv[1], "--purge-unattended-profile") == 0) {
      return odesk::RunServicePurgeCommand(purge_local_data);
    }
    odesk::platform::SingleInstanceGuard cli_instance;
    // Unattended changes acquire this lease in the shared GUI/CLI entry point.
    const bool unattended_change = std::strcmp(argv[1], "--unattended-enable") == 0 ||
        std::strcmp(argv[1], "--unattended-disable") == 0;
    if (!unattended_change &&
        AcquireInstance(cli_instance, odesk::platform::InstanceRole::kServiceCli) !=
            odesk::platform::InstanceResult::kAcquired) return 1;
    odesk::PathManager paths("Odesk");
    odesk::InitLogger(paths.GetLogPath(), "odesk-service-cli");
    return HandleServiceCliCommand(argv[1]);
  }
#endif

#ifdef __linux__
  // Wait before taking the per-user lease so the administrator can provision
  // the login identity with the ordinary device CLI while a desktop is active.
  odesk::X11Greeter greeter;
  if (login_host && !greeter.Wait()) return 1;
#endif
  using odesk::platform::InstanceResult;
#if ODESK_HAS_UPDATER
  // Installer CLI commands above stay available during maintenance. Ordinary
  // launches (including daemon restarts) must not reopen the installation.
  try {
    if (odesk::updater::MaintenanceActive(odesk::updater::ExecutablePath()))
      return 0;
  } catch (const std::exception& error) {
    std::cerr << "Cannot check update maintenance: " << error.what() << '\n';
    return 1;
  }
#endif
  using odesk::platform::InstanceRole;
  odesk::platform::SingleInstanceGuard launcher_instance;
  odesk::platform::SingleInstanceGuard client_instance;
  const bool login_launch = HasArgument(argc, argv, "--autostart");
  const bool child = HasArgument(argc, argv, "--child");
  if (!child) {
    const auto result = AcquireInstance(launcher_instance, InstanceRole::kLauncher);
    if (result != InstanceResult::kAcquired)
      return ExitForExistingInstance(result, !login_launch);
  }
  const auto result = AcquireInstance(client_instance, InstanceRole::kClient);
  if (result != InstanceResult::kAcquired)
    return ExitForExistingInstance(result, !child && !login_launch);

#if defined(_WIN32) && ODESK_PORTABLE
  std::shared_ptr<void> portable_reservation;
  const bool interactive = !login_launch && !child;
  if (!ResolveInstalledHostConflict(interactive, portable_reservation))
    return interactive ? 1 : 0;
#endif

#ifdef __linux__
  if (login_host) {
    odesk::Render render;
    return render.RunX11Login(greeter);
  }
  const int exit_code = odesk::RunWithLinuxDisplay(
      argc, argv, [&] { return RunApplication(argc, argv, login_launch); }, [&] {
        odesk::PathManager paths("Odesk");
        if (console.Enable(paths.GetLogPath(), paths.GetCachePath() / "config.ini")) return true;
        std::cerr << "无法初始化日志或控制台，启动失败。\n";
        return false;
      });
  if (console.active()) {
    console.Notify(exit_code == 0 ? console.Text("console_exited")
        : console.Text("console_stopped") + " " + std::to_string(exit_code) +
          "; " + console.Text("console_log_file") + ": " + console.diagnostic_path());
  }
  return exit_code;
#elif defined(_WIN32)
  try {
    return RunApplication(argc, argv, login_launch);
  } catch (const std::exception& error) {
    odesk::platform::WindowsRuntimeDaemon::Instance().Shutdown(false);
    std::string message = "Odesk could not continue.\n\n";
    message += error.what();
    if (const auto* system = dynamic_cast<const std::system_error*>(&error)) {
      message += " (" + std::string(system->code().category().name()) + " " +
                 std::to_string(system->code().value()) + ")";
    }
    try {
      odesk::get_logger()->error("{}", message);
    } catch (const std::exception&) {
      // The failure itself may have prevented the file logger from opening.
      std::cerr << message << '\n';
    }
    MessageBoxA(nullptr, message.c_str(), "Odesk", MB_OK | MB_ICONERROR | MB_SETFOREGROUND);
    return 1;
  }
#else
  return RunApplication(argc, argv, login_launch);
#endif
}
