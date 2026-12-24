/*
 * @Author: DI JUNKUN
 * @Date: 2026-12-15
 * Copyright (c) 2026 by DI JUNKUN, All Rights Reserved.
 */

#include <windows.h>
#include <objbase.h>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
namespace fs = std::filesystem;

// Shared with NSIS. File replacement finishes before service registration.
constexpr int kInstallFailed = 43;
constexpr int kRestoreFailed = 44;
// Antivirus scanners can briefly lock freshly written binaries; retry longer
// than a plain explorer-style quick retry so updates survive those scans.
constexpr DWORD kPreflightTimeoutMs = 15000;
constexpr DWORD kMoveTimeoutMs = 5000;
constexpr DWORD kRestoreTimeoutMs = 10000;

struct File {
  fs::path source, target, staged, backup;
  bool existed = false;
  bool saved = false;
  bool installed = false;
};

bool Retryable(DWORD error) {
  return error == ERROR_SHARING_VIOLATION || error == ERROR_LOCK_VIOLATION ||
         error == ERROR_ACCESS_DENIED;
}

// Persist installer diagnostics for field failures. The installer runs
// elevated, so ProgramData is writable even when the invoking user is not.
void Log(const std::wstring& message) {
  SYSTEMTIME now{};
  GetLocalTime(&now);
  wchar_t stamp[32]{};
  swprintf_s(stamp, L"%04u-%02u-%02u %02u:%02u:%02u", now.wYear, now.wMonth,
             now.wDay, now.wHour, now.wMinute, now.wSecond);
  std::wostringstream line;
  line << stamp << L" [pid " << GetCurrentProcessId() << L"] " << message << L'\n';
  const std::wstring text = line.str();
  std::wcerr << text;
  std::error_code ec;
  const fs::path dir = fs::path(L"C:\\ProgramData") / L"Odesk" / L"logs";
  fs::create_directories(dir, ec);
  if (!ec) {
    std::wofstream out(dir / L"odesk-install.log", std::ios::app);
    if (out) {
      out << text;
      return;
    }
  }
  const fs::path temp = fs::temp_directory_path(ec);
  if (!ec) {
    std::wofstream out(temp / L"odesk-install.log", std::ios::app);
    out << text;
  }
}

bool Report(const wchar_t* operation, const fs::path& file, DWORD error) {
  std::wostringstream message;
  message << operation << L" " << file.wstring() << L" (Win32 " << error << L")";
  Log(message.str());
  return false;
}

