#!/bin/sh
# 阿里云等 Linux 服务器一键安装：systemd 常驻 + 独立运行用户。
# 用法（在服务器上以 root 执行）：
#   cd /opt/wol-center && sh deploy/install.sh
#
# 安装动作：
#   1) 复制 server.py 与 web/ 到 /opt/wol-center；
#   2) 首次安装生成 /etc/wol-center.env（含随机中继 token，网页口令需自行修改）；
#   3) 创建 wolcenter 系统用户，数据目录 /var/lib/wol-center；
#   4) 安装并启动 systemd 服务 wol-center。
set -e

SRC=$(cd "$(dirname "$0")/.." && pwd)
APP_DIR=/opt/wol-center
DATA_DIR=/var/lib/wol-center
ENV_FILE=/etc/wol-center.env
SERVICE_FILE=/etc/systemd/system/wol-center.service
RUN_USER=wolcenter

if [ "$(id -u)" -ne 0 ]; then
	echo "请使用 root 运行：sudo sh deploy/install.sh"
	exit 1
fi

PYTHON_BIN=$(command -v python3 || true)
if [ -z "$PYTHON_BIN" ]; then
	echo "未找到 python3，请先安装 Python 3.6+"
	exit 1
fi
if ! "$PYTHON_BIN" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 6) else 1)'; then
	echo "需要 Python 3.6 及以上版本"
	exit 1
fi

# 1) 部署代码（脚本所在目录视为发行包根目录）
mkdir -p "$APP_DIR" "$DATA_DIR"
cp -f "$SRC/server.py" "$APP_DIR/server.py"
rm -rf "$APP_DIR/web"
cp -r "$SRC/web" "$APP_DIR/web"

# 2) 首次安装生成配置
if [ ! -f "$ENV_FILE" ]; then
	RELAY_TOKEN=$(head -c 18 /dev/urandom | base64 | tr -d '/+=' | cut -c1-24)
	cat > "$ENV_FILE" <<EOF
WOL_CENTER_ADDR=0.0.0.0:8090
WOL_CENTER_DATA=$DATA_DIR/wake.json
WOL_CENTER_RELAY_TOKEN=$RELAY_TOKEN
WOL_CENTER_WEB_TOKEN=change-me
EOF
	chmod 600 "$ENV_FILE"
	echo "已生成 $ENV_FILE"
fi

# 3) 独立用户运行，避免 root 常驻
if ! id "$RUN_USER" >/dev/null 2>&1; then
	useradd --system --no-create-home --shell /usr/sbin/nologin "$RUN_USER"
fi
chown -R "$RUN_USER":"$RUN_USER" "$APP_DIR" "$DATA_DIR"

# 4) 安装并启动 systemd 服务（按实际 python3 路径生成 unit）
sed "s#/usr/bin/python3#$PYTHON_BIN#" "$SRC/deploy/wol-center.service" > "$SERVICE_FILE"
systemctl daemon-reload
systemctl enable wol-center >/dev/null 2>&1 || true
systemctl restart wol-center

echo
echo "已启动 wol-center"
echo "  网页        http://<服务器公网IP>:8090 （用户名任意，口令见 $ENV_FILE）"
echo "  中继 token  见 $ENV_FILE 的 WOL_CENTER_RELAY_TOKEN"
echo "  修改口令后  systemctl restart wol-center"
echo "  查看日志    journalctl -u wol-center -f"
