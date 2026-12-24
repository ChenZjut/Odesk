import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

// Compile the actual browser modules in memory. No signaling server or DOM.
function moduleUrl(name) {
  const source = readFileSync(new URL("../src/" + name + ".ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  });
  const js = outputText.replace(/from ["']\.\/(\w+)["']/g, (_, dep) => 'from "' + moduleUrl(dep) + '"');
  return "data:text/javascript;base64," + Buffer.from(js).toString("base64");
}
const { RemoteSession } = await import(moduleUrl("remoteSession"));
globalThis.window = globalThis;

function session(maxMessageSize) {
  const client = new RemoteSession("wss://example.invalid", {});
  const frames = [];
  client.pc = { sctp: { maxMessageSize } };
  client.clipboardReady = true;
  client.file = client.clipboard = {
    readyState: "open", bufferedAmount: 0,
    send(data) {
      const frame = new Uint8Array(data);
      assert.ok(frame.length <= (maxMessageSize || 16384));
      frames.push(Buffer.from(frame));
    },
  };
  return { client, frames };
}

async function upload(client, size) {
  const file = new File([new Uint8Array(size)], "远程.txt");
  const state = { file, sent: 0, acked: 0, last: false };
  client.uploads.set(1, state);
  client.transfers.set(1, { id: 1, size, status: "running" });
  await client.pumpUpload(1);
  return state;
}

for (const max of [undefined, 0, 4096, 16384, 65536]) {
  test("file chunks and clipboard ACK, maxMessageSize=" + max, async () => {
    const { client, frames } = session(max);
    const state = await upload(client, 32768);
    assert.equal(state.last, true);
    let offset = 0;
    for (const frame of frames) {
      assert.equal(frame.readBigUInt64LE(8), BigInt(offset));
      const nameBytes = frame.readUInt16LE(28);
      assert.equal(frame.subarray(31, 31 + nameBytes).toString(), offset ? "" : state.file.name);
      const size = frame.readUInt32LE(24);
      assert.equal(frame.length, 31 + nameBytes + size);
      offset += size;
    }
    assert.equal(offset, state.file.size);
    frames.length = 0;
    const value = "传输测试🖱".repeat(3000);
    const done = client.sendClipboardOnce(value);
    const id = frames[0].readUInt32LE(4);
    offset = 0;
    for (const frame of frames) {
      assert.equal(frame.readUInt32LE(4), id);
      assert.equal(frame.readUInt32LE(8), Buffer.byteLength(value));
      assert.equal(frame.readUInt32LE(12), offset);
      offset += frame.length - 16;
    }
    assert.equal(Buffer.concat(frames.map(f => f.subarray(16))).toString(), value);
    const ack = new ArrayBuffer(16);
    new DataView(ack).setUint32(0, 2, true);
    new DataView(ack).setUint32(4, id, true);
    client.onClipboardFrame(ack);
    await done;
    assert.equal(client.clipboardPending, undefined);
  });
}

test("zero length, impossible headers, partial send and immediate retry", async () => {
  const { client, frames } = session(31 + Buffer.byteLength("远程.txt"));
  assert.equal((await upload(client, 0)).last, true);
  assert.equal(frames[0][30], 3);
  await upload(client, 1);
  assert.equal(client.transfers.get(1).status, "failed");
  client.pc.sctp.maxMessageSize = 16;
  await assert.rejects(client.sendClipboardOnce("a"), /上限不足/);
  client.pc.sctp.maxMessageSize = 20;
  let sent = 0;
  client.clipboard.send = () => { if (++sent === 2) throw new Error("closed"); };
  await assert.rejects(client.sendClipboardOnce("abcde"), /closed/);
  assert.equal(client.clipboardPending, undefined);
  const retry = client.sendClipboardOnce("ok");
  client.resetClipboard();
  await assert.rejects(retry, /断开/);
});

test("unaligned chunks stop exactly at the ACK window and resume", async () => {
  const { client } = session(16384);
  const windowBytes = 1024 * 1024;
  const state = await upload(client, windowBytes + 7);
  assert.equal(state.sent, windowBytes);
  assert.equal(state.last, false);
  assert.equal(client.transfers.get(1).bytes ?? 0, 0);
  const ack = new ArrayBuffer(28);
  const view = new DataView(ack);
  view.setUint32(0, 0x4a4e5443, true);
  view.setUint32(4, 1, true);
  view.setBigUint64(16, BigInt(state.file.size), true);
  view.setBigUint64(8, BigInt(state.file.size), true);
  client.onFileAck(ack);
  assert.equal(state.acked, 0);
  view.setBigUint64(8, 7n, true);
  client.onFileAck(ack);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.sent, state.file.size);
  assert.equal(client.transfers.get(1).bytes, 7);
  assert.equal(state.last, true);
});

test("lost frontend session requires a fresh HELLO before retrying the write", async () => {
  const { client } = session(16384);
  const sent = [];
  client.clipboard.send = frame => {
    const kind = new DataView(frame.buffer).getUint32(0, true);
    sent.push(kind);
    if (sent.length === 1) return; // Reattached GUI has no web session.
    const reply = new DataView(new ArrayBuffer(16));
    reply.setUint32(0, kind === 4 ? 5 : 2, true);
    if (kind === 4) reply.setUint32(8, 1, true);
    else reply.setUint32(4, new DataView(frame.buffer).getUint32(4, true), true);
    queueMicrotask(() => client.onClipboardFrame(reply.buffer));
  };
  const original = globalThis.window;
  globalThis.window = {
    setTimeout: fn => setTimeout(fn, 5), clearTimeout, setInterval, clearInterval,
  };
  try {
    await client.sendClipboardText("hello");
    assert.deepEqual(sent, [1, 4, 1]);
    assert.equal(client.clipboardHelloTimer, undefined);
    assert.equal(client.clipboardPending, undefined);
  } finally {
    client.resetClipboard();
    globalThis.window = original;
  }
});

test("a clipboard retry cannot follow a replacement data channel", async () => {
  const { client } = session(16384);
  const task = client.sendClipboardText("hello");
  const reply = new DataView(new ArrayBuffer(16));
  reply.setUint32(0, 3, true);
  reply.setUint32(4, client.clipboardPending.id, true);
  client.onClipboardFrame(reply.buffer);
  let sends = 0;
  client.clipboard = { readyState: "open", send() { sends++; } };
  await assert.rejects(task, /断开/);
  assert.equal(sends, 0);
});

function clipboardReply(client, id, kind = 2) {
  const reply = new DataView(new ArrayBuffer(16));
  reply.setUint32(0, kind, true);
  reply.setUint32(4, id, true);
  client.onClipboardFrame(reply.buffer);
}

test("paste waits for the latest write ACK and ignores a superseded copy", async () => {
  const { client, frames } = session(16384);
  const keys = [];
  client.sendKey = (key, down) => { keys.push([key, down]); return true; };
  const old = client.sendClipboard("第一笔", { paste: true });
  const oldId = client.clipboardPending.id;
  const latest = client.sendClipboard("第二笔", { paste: true });
  const newId = client.clipboardPending.id;
  clipboardReply(client, oldId);
  assert.equal(await old, false);
  assert.deepEqual(keys, []);
  clipboardReply(client, newId);
  assert.equal(await latest, true);
  assert.equal(frames.length, 2);
  assert.deepEqual(keys, [["ControlLeft", true], ["KeyV", true],
                          ["KeyV", false], ["ControlLeft", false]]);
});

test("Command and Control share one remote Ctrl until the last release", async () => {
  const { client } = session(16384);
  const keys = [];
  client.control = { readyState: "open", send: data => {
    const { key_value, flag } = JSON.parse(data).keyboard;
    keys.push([key_value, flag]);
  } };
  client.sendKey("MetaLeft", true, 17);
  const pending = client.sendClipboard("paste", { paste: true });
  client.sendKey("ControlRight", true, 17);
  client.sendKey("MetaLeft", false, 91);
  clipboardReply(client, client.clipboardPending.id);
  assert.equal(await pending, true);
  client.sendKey("ControlRight", false, 17);
  assert.deepEqual(keys, [[17, 0], [86, 0], [86, 1], [17, 1]]);
  keys.length = 0;
  client.sendKey("MetaRight", true, 17);
  client.sendKey("ControlLeft", true, 17);
  client.releaseKeys();
  assert.deepEqual(keys, [[17, 0], [17, 1]]);
});

test("a held Win at ACK time or a failed Ctrl down cannot send V", async () => {
  const { client } = session(16384);
  const keys = [];
  client.control = { readyState: "open", send: data => keys.push(JSON.parse(data).keyboard.key_value) };
  const pending = client.sendClipboard("paste", { paste: true });
  client.sendKey("MetaRight", true, 92);
  clipboardReply(client, client.clipboardPending.id);
  assert.equal(await pending, false);
  client.releaseKeys();
  client.control.send = data => {
    const vk = JSON.parse(data).keyboard.key_value;
    keys.push(vk);
    if (vk === 17) throw new Error("closed");
  };
  assert.equal(client.pasteRemoteClipboard(), false);
  assert.deepEqual(keys, [92, 92, 17]);
});

test("failure, focus loss and channel reset never paste the previous contents", async () => {
  const { client } = session(16384);
  let pastes = 0;
  client.pasteRemoteClipboard = () => ++pastes;
  assert.equal(await client.sendClipboard("", { paste: true }), false);
  assert.equal(await client.sendClipboard("x".repeat(131073), { paste: true }), false);
  let focused = true;
  const pending = client.sendClipboard("focus", { paste: true, active: () => focused });
  focused = false;
  clipboardReply(client, client.clipboardPending.id);
  assert.equal(await pending, false);
  const disconnected = client.sendClipboard("disconnect", { paste: true });
  client.resetClipboard();
  assert.equal(await disconnected, false);
  assert.equal(pastes, 0);
});

test("a more recent host copy stops the retry of a rejected write", async () => {
  const { client, frames } = session(16384);
  const task = client.sendClipboard("old");
  clipboardReply(client, client.clipboardPending.id, 3);
  await new Promise(resolve => setImmediate(resolve));
  const incoming = new DataView(new ArrayBuffer(17));
  incoming.setUint32(0, 1, true);
  incoming.setUint32(8, 1, true);
  incoming.setUint8(16, 65);
  client.onClipboardFrame(incoming.buffer);
  assert.equal(await task, false);
  assert.equal(frames.length, 1);
});

test("relay file allowance expires conservatively and clears on direct routing", async () => {
  const { client, frames } = session(65536);
  const channel = new EventTarget();
  client.attachQos(channel);
  const report = (share, file) => channel.dispatchEvent(new MessageEvent("message", {
    data: JSON.stringify({ type: "web_qos_status", version: 1, video_bps: 700000,
      network_bps: 1100000, queue_ms: 4, relay_share_bps: share, file_bps: file })
  }));
  report(1100000, 131072);
  const at = client.hostBudget.at;
  assert.equal(client.uploadRate(at), 131072);
  assert.equal(client.uploadRate(at + 3001), 32768);
  report(1100000, 999999);
  assert.equal(client.uploadRate(at), 131072);
  await upload(client, 1024);
  assert.equal(frames.length, 1);
  assert.ok(client.nextUploadAt > at);
  report(0, 0);
  assert.equal(client.uploadRate(performance.now()), 0);
  await upload(client, 32768);
  assert.equal(frames.length, 3);
});

test("bidirectional allowance at the network floor, malformed file report preserves video", () => {
  const { client } = session(65536);
  const channel = new EventTarget();
  client.attachQos(channel);
  for (const network of [64000, 65536]) {
    const status = { type: "web_qos_status", version: 1, network_bps: network,
      relay_share_bps: 1100000, video_bps: 50000, queue_ms: 4, file_bps: network / 16 };
    const send = data => channel.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }));
    send(status);
    const at = client.uploadAllowance.at;
    assert.equal(client.uploadRate(at), network / 16);
    send({ ...status, video_bps: 48000, file_bps: 3999 });
    assert.equal(client.hostBudget.value.videoBps, 48000);
    assert.equal(client.uploadAllowance.at, at);
    assert.equal(client.uploadRate(at + 3000), network / 16);
  }
});

