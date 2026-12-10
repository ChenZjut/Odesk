#!/bin/sh
# 在 Luckfox (RV1106) 上建立 S2 复合设备：U 盘(MSC) + 键盘(HID)
# 依赖：内核已内置 usb_f_mass_storage / usb_f_hid（本板验证通过）
set -e

IMG=${IMG:-/root/s2/agent.img}
GADGET=/sys/kernel/config/usb_gadget/s2
UDC=$(ls /sys/class/udc | head -n1)
[ -n "$UDC" ] || { echo "no UDC"; exit 1; }
[ -f "$IMG" ] || { echo "missing image: $IMG"; exit 1; }

# 解绑当前已绑定的 gadget（原厂 rockchip: RNDIS+ADB）
for g in /sys/kernel/config/usb_gadget/*; do
    [ -d "$g" ] || continue
    [ -s "$g/UDC" ] && echo "" > "$g/UDC" 2>/dev/null || true
done

# 清理旧的 s2 gadget
if [ -d "$GADGET" ]; then
    echo "" > "$GADGET/UDC" 2>/dev/null || true
    rm -f "$GADGET"/configs/c.1/hid.usb0 "$GADGET"/configs/c.1/mass_storage.0 2>/dev/null || true
    rmdir "$GADGET"/configs/c.1/strings/0x409 2>/dev/null || true
    rmdir "$GADGET"/configs/c.1 2>/dev/null || true
    rmdir "$GADGET"/functions/hid.usb0 "$GADGET"/functions/mass_storage.0 2>/dev/null || true
    rmdir "$GADGET"/strings/0x409 2>/dev/null || true
    rmdir "$GADGET" 2>/dev/null || true
fi

mkdir -p "$GADGET"
cd "$GADGET"
echo 0x1d6b > idVendor        # Linux Foundation
echo 0x0104 > idProduct       # Multifunction Composite Gadget
echo 0x0100 > bcdDevice
echo 0x0200 > bcdUSB
echo 0xEF > bDeviceClass
echo 0x02 > bDeviceSubClass
echo 0x01 > bDeviceProtocol

mkdir -p strings/0x409
echo "RD" > strings/0x409/manufacturer
echo "RD Button Stick" > strings/0x409/product
echo "RD7K2M9Q" > strings/0x409/serialnumber

mkdir -p configs/c.1/strings/0x409
echo "MSC+HID" > configs/c.1/strings/0x409/configuration
echo 120 > configs/c.1/MaxPower

# --- HID 键盘 ---
mkdir -p functions/hid.usb0
echo 1 > functions/hid.usb0/protocol    # 1 = keyboard
echo 1 > functions/hid.usb0/subclass    # 1 = boot interface
echo 8 > functions/hid.usb0/report_length
python3 - <<'PY'
desc = bytes([
    0x05,0x01, 0x09,0x06, 0xA1,0x01, 0x05,0x07, 0x19,0xE0, 0x29,0xE7,
    0x15,0x00, 0x25,0x01, 0x75,0x01, 0x95,0x08, 0x81,0x02, 0x95,0x01,
    0x75,0x08, 0x81,0x01, 0x95,0x05, 0x75,0x01, 0x05,0x08, 0x19,0x01,
    0x29,0x05, 0x91,0x02, 0x95,0x01, 0x75,0x03, 0x91,0x01, 0x95,0x06,
    0x75,0x08, 0x15,0x00, 0x25,0x65, 0x05,0x07, 0x19,0x00, 0x29,0x65,
    0x81,0x00, 0xC0,
])
open('/sys/kernel/config/usb_gadget/s2/functions/hid.usb0/report_desc','wb').write(desc)
PY

# --- U 盘（只读镜像） ---
mkdir -p functions/mass_storage.0
echo 0 > functions/mass_storage.0/lun.0/cdrom
echo 1 > functions/mass_storage.0/lun.0/removable
echo 1 > functions/mass_storage.0/lun.0/ro
echo "$IMG" > functions/mass_storage.0/lun.0/file

ln -sf functions/hid.usb0 configs/c.1/hid.usb0
ln -sf functions/mass_storage.0 configs/c.1/mass_storage.0

echo "$UDC" > UDC
sleep 1
echo "gadget bound to $UDC"
ls -l /dev/hidg* 2>/dev/null || echo "warning: no /dev/hidg* node"
