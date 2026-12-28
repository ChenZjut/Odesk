// Preferences are local to a verified service, controller and host, never a
// display name or a reusable ID. No write until the native client commits.
import {createHash,randomBytes} from "node:crypto";
import {createRequire} from "node:module";
import {existsSync} from "node:fs";
import {join} from "node:path";

export const scenes=["office","performance","game"];
export function pictureStore(folder,record,report=()=>{}) {
  if (record.synthetic || record.temporary || !["id","ip"].includes(record.mode)) return;
  const hash=createHash("sha256").update("odesk-picture-v1/"+record.mode);
  for (const pin of [record.pin,record.client?.pin,record.host?.pin]) {
    if (!(pin instanceof Uint8Array) || pin.length!==32) return;
    hash.update(pin);
  }
  const key=hash.digest("hex"),path=join(folder,"picture-v1.sqlite");
  function access(write,run) {
    let db;
    try {
      if (!write && !existsSync(path)) return;
      const {DatabaseSync}=createRequire(import.meta.url)("node:sqlite");
      db=new DatabaseSync(path,{readOnly:!write});
      db.exec("PRAGMA busy_timeout=100");
      if (write) db.exec("CREATE TABLE IF NOT EXISTS picture (device TEXT PRIMARY KEY, version TEXT, scene INTEGER)");
      return run(db);
    } finally { db?.close(); }
  }
  let row;
  try { row=access(false,db=>db.prepare("SELECT version, scene FROM picture WHERE device=?").get(key)); }
  catch { report("picture-unavailable"); return; }
  let version=row?.version??"";
  return {scene:scenes[row?.scene],commit(choice) {
    if (choice!=="clear" && !/^[012]$/.test(choice)) return false;
    try {
      const next=randomBytes(12).toString("hex");
      // A tombstone also fences an older window that started without a value.
      const result=access(true,db=>db.prepare(version ?
        "UPDATE picture SET version=?,scene=? WHERE device=? AND version=?" :
        "INSERT OR IGNORE INTO picture(version,scene,device) VALUES(?,?,?)")
        .run(next,choice==="clear"?null:Number(choice),key,...(version?[version]:[])));
      if (!result.changes) { report("picture-conflict"); return false; }
      version=next;
      report(choice==="clear"?"picture-cleared":"picture-saved");
      return true;
    } catch { report("picture-unavailable"); return false; }
  }};
}
