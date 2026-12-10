import type { PointerEvent as ReactPointerEvent } from "react";

interface Key {
  label: string;
  vk: number;
  // 相对普通键的宽度倍数，Space/Shift 等用得到。
  grow?: number;
}

// Windows 虚拟键码，与 Odesk 键盘协议（remote_action.h）一致。
const ROWS: Key[][] = [
  [
    { label: "`", vk: 192 },
    { label: "1", vk: 49 },
    { label: "2", vk: 50 },
    { label: "3", vk: 51 },
    { label: "4", vk: 52 },
    { label: "5", vk: 53 },
    { label: "6", vk: 54 },
    { label: "7", vk: 55 },
    { label: "8", vk: 56 },
    { label: "9", vk: 57 },
    { label: "0", vk: 48 },
    { label: "-", vk: 189 },
    { label: "=", vk: 187 },
    { label: "⌫", vk: 8, grow: 1.5 },
  ],
  [
    { label: "Q", vk: 81 },
    { label: "W", vk: 87 },
    { label: "E", vk: 69 },
    { label: "R", vk: 82 },
    { label: "T", vk: 84 },
    { label: "Y", vk: 89 },
    { label: "U", vk: 85 },
    { label: "I", vk: 73 },
    { label: "O", vk: 79 },
    { label: "P", vk: 80 },
    { label: "[", vk: 219 },
    { label: "]", vk: 221 },
    { label: "\\", vk: 220 },
  ],
  [
    { label: "Caps", vk: 20, grow: 1.6 },
    { label: "A", vk: 65 },
    { label: "S", vk: 83 },
    { label: "D", vk: 68 },
    { label: "F", vk: 70 },
    { label: "G", vk: 71 },
    { label: "H", vk: 72 },
    { label: "J", vk: 74 },
    { label: "K", vk: 75 },
    { label: "L", vk: 76 },
    { label: ";", vk: 186 },
    { label: "'", vk: 222 },
    { label: "↵", vk: 13, grow: 1.5 },
  ],
  [
    { label: "Shift", vk: 16, grow: 2 },
    { label: "Z", vk: 90 },
    { label: "X", vk: 88 },
    { label: "C", vk: 67 },
    { label: "V", vk: 86 },
    { label: "B", vk: 66 },
    { label: "N", vk: 78 },
    { label: "M", vk: 77 },
    { label: ",", vk: 188 },
    { label: ".", vk: 190 },
    { label: "/", vk: 191 },
    { label: "Shift", vk: 16, grow: 2 },
  ],
  [
    { label: "Ctrl", vk: 17, grow: 1.3 },
    { label: "Alt", vk: 18, grow: 1.2 },
    { label: "Space", vk: 32, grow: 5 },
    { label: "Alt", vk: 18, grow: 1.2 },
    { label: "Ctrl", vk: 17, grow: 1.3 },
    { label: "←", vk: 37 },
    { label: "↑", vk: 38 },
    { label: "↓", vk: 40 },
    { label: "→", vk: 39 },
  ],
];

interface Props {
  disabled?: boolean;
  onKey(vk: number, down: boolean): void;
  onClose(): void;
}

// 移动端虚拟键盘：按住按键保持按下，抬手释放，与真实键盘的 keydown/keyup 一致。
export default function VirtualKeyboard({ disabled, onKey, onClose }: Props) {
  const press = (event: ReactPointerEvent<HTMLButtonElement>, vk: number) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    onKey(vk, true);
  };
  const release = (event: ReactPointerEvent<HTMLButtonElement>, vk: number) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    onKey(vk, false);
  };

  return (
    <div
      className="pointer-events-auto fixed bottom-3 left-1/2 z-[33] w-[min(96vw,780px)] -translate-x-1/2 select-none rounded-2xl border border-slate-700/70 bg-slate-950/95 p-2 shadow-2xl backdrop-blur"
      role="group"
      aria-label="虚拟键盘"
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="mb-1.5 flex items-center gap-2 px-1">
        <span className="type-caption-strong text-slate-300">键盘</span>
        <span className="type-caption text-slate-500">按住可连续输入</span>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          aria-label="关闭虚拟键盘"
        >
          ×
        </button>
      </div>
      <div className="flex flex-col gap-1">
        {ROWS.map((row, rowIndex) => (
          <div key={rowIndex} className="flex gap-1">
            {row.map((key, keyIndex) => (
              <button
                key={`${key.vk}-${keyIndex}`}
                type="button"
                disabled={disabled}
                style={{ flexGrow: key.grow ?? 1, flexBasis: 0 }}
                onPointerDown={(event) => press(event, key.vk)}
                onPointerUp={(event) => release(event, key.vk)}
                onPointerCancel={(event) => release(event, key.vk)}
                onLostPointerCapture={() => onKey(key.vk, false)}
                className="min-w-0 touch-none rounded-md border border-slate-700/60 bg-slate-800/80 py-2 text-center text-[11px] leading-none text-slate-200 transition active:bg-brand-500 active:text-white disabled:opacity-40"
              >
                {key.label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