test("ICE switches invalidate old zero and positive uploads even without video samples", async () => {
  const { client } = session(65536);
  const channel = new EventTarget();
  client.attachQos(channel);
  const report = (share, disabled = false) => channel.dispatchEvent(new MessageEvent("message", {
    data: JSON.stringify({ type: "web_qos_status", version: 1, video_bps: 700000,
      network_bps: 1100000, queue_ms: 4, relay_share_bps: share, file_bps: share ? 65536 : 0,
      relay_budget_disabled: disabled })
  }));
  const route = async type => {
    client.pc.getStats = async () => new Map([
      ["pair", { type: "candidate-pair", selected: true, state: "succeeded",
                 localCandidateId: "a", remoteCandidateId: "b" }],
      ["a", { candidateType: type }], ["b", { candidateType: "host" }],
    ]);
    await client.sampleStats();
  };
  await route("host");
  report(0);
  assert.equal(client.uploadRate(performance.now()), 0);
  await route("relay");
  assert.equal(client.uploadRate(performance.now()), 32768);
  report(0);
  assert.equal(client.uploadRate(performance.now()), 32768);
  report(0, true);
  assert.equal(client.uploadRate(performance.now()), 0);
  assert.equal(client.uploadRate(performance.now() + 5000), 32768);
  report(1100000);
  assert.equal(client.uploadRate(performance.now()), 65536);
  client.nextUploadAt = performance.now() + 6000;
  await route("host");
  assert.equal(client.uploadRate(performance.now()), 0);
  assert.equal(client.nextUploadAt, 0);
  await route("relay");
  assert.equal(client.uploadRate(performance.now()), 32768);
});

