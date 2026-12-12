/*
 * @Author: DI JUNKUN
 * @Date: 2025-11-11
 * Copyright (c) 2025 by DI JUNKUN, All Rights Reserved.
 */

#ifndef _VERSION_CHECKER_H_
#define _VERSION_CHECKER_H_

#include <nlohmann/json_fwd.hpp>
#include <app_version.h>
#include <variant>
#include "network/https_proxy.h"

namespace odesk {

// Odesk 自有：版本清单服务换到自有域名，域名就绪前地址留空。
inline constexpr char kUpdateServerHost[] = "version.odesk.online";
enum class UpdateCheckError { Failed, CertificateVerification };
using UpdateCheckResult = std::variant<UpdateCheckError, VersionInfo>;

std::optional<VersionInfo> ParseVersionInfo(const nlohmann::json& json);
UpdateCheckResult CheckUpdate();
UpdateCheckResult CheckUpdateViaProxy(const HttpProxyRoute& proxy);
// 版本服务与下载域名尚未就绪时返回 false，界面据此隐藏更新入口。
bool UpdateServiceAvailable();

}  // namespace odesk

#endif