// Check for open handles as well as mapped executables. Windows may allow
// renaming a running image even though it cannot be opened for writing.
bool Preflight(std::vector<File>& files) {
  const auto deadline = GetTickCount64() + kPreflightTimeoutMs;
  for (auto& file : files) {
    for (;;) {
      const HANDLE handle = CreateFileW(file.target.c_str(), GENERIC_WRITE | DELETE,
          0, nullptr, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
      if (handle != INVALID_HANDLE_VALUE) {
        CloseHandle(handle);
        file.existed = true;
        break;
      }
      const DWORD error = GetLastError();
      if (error == ERROR_FILE_NOT_FOUND) break;
      if (!Retryable(error) || GetTickCount64() >= deadline)
        return Report(L"Cannot replace", file.target, error);
      Sleep(100);
    }
  }
  return true;
}

bool Move(const fs::path& from, const fs::path& to,
          DWORD timeout_ms = kMoveTimeoutMs) {
  // Never overwrite a file that appeared after preflight.
  const auto deadline = GetTickCount64() + timeout_ms;
  for (;;) {
    if (MoveFileW(from.c_str(), to.c_str())) return true;
    const DWORD error = GetLastError();
    if (!Retryable(error) || GetTickCount64() >= deadline)
      return Report(L"Cannot move", from, error);
    Sleep(100);
  }
}

bool Replace(std::vector<File>& files) {
  // Take the GUI out of circulation first. Do not publish any new binary
  // until all originals have been saved, then publish the GUI last.
  for (auto& file : files) {
    if (!file.existed) continue;
    if (!Move(file.target, file.backup)) return false;
    file.saved = true;
  }
  for (auto it = files.rbegin(); it != files.rend(); ++it) {
    if (!Move(it->staged, it->target)) return false;
    it->installed = true;
  }
  return true;
}

bool Restore(std::vector<File>& files, DWORD timeout_ms) {
  bool restored = true;
  for (auto& file : files) {
    if (!file.installed) continue;
    if (Move(file.target, file.staged, timeout_ms)) file.installed = false;
    else restored = false;
  }
  for (size_t index = files.size(); index-- > 0;) {
    // Leave the old GUI in the backup if a dependency could not be restored.
    if (!restored && index == 0) {
      Log(L"Restore skipped GUI because a dependency could not be restored");
      break;
    }
    auto& file = files[index];
    if (!file.saved || file.installed) continue;
    if (Move(file.backup, file.target, timeout_ms)) file.saved = false;
    else restored = false;
  }
  return restored;
}

int Install(const fs::path& payload, const fs::path& root) {
  Log(L"Install start: root=" + root.wstring() + L" payload=" + payload.wstring());
  const auto microphone = payload / L"VBCABLE_Driver_Pack46.zip";
  if (!fs::is_regular_file(microphone) || !fs::file_size(microphone)) {
    Log(L"Missing or empty VB-CABLE driver archive");
    return kInstallFailed;
  }
  GUID id{};
  wchar_t uuid[40]{};
  if (FAILED(CoCreateGuid(&id)) || !StringFromGUID2(id, uuid, 40)) {
    Log(L"Cannot create update working directory id");
    return kInstallFailed;
  }
  const auto work = root / (std::wstring(L".odesk-update-") + uuid);
  std::vector<File> files;
  for (const auto& entry : fs::recursive_directory_iterator(payload)) {
    const auto relative = entry.path().lexically_relative(payload);
    const auto target = root / relative;
    if (entry.is_directory()) {
      fs::create_directory(target);
      if (GetFileAttributesW(target.c_str()) & FILE_ATTRIBUTE_REPARSE_POINT)
        throw std::runtime_error("Invalid installation subdirectory");
      continue;
    }
    const auto index = std::to_wstring(files.size());
    files.push_back({entry.path(), target, work / (index + L".new"),
                     work / (relative.filename().wstring() + L"." + index + L".old")});
  }
  const auto gui = std::find_if(files.begin(), files.end(), [&](const File& file) {
    return file.target == root / L"Odesk.exe";
  });
  if (gui == files.end() || !fs::is_regular_file(payload / L"slint_cpp.dll"))
    throw std::runtime_error("Incomplete application payload");
  std::iter_swap(files.begin(), gui);

  // NSIS may be running from a different volume. Finish copying all bytes
  // before touching any existing file. Only same-volume renames follow.
  if (!fs::create_directory(work)) {
    Report(L"Cannot create working directory", work, GetLastError());
    return kInstallFailed;
  }
  int result = 0;
  for (const auto& file : files) {
    const auto deadline = GetTickCount64() + kMoveTimeoutMs;
    while (!CopyFileW(file.source.c_str(), file.staged.c_str(), TRUE)) {
      const DWORD error = GetLastError();
      if (Retryable(error) && GetTickCount64() < deadline) {
        Sleep(100);
        continue;
      }
      Report(L"Cannot stage", file.target, error);
      result = kInstallFailed;
      break;
    }
    if (result) break;
  }
  if (!result && !Preflight(files)) result = kInstallFailed;
  if (!result) {
    // Once a rename has begun, an unexpected exception must never be
    // reported as a safe preflight failure. Keep recovery files on disk.
    try {
      if (!Replace(files)) {
        Log(L"Replacement failed, restoring originals from " + work.wstring());
        // Restore unlocked dependencies first. The second sweep only
        // touches outstanding files. Publish the old GUI last.
        if (!Restore(files, 0) && !Restore(files, kRestoreTimeoutMs)) {
          Log(L"Restore failed, recovery files: " + work.wstring());
          return kRestoreFailed;
        }
        result = kInstallFailed;
      }
    } catch (...) {
      return kRestoreFailed;
    }
  }
  for (const auto& file : files) {
    if (file.saved && !result) DeleteFileW(file.backup.c_str());
    if (result) DeleteFileW(file.staged.c_str());
  }
  if (!RemoveDirectoryW(work.c_str())) Report(L"Cannot clean up", work, GetLastError());
  Log(L"Install finished: code=" + std::to_wstring(result) +
      L" files=" + std::to_wstring(files.size()));
  return result;
}
}  // namespace

int wmain(int argc, wchar_t** argv) {
  try {
    if (argc != 2 || !fs::path(argv[1]).is_absolute()) return kInstallFailed;
    return Install(fs::path(argv[0]).parent_path() / L"payload", argv[1]);
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return kInstallFailed;
  }
}