test("queued upload credits cannot send cancelled files on a replacement channel", async () => {
  const { client, frames } = session(65536);
  const first = {}, second = {};
  client.uploads.set(1, first);
  client.uploads.set(2, second);
  client.uploadAllowance = { at: performance.now(), relayShareBps: 1100000, fileBps: 65536 };
  const firstTurn = client.takeUploadTurn(1, first, client.file, 4096);
  const next = client.takeUploadTurn(2, second, client.file, 4096);
  assert.equal(await firstTurn, true);
  client.uploads.delete(2);
  client.file = undefined;
  assert.equal(await next, false);
  assert.equal(frames.length, 0);
});

test("display host budgets only on a fresh, valid report from the current channel", async () => {
  const { client } = session(16384);
  client.lastSessionStats = { receivedBps: 1234567 };
  const channel = new EventTarget();
  const status = { type: "web_qos_status", version: 1, video_bps: 1774000,
                   network_bps: 2200000, queue_ms: 21 };
  const report = data => channel.dispatchEvent(new MessageEvent("message", { data }));
  client.attachQos(channel);
  report("invalid");
  report(JSON.stringify({ ...status, queue_ms: -1 }));
  report(JSON.stringify({ ...status, version: 2 }));
  assert.equal((await client.getStats()).hostBudget, undefined);
  report(JSON.stringify(status));
  assert.deepEqual((await client.getStats()).hostBudget,
    { videoBps: 1774000, networkBps: 2200000, queueMs: 21 });
  assert.equal(client.lastSessionStats.receivedBps, 1234567);
  client.hostBudget.at -= 3001;
  assert.equal((await client.getStats()).hostBudget, undefined);
  client.attachQos(new EventTarget());
  report(JSON.stringify(status));
  assert.equal((await client.getStats()).hostBudget, undefined);
});
