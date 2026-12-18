import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

interface Props {
  position: { x: number; y: number };
  // 跟随远端指针时，拖动握把改为移动远端指针；否则只移动这条按钮条。
  follow: boolean;
  disabled?: boolean;
  onPosition(position: { x: number; y: number }): void;
  onMove(dx: number, dy: number): void;
  onButton(button: "left" | "middle" | "right", down: boolean): void;
  onWheel(delta: number): void;
  onClose(): void;
}

const WHEEL_STEP = 10;
const MIDDLE_HOLD_MS = 350;

// 移动端虚拟鼠标：上方握把用于拖动或相对移动，下面左键/滚轮中键/右键。
export default function VirtualMouse({
  position,
  follow,
  disabled,
  onPosition,
  onMove,
  onButton,
  onWheel,
  onClose,
}: Props) {
  const grip = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const wheel = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    accum: number;
    down: boolean;
    holdTimer: number | null;
  } | null>(null);
  // 滚轮纹理位移与按压态：滚动时让表面刻度随手指移动，模拟真实滚轮。
  const [wheelOffset, setWheelOffset] = useState(2);
  const [wheelActive, setWheelActive] = useState(false);

  const clearHoldTimer = (press: { holdTimer: number | null }) => {
    if (press.holdTimer === null) return;
    window.clearTimeout(press.holdTimer);
    press.holdTimer = null;
  };

  useEffect(() => {
    return () => {
      if (wheel.current) clearHoldTimer(wheel.current);
    };
  }, []);

  const gripDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    grip.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      originX: position.x,
      originY: position.y,
    };
  };

  const gripMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = grip.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (follow) {
      // 相对移动：按两次事件之间的位移移动远端指针。
      const dx = event.clientX - drag.lastX;
      const dy = event.clientY - drag.lastY;
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      if (dx || dy) onMove(dx, dy);
      return;
    }
    onPosition({
      x: drag.originX + event.clientX - drag.startX,
      y: drag.originY + event.clientY - drag.startY,
    });
  };

  const gripEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (grip.current?.pointerId === event.pointerId) grip.current = null;
  };

  const wheelDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const press = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      accum: 0,
      down: false,
      holdTimer: null as number | null,
    };
    // 轻点发送中键点击；按住 350ms 后拖动发送中键拖拽。
    press.holdTimer = window.setTimeout(() => {
      if (wheel.current !== press || press.down) return;
      press.holdTimer = null;
      press.down = true;
      onButton("middle", true);
    }, MIDDLE_HOLD_MS);
    wheel.current = press;
    setWheelActive(true);
  };

  const wheelMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const press = wheel.current;
    if (!press || press.pointerId !== event.pointerId) return;
    const dx = event.clientX - press.lastX;
    const dy = event.clientY - press.lastY;
    press.lastX = event.clientX;
    press.lastY = event.clientY;
    if (press.down) {
      if (dx || dy) onMove(dx, dy);
      return;
    }
    // 横向移动达到阈值后取消中键，保留上下滚轮手势。
    if (Math.abs(event.clientX - press.startX) >= WHEEL_STEP) {
      clearHoldTimer(press);
    }
    if (!dy) return;
    // 表面刻度按 5px 一个周期循环偏移，0.65 倍速度让滚动方向与手指一致。
    setWheelOffset((current) => {
      const next = (current + dy * 0.65) % 5;
      return next < 0 ? next + 5 : next;
    });
    press.accum += dy;
    const steps = Math.trunc(press.accum / WHEEL_STEP);
    if (steps || Math.abs(event.clientX - press.startX) >= WHEEL_STEP) {
      clearHoldTimer(press);
    }
    if (!steps) return;
    press.accum -= steps * WHEEL_STEP;
    for (let i = 0; i < Math.min(Math.abs(steps), 32); i++) {
      onWheel(Math.sign(steps) * WHEEL_STEP);
    }
  };

  const wheelEnd = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const press = wheel.current;
    if (!press || press.pointerId !== event.pointerId) return;
    wheel.current = null;
    const quickTap = !press.down && press.holdTimer !== null;
    clearHoldTimer(press);
    if (press.down) {
      onButton("middle", false);
    } else if (quickTap) {
      onButton("middle", true);
      onButton("middle", false);
    }
    setWheelActive(false);
  };

  const wheelCancel = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const press = wheel.current;
    if (!press || press.pointerId !== event.pointerId) return;
    wheel.current = null;
    clearHoldTimer(press);
    if (press.down) onButton("middle", false);
    setWheelActive(false);
  };

  const hold = (button: "left" | "right") => ({
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      onButton(button, true);
    },
    onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        onButton(button, false);
      }
    },
    onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        onButton(button, false);
      }
    },
    onLostPointerCapture: () => onButton(button, false),
  });

  return (
    <div
      className="pointer-events-auto fixed z-[12] select-none overflow-hidden rounded-[18px] border border-slate-300/60 bg-white/55 text-slate-700 shadow-2xl backdrop-blur dark:border-neutral-700/60 dark:bg-[#232427]/55 dark:text-slate-100"
      style={{ left: position.x, top: position.y, width: 148 }}
      role="group"
      aria-label="虚拟鼠标"
    >
      <div
        className="relative flex h-6 cursor-grab touch-none items-center justify-center gap-1 border-b border-slate-300/40 text-slate-500 active:cursor-grabbing dark:border-neutral-700/50 dark:text-slate-400"
        onPointerDown={gripDown}
        onPointerMove={gripMove}
        onPointerUp={gripEnd}
        onPointerCancel={gripEnd}
        title={follow ? "拖动移动远端指针" : "拖动移动按钮条"}
      >
        <span className="h-0.5 w-7 rounded-full bg-slate-500/80" />
        <button
          type="button"
          onClick={onClose}
          className="absolute right-1 top-0.5 flex h-5 w-5 items-center justify-center rounded text-slate-500 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-neutral-700/60 dark:hover:text-slate-100"
          aria-label="关闭虚拟鼠标"
        >
          ×
        </button>
      </div>
      <div className="flex items-center gap-1 p-1">
        <button
          type="button"
          disabled={disabled}
          {...hold("left")}
          className="h-11 flex-1 touch-none rounded-xl bg-slate-200/70 text-xs text-slate-700 active:bg-brand-500/85 active:text-white disabled:opacity-40 dark:bg-neutral-600/55 dark:text-slate-100"
        >
          左键
        </button>
        <button
          type="button"
          disabled={disabled}
          onPointerDown={wheelDown}
          onPointerMove={wheelMove}
          onPointerUp={wheelEnd}
          onPointerCancel={wheelCancel}
          onLostPointerCapture={wheelCancel}
          onContextMenu={(event) => event.preventDefault()}
          className="relative h-11 w-11 shrink-0 touch-none rounded-xl bg-slate-200/70 disabled:opacity-40 dark:bg-neutral-600/55"
          aria-label="鼠标滚轮和中键"
          title="上下滑动滚动，轻点中键，长按拖拽"
        >
          <span
            className={`absolute left-1/2 top-1/2 h-[30px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-[6px] transition-colors ${
              wheelActive ? "bg-brand-500/85" : "bg-slate-400/70 dark:bg-neutral-500/70"
            }`}
          >
            <span
              className="absolute left-1/2 top-1/2 block h-[24px] w-[12px] -translate-x-1/2 -translate-y-1/2 rounded-[2px]"
              style={{
                backgroundImage: `linear-gradient(to bottom, ${
                  wheelActive
                    ? "rgba(255,255,255,0.9)"
                    : "rgba(226,232,240,0.7)"
                } 1.5px, transparent 1.5px)`,
                backgroundSize: "100% 5px",
                backgroundRepeat: "repeat-y",
                backgroundPositionY: `${wheelOffset}px`,
              }}
            />
          </span>
        </button>
        <button
          type="button"
          disabled={disabled}
          {...hold("right")}
          className="h-11 flex-1 touch-none rounded-xl bg-slate-200/70 text-xs text-slate-700 active:bg-brand-500/85 active:text-white disabled:opacity-40 dark:bg-neutral-600/55 dark:text-slate-100"
        >
          右键
        </button>
      </div>
    </div>
  );
}
