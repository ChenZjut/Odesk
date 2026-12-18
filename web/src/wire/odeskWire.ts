// Odesk wire contract (single source of truth: desktop/libs/wire).
// This module mirrors the C++ constants used on the data channel. Keep it in
// sync via `npm run check:wire`, which parses the C++ headers and fails on drift.

/** RemoteAction.type values from libs/wire/include/remote_action.h */
export const ControlType = {
  invalid: -1,
  mouse: 0,
  keyboard: 1,
  audio_capture: 2,
  host_infomation: 3,
  display_id: 4,
  service_status: 5,
  service_command: 6,
  keyboard_state: 7,
  cursor_state: 8,
  privacy_command: 9,
  privacy_status: 10,
  video_settings: 11,
  video_settings_status: 12,
  text_input: 13,
  video_codec_status: 14,
  display_resolution: 15,
  display_resolution_status: 16,
  touch_frame: 17,
  microphone_request: 18,
  microphone_status: 19,
  cursor_image: 20,
  display_windows: 21,
  disconnect_lock_request: 22,
  disconnect_lock_result: 23,
} as const;

export type ControlType = (typeof ControlType)[keyof typeof ControlType];

/** Data channel names from libs/wire/include/stream_names.h */
export const StreamName = {
  audio: "control_audio",
  microphone: "microphone",
  cursorImage: "cursor_image",
  data: "data",
  mouse: "mouse",
  keyboard: "keyboard",
  control: "control_data",
  webControl: "data-stream",
  file: "file",
  fileFeedback: "file_feedback",
  clipboard: "clipboard",
  clipboardFiles: "clipboard_files",
} as const;

export type StreamName = (typeof StreamName)[keyof typeof StreamName];

/** File transfer framing from libs/wire/include/file_transfer_format.h */
export const FileTransfer = {
  chunkMagic: 0x4a4e544d, // 'JNTM'
  ackMagic: 0x4a4e5443, // 'JNTC'
  chunkSize: 64 * 1024,
} as const;

/** Web clipboard framing from libs/wire/include/web_clipboard_protocol.h */
export const WebClipboard = {
  stream: "web-clipboard",
  version: 1,
} as const;

/**
 * Signaling error codes emitted by odesk-server.
 * The server sends UPPER_SNAKE strings in `error_code`; treat any other value
 * as unknown instead of inventing new semantics.
 */
export const ErrorCode = {
  authentication_failed: "AUTHENTICATION_FAILED",
  authentication_throttled: "AUTHENTICATION_THROTTLED",
  credential_rate_limited: "CREDENTIAL_RATE_LIMITED",
  credential_service_busy: "CREDENTIAL_SERVICE_BUSY",
  device_key_required: "DEVICE_KEY_REQUIRED",
  not_authenticated: "NOT_AUTHENTICATED",
  password_required: "PASSWORD_REQUIRED",
  remote_unavailable: "REMOTE_UNAVAILABLE",
  remote_unresponsive: "REMOTE_UNRESPONSIVE",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

const errorCodeValues = new Set<string>(Object.values(ErrorCode));

/** Normalizes a server-provided error_code (any casing) to the canonical one. */
export function normalizeErrorCode(raw: string | null | undefined): ErrorCode | undefined {
  if (!raw) return undefined;
  const value = raw.trim().toUpperCase();
  return errorCodeValues.has(value) ? (value as ErrorCode) : undefined;
}
