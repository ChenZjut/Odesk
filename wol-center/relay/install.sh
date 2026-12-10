#!/bin/sh
# 板端一键安装：把本目录部署为 /root/wol-relay，并接管开机自启。
# 用法（在板子上以 root 执行）：
#   sh install.sh
#
# 安装动作：
#   1) 复制 wol_relay.py / S99wolrelay 到 /root/wol-relay；
#   2) 首次安装时从 wol_relay.conf.example 生成配置，提示填写后端地址；
#   3) 停用 S98s2（按键 U 盘角色），同一时间只保留“中继”这一种板子角色；
#   4) 安装 /etc/init.d/S99wolrelay 并按配置是否完整决定是否立即启动。
set -e

HERE=$(cd "$(dirname "$0")" && pwd)
DEST=/root/wol-relay
CONF="$DEST/wol_relay.conf"

mkdir -p "$DEST"
cp -f "$HERE/wol_relay.py" "$DEST/wol_relay.py"
chmod +x "$DEST/wol_relay.py"

if [ ! -f "$CONF" ]; then
	cp -f "$HERE/wol_relay.conf.example" "$CONF"
	echo "已生成配置模板：$CONF"
fi

# 停用 S2 按键服务：它与中继是互斥的板子角色
if [ -x /etc/init.d/S98s2 ]; then
	/etc/init.d/S98s2 stop 2>/dev/null || true
	mv -f /etc/init.d/S98s2 /etc/init.d/S98s2.disabled
	echo "已停用 S2 按键服务（S98s2 -> S98s2.disabled）"
fi

cp -f "$HERE/S99wolrelay" /etc/init.d/S99wolrelay
chmod +x /etc/init.d/S99wolrelay

# 配置里仍有 <...> 占位符时不自动启动，避免对着无效地址刷日志
if grep -q '<[^>]*>' "$CONF"; then
	echo
	echo "配置尚未填写完整，请先编辑：$CONF"
	echo "  servers   wol-center 地址，如 http://192.168.1.10:8090"
	echo "  token     WOL_CENTER_RELAY_TOKEN（服务端未设置可留空）"
	echo "  relay_id  中继名称，需与网页上填写的中继 ID 一致"
	echo "填写后执行：/etc/init.d/S99wolrelay start"
	exit 0
fi

/etc/init.d/S99wolrelay restart
echo "WOL 中继已启动，日志：/userdata/wol_relay.log"
