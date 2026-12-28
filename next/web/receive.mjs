// Loaded on demand by the file panel. A browser write receipt is provisional
// until close succeeds. Never treat a download prompt as a durable receipt.
export async function receiveFile({handle,size,sha256,chunks,signal,progress,replace=false}) {
  if (!handle?.createWritable || !Number.isSafeInteger(size) || size<0 || size>32*1024*1024 ||
      !/^[0-9a-f]{64}$/.test(sha256)) throw new Error("choose-file");
  signal?.throwIfAborted();
  if (!replace && (await handle.getFile()).size) throw new Error("conflict");
  const buffer=new Uint8Array(size);
  const stream=await handle.createWritable();
  let written=0,committing=false;
  const cancel=()=>{ if (!committing) stream.abort().catch(()=>{}); };
  signal?.addEventListener("abort",cancel,{once:true});
  try {
    for await (const {offset,data} of chunks) {
      signal?.throwIfAborted();
      if (!(data instanceof Uint8Array) || offset!==written || !data.length ||
          data.length>16384 || data.length>size-written) throw new Error("invalid-block");
      buffer.set(data,offset);
      await stream.write(buffer.subarray(offset,offset+data.length));
      signal?.throwIfAborted();
      written+=data.length;
      progress?.(written);
    }
    const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",buffer));
    if (written!==size || Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("")!==sha256)
      throw new Error("invalid-content");
    signal?.throwIfAborted();
    committing=true;
    await stream.close();
    if ((await handle.getFile()).size!==written) throw new Error("write-failed");
    return {state:"complete",written};
  } catch (error) {
    try { await stream.abort(); } catch { /* may already be closed */ }
    throw error;
  } finally {
    signal?.removeEventListener("abort",cancel);
  }
}
