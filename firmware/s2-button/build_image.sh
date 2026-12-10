#!/bin/sh
# 用 /root/s2/payload 下的文件生成 FAT16 镜像，作为 U 盘 LUN。
set -e
IMG=${IMG:-/root/s2/agent.img}
SRC=${SRC:-/root/s2/payload}
SIZE_MB=${SIZE_MB:-24}

[ -d "$SRC" ] || { echo "missing payload dir: $SRC"; exit 1; }

umount /mnt/s2 2>/dev/null || true
losetup -D 2>/dev/null || true

dd if=/dev/zero of="$IMG" bs=1M count="$SIZE_MB" 2>/dev/null
mkfs.vfat -F 16 -n RDAGENT "$IMG" >/dev/null

mkdir -p /mnt/s2
mount -o loop "$IMG" /mnt/s2
cp -f "$SRC"/* /mnt/s2/
sync
umount /mnt/s2

echo "image ready: $IMG"
ls -l "$IMG"
