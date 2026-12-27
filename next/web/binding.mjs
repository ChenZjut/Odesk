// Both ends independently construct the signed 04B scope. No key or grant survives a tab.
export const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2,"0")).join("");
export function unhex(text, size) {
  if (typeof text !== "string" || text.length !== size*2 || /[^0-9a-f]/.test(text))
    throw new Error("bad record");
  return Uint8Array.from(text.match(/[0-9a-f]{2}/g), x => parseInt(x,16));
}
export async function digest(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
}
export async function identity() {
  const pair = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  return {signer:pair.privateKey, raw:hex(new Uint8Array(await crypto.subtle.exportKey("raw",pair.publicKey)))};
}
export async function scope({token,id,viewOnly,offer,answer,service,host,client,visit=4}) {
  if (![1,2,4].includes(visit)) throw new Error("unexpected entry");
  const transcript = JSON.stringify(["Odesk-Web-1",token,id,viewOnly,visit,offer,answer]);
  const channel = await digest(new TextEncoder().encode(transcript));
  const data = new DataView(channel.buffer);
  const pin = key => digest(unhex(key,65));
  return {channel,service:await pin(service),host:await pin(host),client:await pin(client),
    realm:1, actor:3, visit, access:viewOnly ? 1 : 2, credential:1n,
    hostInstance:data.getBigUint64(0), instance:data.getBigUint64(8), attempt:data.getBigUint64(16),
    session:0n,generation:0,permission:0,minor:1,caps:8191};
}
export async function verify(raw, signature, challenge) {
  const key = await crypto.subtle.importKey("raw",unhex(raw,65),{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
  if (!await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,unhex(signature,64),challenge))
    throw new Error("invalid proof");
}
