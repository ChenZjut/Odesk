// Stateless codec shared by the browser and the JS tool host. No Node APIs.
import { Kind, Role, Phase, Reason, Cap, limits, rules, correlation, hostOnly,
         MAJOR, MINOR, MANDATORY, MAX_PAYLOAD, supported } from "./schema.mjs";
export { Kind, Role, Phase, Reason, Cap } from "./schema.mjs";

export class ProtocolError extends Error {
  constructor(code) { super(code); this.code = code; }
}
function reject(code = "malformed") { throw new ProtocolError(code); }
const header = 7, maxFrame = MAX_PAYLOAD + 256;
const utf8 = new TextDecoder("utf-8", { fatal: true });

function reference(ref) {
  const rule = rules[ref];
  if (!rule || rule.policy === "event" || rule.policy === "sample") reject();
  return rule.fields.filter(key => correlation.includes(key));
}

function validate(m) {
  if (m.source === m.target) reject();
  if (m.kind === Kind.hello) {
    if (m.minor !== 0 || m.floor > m.ceiling || (m.required & m.optional)) reject();
    return;
  }
  if (m.minor > MINOR || !(rules[m.kind].cap & supported[m.minor])) reject();
  if (m.kind === Kind.receipt) {
    if (!(rules[m.ref].cap & supported[m.minor])) reject();
    if (m.phase === Phase.unknown ? m.reason !== Reason.unverified :
        (m.phase === Phase.rejected) !== (m.reason !== Reason.ok)) reject();
  }
  if (rules[m.kind].data === "utf8") {
    try { utf8.decode(m.data); } catch { reject(); }
  }
}

// BigInt for every 64-bit field, including offsets. Never round through Number.
function body(m, view, read) {
  const rule = rules[m.kind];
  if (!rule) reject("unknownKind");
  let pos = header;
  function number(width, value) {
    if (pos + width > view.byteLength) reject();
    const start = pos;
    pos += width;
    if (read) {
      if (width === 8) return view.getBigUint64(start);
      if (width === 4) return view.getUint32(start);
      if (width === 2) return view.getUint16(start);
      return view.getUint8(start);
    }
    if (width === 8) view.setBigUint64(start, value);
    else if (width === 4) view.setUint32(start, value);
    else if (width === 2) view.setUint16(start, value);
    else view.setUint8(start, value);
  }
  function field(key) {
    const [width, min, max] = limits[key];
    if (read) m[key] = number(width);
    const value = m[key];
    if (width === 8) {
      if (typeof value !== "bigint" || value < min || value > 0xffffffffffffffffn) reject();
    } else if (!Number.isInteger(value) || value < min || value > (max ?? 2 ** (8 * width) - 1)) reject();
    if (!read) number(width, value);
  }
  rule.fields.forEach(field);
  const extra = m.kind === Kind.receipt ? reference(m.ref) : [];
  extra.forEach(field);
  if (!read && Object.keys(m).some(k => k !== "kind" && k !== "minor" && k !== "data" &&
      !rule.fields.includes(k) && !extra.includes(k))) reject();
  if (rule.data !== "none") {
    if (!read && !(m.data instanceof Uint8Array)) reject();
    const count = read ? number(2) : m.data.length;
    if (!count || count > MAX_PAYLOAD) reject();
    if (!read) number(2, count);
    if (pos + count > view.byteLength) reject();
    const data = new Uint8Array(view.buffer, view.byteOffset + pos, count);
    if (read) m.data = data.slice();
    else data.set(m.data);
    pos += count;
  } else if (m.data !== undefined) reject();
  validate(m);
  let last = 0;
  while (read && pos < view.byteLength) {
    const tag = number(1), length = number(2);
    if (tag <= last || pos + length > view.byteLength) reject();
    if (tag & 128) reject("requiredField");
    last = tag;
    pos += length;
  }
  return pos;
}

export function encode(m) {
  if (!Number.isInteger(m.kind) || !Number.isInteger(m.minor) || m.minor < 0) reject();
  const buffer = new Uint8Array(m.data === undefined ? 256 : maxFrame);
  const view = new DataView(buffer.buffer);
  const size = body(m, view, false);
  buffer.set([79, 68, MAJOR, m.minor, m.kind]);
  view.setUint16(5, size - header);
  return buffer.slice(0, size);
}

