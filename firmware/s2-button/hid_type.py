#!/usr/bin/env python3
"""向 /dev/hidg0 发送按键：Win+R → 输入启动命令 → 回车。

为什么必须先打开 CapsLock：
Windows 装有中文输入法（微软拼音、搜狗等）时，HID 键盘发来的字母会被 IME
截获并转成中文候选词，表现为“乱码”和“字符丢失”，回车还会被拿去选候选字。
CapsLock 打开后微软拼音强制走英文输入（字母变成大写），而 cmd 对大小写不敏感，
所以命令仍能正确执行。CapsLock 是开关，必须先读主机下发的 LED 输出报告确认
真实状态，避免把本来开着的 CapsLock 关掉。

为什么全程只用一个 fd、且用非阻塞写：
厂商内核的 f_hid 在反复 open/close、或主机短时间不取报告时会卡死 USB 子系统
（表现为打字打到一半整个复合设备从主机掉线）。因此这里只 open 一次，写操作
带超时，失败时重开设备再继续，并把按键节奏放慢。
"""
import glob
import os
import select
import time

SHIFT = 0x02
CTRL = 0x01
GUI = 0x08
CAPS = 0x39

CMD = (
    "cmd /c for %d in (d e f g h i j k) do @if exist "
    "%d:\\rd_agent.exe start %d:\\rd_agent.exe"
)

MAP = {}
for i, ch in enumerate("abcdefghijklmnopqrstuvwxyz"):
    MAP[ch] = (0x04 + i, 0)
for i, ch in enumerate("1234567890"):
    MAP[ch] = (0x1E + i, 0)
MAP.update({
    " ": (0x2C, 0), "/": (0x38, 0), "\\": (0x31, 0), ".": (0x37, 0),
    "-": (0x2D, 0), "=": (0x2E, 0), ",": (0x36, 0), ";": (0x33, 0),
    "'": (0x34, 0), "[": (0x2F, 0), "]": (0x30, 0), "`": (0x35, 0),
    "!": (0x1E, SHIFT), "@": (0x1F, SHIFT), "#": (0x20, SHIFT),
    "$": (0x21, SHIFT), "%": (0x22, SHIFT), "^": (0x23, SHIFT),
    "&": (0x24, SHIFT), "*": (0x25, SHIFT), "(": (0x26, SHIFT),
    ")": (0x27, SHIFT), "_": (0x2D, SHIFT), "+": (0x2E, SHIFT),
    "{": (0x2F, SHIFT), "}": (0x30, SHIFT), "|": (0x31, SHIFT),
    ":": (0x33, SHIFT), '"': (0x34, SHIFT), "<": (0x36, SHIFT),
    ">": (0x37, SHIFT), "?": (0x38, SHIFT), "~": (0x35, SHIFT),
})

ZERO = bytes(8)


def resolve_dev():
    for path in glob.glob("/sys/kernel/config/usb_gadget/*/functions/hid.usb*/dev"):
        try:
            with open(path) as f:
                minor = int(f.read().strip().split(":")[1])
            node = "/dev/hidg%d" % minor
            if os.path.exists(node):
                return node
        except Exception:
            pass
    return "/dev/hidg0"


class Hid:
    """全程复用一个 fd 的 HID 键盘写入器，带超时与重开重试。"""

    def __init__(self):
        self.dev = resolve_dev()
        self.fd = None
        self.open()

    def open(self):
        self.close()
        self.fd = os.open(self.dev, os.O_RDWR | os.O_NONBLOCK)

    def close(self):
        if self.fd is not None:
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = None

    def write_report(self, rep, timeout=1.0):
        """非阻塞写入一份 8 字节报告，最多等 timeout 秒。失败返回 False。"""
        end = time.time() + timeout
        while True:
            try:
                if os.write(self.fd, rep) == len(rep):
                    return True
            except BlockingIOError:
                pass
            except OSError as e:
                print("write error: %s" % e, flush=True)
                return False
            remain = end - time.time()
            if remain <= 0:
                print("write timeout", flush=True)
                return False
            select.select([], [self.fd], [], min(remain, 0.02))

    def tap(self, mod, key, hold=0.03):
        ok = self.write_report(bytes([mod, 0, key, 0, 0, 0, 0, 0]))
        time.sleep(hold)
        return self.write_report(ZERO) and ok

    def tap_retry(self, mod, key, hold=0.03):
        """写失败时重开设备再试一次。"""
        if self.tap(mod, key, hold):
            return True
        print("reopening %s" % self.dev, flush=True)
        time.sleep(0.2)
        try:
            self.open()
        except OSError as e:
            print("reopen failed: %s" % e, flush=True)
            return False
        return self.tap(mod, key, hold)

    def read_led(self, timeout=1.5):
        """读主机下发的 LED 输出报告，返回最后一个字节（bit1=CapsLock）。"""
        last = None
        end = time.time() + timeout
        while True:
            remain = end - time.time()
            if remain <= 0:
                break
            r, _, _ = select.select([self.fd], [], [], min(remain, 0.2))
            if not r:
                break
            try:
                data = os.read(self.fd, 8)
            except OSError:
                break
            if data:
                last = data[0]
        return last


def ensure_caps_on(hid):
    """保证 CapsLock 打开。返回 True 表示原本是关的（结束后需要还原）。"""
    led = hid.read_led(0.5)
    if led is not None:
        if not (led & 0x02):
            hid.tap_retry(0, CAPS, 0.08)
            time.sleep(0.6)
            return True
        return False
    # LED 报告通常只在状态变化时下发：先按一次制造变化，再读
    hid.tap_retry(0, CAPS, 0.08)
    time.sleep(0.6)
    led = hid.read_led(2.0)
    if led is not None:
        now_on = bool(led & 0x02)
        if not now_on:
            hid.tap_retry(0, CAPS, 0.08)
            time.sleep(0.6)
        return not now_on
    return True


def type_text(hid, text):
    fails = 0
    for i, ch in enumerate(text):
        ent = MAP.get(ch) or MAP.get(ch.lower())
        if ent is None:
            print("skip unknown char: %r" % ch, flush=True)
            continue
        key, mod = ent
        if not hid.tap_retry(mod, key, 0.03):
            fails += 1
            print("char %d (%r) failed, fails=%d" % (i, ch, fails), flush=True)
            if fails >= 3:
                print("too many failures, abort", flush=True)
                return False
        else:
            fails = 0
        time.sleep(0.04)
        if i and i % 10 == 0:
            time.sleep(0.15)
    return True


def main():
    print("using %s" % resolve_dev(), flush=True)
    hid = Hid()
    restore_caps = False
    ok = False
    try:
        for _ in range(4):
            hid.write_report(ZERO)
            time.sleep(0.1)

        restore_caps = ensure_caps_on(hid)

        for _ in range(2):
            hid.tap_retry(GUI, 0x15, 0.12)
            time.sleep(0.8)

        hid.tap_retry(CTRL, 0x04, 0.10)   # Ctrl+A 清空运行框残留
        time.sleep(0.3)

        print("typing: %s" % CMD, flush=True)
        ok = type_text(hid, CMD)
        # 等自动补全下拉收起，否则第一次回车会被下拉菜单吃掉
        time.sleep(1.2)

        if ok:
            for _ in range(2):
                hid.tap_retry(0, 0x28, 0.10)   # Enter
                time.sleep(0.7)
    finally:
        if restore_caps:
            hid.write_report(ZERO)
            hid.tap(0, CAPS, 0.08)
        hid.close()
    print("done ok=%s" % ok, flush=True)


if __name__ == "__main__":
    main()
