#!/usr/bin/env python3
"""监听板载 BOOT 键，按下后触发 hid_type.py 模拟键盘。

约束：
1. flock 单实例，避免多个监听器重复响应。
2. 上一次 hid_type 未结束则忽略新按键，避免两个进程并发写 /dev/hidg0。
3. 子进程必须脱离监听器的控制台与文件描述符（与实测稳定路径一致）。
4. 开机时 event0 可能未就绪，循环等待。
5. /tmp/s2_trigger 存在时等效于按了一次键，用于无物理按键的排查。
"""
import fcntl
import os
import select
import struct
import subprocess
import time

EVENT = "/dev/input/event0"
LOCK = "/var/run/s2_button.lock"
TRIGGER = "/tmp/s2_trigger"
HID = ["/usr/bin/python3", "/root/s2/hid_type.py"]
DEBOUNCE = 2.0


def acquire_lock():
    f = open(LOCK, "w")
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        print("another listener is running, exit", flush=True)
        raise SystemExit(0)
    return f


def open_event():
    while True:
        try:
            return open(EVENT, "rb")
        except OSError as e:
            print("waiting for %s: %s" % (EVENT, e), flush=True)
            time.sleep(1)


def spawn():
    return subprocess.Popen(
        HID, stdin=subprocess.DEVNULL, start_new_session=True, close_fds=True
    )


def main():
    lock = acquire_lock()
    f = open_event()
    fd = f.fileno()
    print("listening on %s" % EVENT, flush=True)
    last = 0.0
    child = None
    while True:
        ready, _, _ = select.select([fd], [], [], 0.3)
        fire = False
        if os.path.exists(TRIGGER):
            os.remove(TRIGGER)
            fire = True
        if ready:
            data = os.read(fd, 16)
            if len(data) >= 16:
                _s, _us, etype, code, value = struct.unpack("<llHHi", data)
                if etype == 1 and value == 1:
                    fire = True
        if not fire:
            continue
        now = time.time()
        if now - last < DEBOUNCE:
            continue
        last = now
        if child is not None and child.poll() is None:
            print("previous hid_type still running, ignore", flush=True)
            continue
        print("button pressed", flush=True)
        child = spawn()


if __name__ == "__main__":
    main()
