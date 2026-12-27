// All expected values must come from the local attempt, pinned keys and negotiated channel.
export async function signLogin(privateKey, challenge, expected) {
  if (!(challenge instanceof Uint8Array) || challenge.byteLength !== 228 ||
      new TextDecoder().decode(challenge.subarray(0, 10)) !== "OD-LOGIN-1" ||
      !challenge.subarray(10, 42).some(Boolean)) throw new Error("invalid login challenge");
  const msg = challenge.slice();
  const data = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
  let offset = 42;
  for (const field of ["channel", "service", "host", "client"]) {
    const pin = expected[field];
    if (!(pin instanceof Uint8Array) || pin.length !== 32 || !pin.some(Boolean) ||
        !pin.every((byte, i) => byte === msg[offset + i])) throw new Error("unexpected identity");
    offset += 32;
  }
  for (const field of ["realm", "actor", "visit", "access"]) {
    if (msg[offset++] !== expected[field]) throw new Error("unexpected entry");
  }
  for (const field of ["hostInstance", "instance", "credential", "attempt", "session"]) {
    if (data.getBigUint64(offset) !== expected[field]) throw new Error("unexpected session");
    offset += 8;
  }
  if (data.getUint32(offset) !== expected.generation || data.getUint32(offset+4) !== expected.permission ||
      msg[offset+8] !== 1 || msg[offset+9] !== expected.minor ||
      data.getUint32(offset+10) !== expected.caps) throw new Error("unexpected negotiation");
  return new Uint8Array(await crypto.subtle.sign({name:"ECDSA", hash:"SHA-256"}, privateKey, msg));
}
