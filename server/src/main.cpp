/*
 * @Author: DI JUNKUN
 * @Date: 2025-09-08
 * Copyright (c) 2025 by DI JUNKUN, All Rights Reserved.
 */

#ifndef _MAIN_H_
#define _MAIN_H_

#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <stdexcept>
#include <string>

#include "log/log.h"
#include "signal_server.h"

#ifdef _WIN32
#include <windows.h>
#include <filesystem>
#include <system_error>
#endif

namespace {

uint16_t ParsePort(const std::string& port) {
  size_t parsed_len = 0;
  int value = 0;

  try {
    value = std::stoi(port, &parsed_len);
  } catch (const std::exception&) {
    throw std::invalid_argument("Invalid port: " + port);
  }

  if (parsed_len != port.size() || value < 1 || value > 65535) {
    throw std::out_of_range("Port must be an integer in range 1-65535: " +
                            port);
  }

  return static_cast<uint16_t>(value);
}

}  // namespace

int main(int argc, char* argv[]) {
  std::string port = "9090";
#ifdef _WIN32
  std::string log_dir = "logs";
  std::string certs_dir = "certs";
  std::string db_path = "db/odesk-server.db";
#else
  std::string log_dir = "/var/log/odesk";
  std::string certs_dir = "/var/lib/odesk/certs";
  std::string db_path = "/var/lib/odesk/db/odesk-server.db";
#endif

  if (argc > 1) {
    port = argv[1];
  }

  // Deployment paths can be overridden without rebuilding the container image.
  if (const char* value = std::getenv("ODESK_LOG_DIR"); value && *value) {
    log_dir = value;
  }
  if (const char* value = std::getenv("ODESK_CERTS_DIR"); value && *value) {
    certs_dir = value;
  }
  if (const char* value = std::getenv("ODESK_DB_PATH"); value && *value) {
    db_path = value;
  }

  try {
#ifdef _WIN32
    // Keep library paths relative (and ASCII) even in a Unicode install path.
    std::wstring executable(32768, L'\0');
    const DWORD length = GetModuleFileNameW(nullptr, executable.data(),
                                            static_cast<DWORD>(executable.size()));
    if (!length || length == executable.size())
      throw std::system_error(GetLastError(), std::system_category(),
                              "Locate odesk_server.exe");
    executable.resize(length);
    std::filesystem::current_path(std::filesystem::path(executable).parent_path());
#endif
    InitLogger(log_dir);
    SignalServer s(ParsePort(port), certs_dir, db_path);
    s.Run();
  } catch (std::exception& e) {
    std::cerr << "Fatal error: " << e.what() << std::endl;
    try {
      LOG_ERROR("Fatal error: {}", e.what());
    } catch (...) {
      // The logger itself may have failed to initialize its required file.
    }
    return 1;
  } catch (...) {
    std::cerr << "Unknown fatal error occurred" << std::endl;
    try {
      LOG_ERROR("Unknown fatal error occurred");
    } catch (...) {
    }
    return 1;
  }

  return 0;
}

#endif
