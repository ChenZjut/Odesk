// Verifies that the TypeScript wire contract matches the CrossDesk C++ wire
// headers. Run with: npm run check:wire
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ControlType,
  StreamName,
  FileTransfer,
  WebClipboard,
} from "../src/wire/crossdeskWire.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const wireDir =
  process.env.CROSSDESK_WIRE_DIR ?? join(repoRoot, "desktop/libs/wire/include");

if (!existsSync(wireDir)) {
  console.log(`[skip] wire headers not found: ${wireDir}`);
  console.log("       set CROSSDESK_WIRE_DIR to the crossdesk/libs/wire/include path");
  process.exit(0);
}

const read = (name) => readFileSync(join(wireDir, name), "utf8");
const failures = [];
const check = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) failures.push(`${label}\n  ts: ${a}\n  c++: ${e}`);
};

// 1. RemoteAction.type (ControlType enum)
const controlHeader = read("remote_action.h");
const enumBody = controlHeader.match(/enum ControlType\s*\{([\s\S]*?)\}/)?.[1] ?? "";
const cppControl = {};
for (const m of enumBody.matchAll(/(\w+)\s*=\s*(-?\d+)/g)) {
  cppControl[m[1]] = Number(m[2]);
}
check("ControlType", ControlType, cppControl);

// 2. Stream names
const streamHeader = read("stream_names.h");
const cppStreams = [...streamHeader.matchAll(/constexpr char \w+\[\]\s*=\s*"([^"]+)"/g)]
  .map((m) => m[1])
  .sort();
const tsStreams = Object.values(StreamName).sort();
check("stream names", tsStreams, cppStreams);

// 3. File transfer magic
const fileHeader = read("file_transfer_format.h");
const magic = (name) =>
  Number(fileHeader.match(new RegExp(`${name}\\s*=\\s*(0x[0-9A-Fa-f]+|\\d+)`))?.[1]);
check("JNTM magic", FileTransfer.chunkMagic, magic("kFileChunkMagic"));
check("JNTC magic", FileTransfer.ackMagic, magic("kFileAckMagic"));

// 4. Web clipboard
const clipboardHeader = read("web_clipboard_protocol.h");
const clipboardStream = clipboardHeader.match(/kStream\[\]\s*=\s*"([^"]+)"/)?.[1];
const clipboardVersion = Number(clipboardHeader.match(/kVersion\s*=\s*(\d+)/)?.[1]);
check("web-clipboard stream", WebClipboard.stream, clipboardStream);
check("web-clipboard version", WebClipboard.version, clipboardVersion);

if (failures.length) {
  console.error("[fail] wire contract drift detected:\n");
  for (const f of failures) console.error(f + "\n");
  process.exit(1);
}

console.log(
  `[ok] wire contract matches libs/wire (${Object.keys(cppControl).length} types, ` +
    `${cppStreams.length} streams, JNTM/JNTC, web-clipboard v${clipboardVersion})`,
);
