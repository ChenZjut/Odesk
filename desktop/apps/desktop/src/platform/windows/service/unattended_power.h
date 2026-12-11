/*
 * @Author: DI JUNKUN
 * @Date: 2026-12-08
 * Copyright (c) 2026 by DI JUNKUN, All Rights Reserved.
 */

#ifndef _UNATTENDED_POWER_H_
#define _UNATTENDED_POWER_H_

#include <Windows.h>
#include <powrprof.h>

#include <mutex>
#include <string>

#include "rd_log.h"

namespace odesk {

// 在交互式主机进程内订阅电源事件：现代待机会挂起本进程，而 session 0 的
// 服务仍有机会运行看门狗。通过事件名与服务侧协调挂起与恢复。
class UnattendedPower {
 public:
  explicit UnattendedPower(const std::wstring& stop_event_name) {
    // 旧版服务可能不提供这两个事件，任一缺失都按可选处理。
    heartbeat_ = OpenEventW(EVENT_MODIFY_STATE, FALSE,
                            (stop_event_name + L".heartbeat").c_str());
    suspended_ = OpenEventW(EVENT_MODIFY_STATE, FALSE,
                            (stop_event_name + L".suspended").c_str());
    const DWORD error = PowerRegisterSuspendResumeNotification(
        DEVICE_NOTIFY_CALLBACK, &subscription_, &registration_);
    if (error != ERROR_SUCCESS) {
      registration_ = nullptr;
      LOG_WARN("Cannot subscribe to unattended host power events: error={}", error);
    }
  }

  ~UnattendedPower() {
    if (registration_) PowerUnregisterSuspendResumeNotification(registration_);
    if (suspended_) CloseHandle(suspended_);
    if (heartbeat_) CloseHandle(heartbeat_);
  }

  UnattendedPower(const UnattendedPower&) = delete;
  UnattendedPower& operator=(const UnattendedPower&) = delete;

  void SignalHeartbeat() {
    if (heartbeat_) SetEvent(heartbeat_);
  }

  // 主循环每次迭代调用一次：返回 true 表示刚从待机恢复，需要重新探测信令。
  bool ConsumeResume() {
    std::lock_guard<std::mutex> lock(mutex_);
    if (state_ != State::resumed) return false;
    state_ = State::running;
    return true;
  }

 private:
  enum class State { running, suspended, resumed };

  static ULONG CALLBACK OnPowerEvent(void* context, ULONG type, void*) {
    auto& host = *static_cast<UnattendedPower*>(context);
    std::lock_guard<std::mutex> lock(host.mutex_);
    if (type == PBT_APMSUSPEND) {
      if (host.suspended_) SetEvent(host.suspended_);
      host.state_ = State::suspended;
    } else if (type == PBT_APMRESUMEAUTOMATIC ||
               (type == PBT_APMRESUMESUSPEND && host.state_ == State::suspended)) {
      if (host.state_ == State::suspended) {
        // 即使监控线程在挂起与恢复之间没有运行，也要给主循环留一个正常
        // 看门狗窗口；重复唤醒不会额外延长时间。
        host.SignalHeartbeat();
        if (host.suspended_) ResetEvent(host.suspended_);
      }
      // 自动唤醒可能与已观察到的挂起不配对，此时同样需要探测传输层。
      host.state_ = State::resumed;
    }
    return ERROR_SUCCESS;
  }

  HANDLE heartbeat_ = nullptr;
  HANDLE suspended_ = nullptr;
  std::mutex mutex_;
  State state_ = State::running;
  DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS subscription_{OnPowerEvent, this};
  HPOWERNOTIFY registration_ = nullptr;
};

}  // namespace odesk

#endif