export function decode(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > maxFrame) reject();
  if (bytes[0] === 123) reject("legacy");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (bytes.length < header || bytes[0] !== 79 || bytes[1] !== 68 ||
      view.getUint16(5) !== bytes.length - header) reject();
  if (bytes[2] !== MAJOR) reject(bytes[2] < MAJOR ? "upgradePeer" : "upgradeLocal");
  const frame = { kind: bytes[4], minor: bytes[3] };
  body(frame, view, true);
  return frame;
}

export function hello(role, source, target, ceiling = MINOR) {
  return { kind: Kind.hello, minor: 0, role, source, target, major: MAJOR, floor: 0,
           ceiling, required: MANDATORY, optional: supported[Math.min(ceiling, MINOR)] & ~MANDATORY };
}

export function negotiate(local, remote, expected) {
  encode(local);
  encode(remote);
  if (local.kind !== Kind.hello || remote.kind !== Kind.hello ||
      local.major !== MAJOR || local.ceiling > MINOR) reject();
  if (local.source !== remote.target || local.target !== remote.source || remote.role !== expected)
    reject("wrongPeer");
  if (remote.major !== MAJOR) reject(remote.major < MAJOR ? "upgradePeer" : "upgradeLocal");
  if (remote.ceiling < local.floor) reject("upgradePeer");
  if (remote.floor > local.ceiling) reject("upgradeLocal");
  const minor = Math.min(local.ceiling, remote.ceiling);
  const offered = local.required | local.optional;
  if (MANDATORY & ~offered) reject("localCapability");
  let caps = supported[minor] & offered & (remote.required | remote.optional);
  if (!(caps & Cap.control)) caps &= ~(Cap.motion | Cap.paste);
  if (!(caps & Cap.clipboard)) caps &= ~Cap.paste;
  if ((MANDATORY | local.required) & ~caps) reject("peerCapability");
  if (remote.required & ~caps) reject("localCapability");
  return Object.freeze({local: local.source, remote: remote.source, role: local.role, peer: expected, minor, caps});
}

export function incoming(link, bytes) {
  const m = decode(bytes);
  if (link.local !== m.target || link.remote !== m.source) reject("wrongPeer");
  if (m.kind === Kind.hello || m.minor !== link.minor) reject("wrongVersion");
  if (hostOnly.includes(m.kind) && link.peer !== Role.host) reject("wrongPeer");
  if (m.control && !(link.caps & Cap.control)) reject("unsupported");
  const kind = m.kind === Kind.receipt ? m.ref : m.kind;
  if (!(link.caps & rules[kind].cap)) reject("unsupported");
  return m;
}

export function receipt(request, phase, reason = Reason.ok) {
  const reply = {kind: Kind.receipt, minor: request.minor, source: request.target,
    target: request.source, ref: request.kind, phase, reason};
  for (const key of reference(request.kind)) reply[key] = request[key];
  return reply;
}

export function terminal(phase) {
  return [Phase.completed, Phase.rejected, Phase.cancelled].includes(phase);
}

// One handle per intent. Timeout suppresses auto-retry and is not a rejection.
export function pending(link, request) {
  if (request.source !== link.local || request.target !== link.remote) reject("wrongPeer");
  if (hostOnly.includes(request.kind) && link.role !== Role.host) reject("wrongPeer");
  if (request.control && !(link.caps & Cap.control)) reject("unsupported");
  if (request.minor !== link.minor || !(rules[request.kind]?.cap & link.caps)) reject("unsupported");
  const bytes = encode(request);
  const original = decode(bytes);
  const keys = reference(original.kind);
  let phase = 0;
  let current = true;
  return {
    bytes,
    get phase() { return phase; },
    supersede() { current = false; },
    timeout() { if (!terminal(phase)) phase = Phase.unknown; },
    apply(packet) {
      if (!current) return false;
      const r = incoming(link, packet);
      if (r.kind !== Kind.receipt || r.ref !== original.kind ||
          keys.some(k => original[k] !== r[k]) || terminal(phase) ||
          (!terminal(r.phase) && r.phase <= phase)) return false;
      phase = r.phase;
      return true;
    },
  };
}
