import { useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

interface Props {
  position: { x: number; y: number };
  // 跟随远端指针时，拖动握把改为移动远端指针；否则只移动这条按钮条。
  follow: boolean;
  disabled?: boolean;
  onPosition(position: { x: number; y: number }): void;
  onMove(dx: number, dy: number): void;
  onButton(button: "left" | "right", down: boolean): void;
  onWheel(delta: number): void;
  onClose(): void;
}

// 移动端虚拟鼠标：上方握把用于拖动或相对移动，下面左键/滚轮/右键。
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
    lastY: number;
    accum: number;
  } | null>(null);
  // 滚轮纹理位移与按压态：滚动时让表面刻度随手指移动，模拟真实滚轮。
  const [wheelOffset, setWheelOffset] = useState(2);
  const [wheelActive, setWheelActive] = useState(false);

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
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    wheel.current = { pointerId: event.pointerId, lastY: event.clientY, accum: 0 };
    setWheelActive(true);
  };

  const wheelMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = wheel.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dy = event.clientY - drag.lastY;
    drag.lastY = event.clientY;
    if (!dy) return;
    // 表面刻度按 5px 一个周期循环偏移，0.65 倍速度让滚动方向与手指一致。
    setWheelOffset((current) => {
      const next = (current + dy * 0.65) % 5;
      return next < 0 ? next + 5 : next;
    });
    drag.accum += dy;
    // 滑动 10px 记一格滚轮，与 CrossDesk 一致；一次拖动可跨多格并逐格发送。
    const steps = Math.trunc(drag.accum / 10);
    if (!steps) return;
    drag.accum -= steps * 10;
    for (let i = 0; i < Math.min(Math.abs(steps), 32); i++) {
      onWheel(Math.sign(steps) * 10);
    }
  };

  const wheelEnd = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (wheel.current?.pointerId === event.pointerId) wheel.current = null;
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
      className="pointer-events-auto fixed z-[12] select-none overflow-hidden rounded-2xl border border-slate-700/70 bg-slate-900/95 shadow-2xl backdrop-blur"
      style={{ left: position.x, top: position.y, width: 148 }}
      role="group"
      aria-label="虚拟鼠标"
    >
      <div
        className="flex h-6 cursor-grab touch-none items-center justify-center gap-1 border-b border-slate-700/50 text-slate-500 active:cursor-grabbing"
        onPointerDown={gripDown}
        onPointerMove={gripMove}
        onPointerUp={gripEnd}
        onPointerCancel={gripEnd}
        title={follow ? "拖动移动远端指针" : "拖动移动按钮条"}
      >
        <span className="h-0.5 w-7 rounded-full bg-slate-500" />
        <button
          type="button"
          onClick={onClose}
          className="absolute right-1 top-0.5 flex h-5 w-5 items-center justify-center rounded text-slate-500 hover:bg-slate-800 hover:text-slate-200"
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
          className="h-11 flex-1 touch-none rounded-xl bg-slate-800/80 text-xs text-slate-200 active:bg-brand-500 active:text-white disabled:opacity-40"
        >
          左键
        </button>
        <button
          type="button"
          disabled={disabled}
          onPointerDown={wheelDown}
          onPointerMove={wheelMove}
          onPointerUp={wheelEnd}
          onPointerCancel={wheelEnd}
          onLostPointerCapture={wheelEnd}
          className="relative h-11 w-11 shrink-0 touch-none rounded-xl bg-slate-800/80 disabled:opacity-40"
          aria-label="鼠标滚轮"
          title="上下滑动滚动"
        >
          <span
            className={`absolute left-1/2 top-1/2 h-[30px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-[6px] transition-colors ${
              wheelActive ? "bg-brand-500" : "bg-slate-600"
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
          className="h-11 flex-1 touch-none rounded-xl bg-slate-800/80 text-xs text-slate-200 active:bg-brand-500 active:text-white disabled:opacity-40"
        >
          右键
        </button>
      </div>
    </div>
  );
}
