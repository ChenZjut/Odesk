// 07C. Only service-side evidence enters here. One durable row per admission,
// independent of how many peers, path generations or reconnects it sees.
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";
import {statSync} from "node:fs";

const require=createRequire(import.meta.url);
const DAY=86400000, OFFSET=8*3600000, SCHEMA=1, APP=0x4f443743;
const day=ms=>Math.floor((ms+OFFSET)/DAY);
const valid=n=>Number.isSafeInteger(n) && n>=0;
const kinds=["pc","mobile","web","unclassified"];
function key(binding) {
  if (!(binding instanceof Uint8Array) || binding.length!==32) throw new Error("invalid admission");
  return createHash("sha256").update("odesk/07C/session\0").update(binding).digest();
}
function route(value) {
  if (value==="direct") return 1;
  if (["udp","tcp","tls","relay"].includes(value)) return 2;
  return 0;
}
function initialize(db,start) {
  db.exec("PRAGMA busy_timeout=25; PRAGMA cache_size=-1024; PRAGMA temp_store=FILE");
  const app=db.prepare("PRAGMA application_id").get().application_id;
  const version=db.prepare("PRAGMA user_version").get().user_version;
  if (!app && !version && start!==undefined &&
      !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`CREATE TABLE collection (started_ms INTEGER NOT NULL);
        CREATE TABLE admissions (
          id BLOB PRIMARY KEY, root BLOB NOT NULL, kind TEXT NOT NULL, day INTEGER NOT NULL,
          generation INTEGER NOT NULL DEFAULT 0, initial INTEGER NOT NULL DEFAULT 0,
          last INTEGER NOT NULL DEFAULT 0, paused INTEGER NOT NULL DEFAULT 0,
          upgraded INTEGER NOT NULL DEFAULT 0, fallbacks INTEGER NOT NULL DEFAULT 0,
          duration_ms INTEGER NOT NULL DEFAULT 0, direct_ms INTEGER NOT NULL DEFAULT 0,
          relay_ms INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0,
          revision INTEGER NOT NULL DEFAULT 0
        ) WITHOUT ROWID;
        CREATE INDEX recent ON admissions(day);
        PRAGMA application_id=${APP}; PRAGMA user_version=${SCHEMA}`);
      db.prepare("INSERT INTO collection VALUES(?)").run(start);
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  } else if (app!==APP || version!==SCHEMA) throw new Error("not a 07C database");
  if (start!==undefined)
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=96; PRAGMA journal_size_limit=524288");
}

function period(row={}) {
  const {sessions=0,roots=0,initial_direct=0,initial_relay=0,relay_to_direct=0,fallbacks=0,
    duration_ms=0,direct_ms=0,relay_ms=0,closed=0,closed_ms=0}=row;
  const known=initial_direct+initial_relay;
  const ratio=(n,d)=>d?n/d:null;
  return {sessions,roots,closed,initial_direct,initial_relay,unknown:sessions-known,
    relay_to_direct,fallbacks,duration_ms,active_ms:direct_ms+relay_ms,direct_ms,relay_ms,
    avg_closed_ms:ratio(closed_ms,closed),initial_direct_rate:ratio(initial_direct,known),
    ever_direct_rate:ratio(initial_direct+relay_to_direct,known),
    relay_to_direct_rate:ratio(relay_to_direct,initial_relay),coverage:ratio(known,sessions)};
}

function summary(db,now) {
  const today=day(now);
  const {started_ms}=db.prepare("SELECT started_ms FROM collection").get();
  const output={timezone:"UTC+08:00",started_ms,as_of_ms:now,by_kind:{}};
  const windows={today:[today,today],yesterday:[today-1,today-1],last_7_days:[today-6,today]};
  for (const k of kinds) output.by_kind[k]={};
  // Recompute ratios from integer totals. Count roots across the entire period
  // (two child admissions can be on different days).
  const counts=db.prepare(`SELECT bucket, count(*) sessions,count(DISTINCT root) roots,
      sum(initial=1) initial_direct,sum(initial=2) initial_relay,sum(upgraded) relay_to_direct,
      sum(fallbacks) fallbacks,sum(duration_ms) duration_ms,sum(direct_ms) direct_ms,
      sum(relay_ms) relay_ms,sum(closed) closed,sum(closed*duration_ms) closed_ms
    FROM (SELECT root,initial,upgraded,fallbacks,duration_ms,direct_ms,relay_ms,closed,
      CASE WHEN value=0 THEN 'all' ELSE kind END bucket
      FROM admissions CROSS JOIN (SELECT 0 value UNION ALL SELECT 1)
      WHERE day BETWEEN ? AND ?) GROUP BY bucket`);
  db.exec("BEGIN");
  try {
    for (const [name,[lo,hi]] of Object.entries(windows)) {
      const rows=new Map(counts.all(lo,hi).map(r=>[r.bucket,r]));
      for (const k of ["all",...kinds]) {
        const block=k==="all"?output:output.by_kind[k];
        block[name]={...period(rows.get(k)),partial:started_ms>lo*DAY-OFFSET};
      }
    }
  } finally { db.exec("COMMIT"); }
  return output;
}

const inactive=Object.freeze({ready:()=>false,pause:()=>false,close:()=>false});
const warning=()=>console.warn("07C route statistics unavailable or incomplete");
export class RouteMeter {
  #db; #timer; #wall; #mono; #warn; #add; #find; #update; #prune; #day;
  #active=new Map();
  #faults=0;

  constructor(file,{wall=Date.now,mono=()=>performance.now(),warn=warning}={}) {
    const {DatabaseSync}=require("node:sqlite");
    this.#wall=wall;
    this.#mono=mono;
    this.#warn=warn;
    const start=wall();
    if (!valid(start)) throw new Error("invalid clock");
    const db=this.#db=new DatabaseSync(file);
    try {
      initialize(db,start);
      this.#add=db.prepare("INSERT INTO admissions(id,root,kind,day) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING");
      this.#find=db.prepare("SELECT * FROM admissions WHERE id=?");
      this.#update=db.prepare(`UPDATE admissions SET generation=?,initial=?,last=?,paused=?,
        upgraded=?,fallbacks=?,duration_ms=?,direct_ms=?,relay_ms=?,closed=?,revision=revision+1
        WHERE id=? AND revision=? AND closed=0`);
      this.#prune=db.prepare("DELETE FROM admissions WHERE day<?");
      this.#rotate(day(start));
    } catch(e) { db.close(); throw e; }
    this.#timer=setInterval(()=>this.checkpoint(),15000);
    this.#timer.unref();
  }

  #rotate(d) {
    if (this.#day!==undefined && d<=this.#day) return;
    this.#prune.run(d-7); // One extra day for delayed final reports.
    this.#day=d;
  }
  #fault() {
    if (!this.#faults++) this.#warn();
  }
  #save(r) {
    // A revision fence prevents a second process from overwriting a fresher
    // checkpoint. A closed session is never writable again.
    const {changes}=this.#update.run(r.generation,r.initial,r.last,r.paused,r.upgraded,
      r.fallbacks,r.duration_ms,r.direct_ms,r.relay_ms,r.closed,r.id,r.revision);
    if (!changes) return false;
    ++r.revision;
    return true;
  }
  session({binding,kind,root=binding,admittedAt=this.#wall()}) {
    if (!this.#db) return inactive;
    try {
      const d=day(this.#wall());
      this.#rotate(d);
      if (!valid(admittedAt) || day(admittedAt)<d-7 || day(admittedAt)>d) return inactive;
      const id=key(binding), family=key(root);
      const tag=id.toString("hex");
      const label=kinds.includes(kind)?kind:"unclassified";
      const other=this.#active.get(tag);
      if (other) return other.kind===label && family.equals(other.root)?other.api:inactive;
      const {changes}=this.#add.run(id,family,label,day(admittedAt));
      const row=this.#find.get(id);
      if (row.closed || row.kind!==label || !family.equals(row.root)) return inactive;
      let anchor=this.#mono(),dirty=false,parked=!changes;
      // After an unclean exit duplicate reports are not proof of elapsed
      // time. Only new media evidence can restart a persisted clock.
      if (!Number.isFinite(anchor)) throw new Error("invalid clock");
      const start=row.duration_ms;
      const update=(op,generation,value)=>{
        if (this.#active.get(tag)?.api!==api || row.closed) return false;
        if (op==="ready" && (!Number.isSafeInteger(generation) || generation<1 ||
            generation>0xffffffff || generation<row.generation ||
            (generation===row.generation && (row.paused || row.last || !value)))) return false;
        if (op==="pause" && row.paused) return false;
        if (parked) {
          if (op==="close") this.#active.delete(tag);
          if (op!=="ready") return false;
          anchor=this.#mono();
          parked=false;
        }
        try {
          const ms=start+Math.floor(this.#mono()-anchor);
          if (!valid(ms) || ms<row.duration_ms) throw new Error("invalid clock");
          const delta=ms-row.duration_ms;
          if (!delta && op==="checkpoint" && !dirty) return true;
          if (!row.paused && row.last===1) row.direct_ms+=delta;
          if (!row.paused && row.last===2) row.relay_ms+=delta;
          row.duration_ms=ms;
          if (op==="ready") {
            if (generation===1) row.initial=value;
            if (row.initial===2 && value===1) row.upgraded=1;
            if (generation===row.generation+1 && row.last===1 && value===2) ++row.fallbacks;
            row.generation=generation;
            row.last=value;
            row.paused=0;
          } else if (op==="pause") row.paused=1;
          else if (op==="close") row.closed=1;
          if (this.#save(row)) { dirty=false; return true; }
          this.#active.delete(tag);
        } catch { dirty=true; this.#fault(); }
        finally { if (op==="close") this.#active.delete(tag); }
        return false;
      };
      const api=Object.freeze({ready:(gen,path)=>update("ready",gen,route(path)),
        pause:()=>update("pause"),close:()=>update("close")});
      this.#active.set(tag,{api,kind:label,root:family,flush:()=>update("checkpoint")});
      return api;
    } catch { this.#fault(); return inactive; }
  }

  checkpoint() {
    if (!this.#db) return;
    for (const h of this.#active.values()) h.flush();
    try { this.#rotate(day(this.#wall())); } catch { this.#fault(); }
  }
  report() {
    this.checkpoint();
    return {...summary(this.#db,this.#wall()),write_errors:this.#faults};
  }
  close() {
    if (!this.#db) return;
    clearInterval(this.#timer);
    for (const h of this.#active.values()) h.api.close();
    try { this.#db.close(); } catch { this.#fault(); }
    this.#db=undefined;
  }
}

// A meter failure must never take down signaling or alter an approval.
export function openMeter(file) {
  try { return new RouteMeter(file); }
  catch { warning(); return undefined; }
}

export function readMeter(file,now=Date.now()) {
  if (!statSync(file).size) throw new Error("empty stats");
  const {DatabaseSync}=require("node:sqlite");
  const db=new DatabaseSync(file,{readOnly:true});
  try { initialize(db); return summary(db,now); }
  finally { db.close(); }
}

if (import.meta.url===pathToFileURL(process.argv[1]??"").href) {
  try { console.log(JSON.stringify(readMeter(process.argv[2]),null,2)); }
  catch { console.error("07C expected a readable statistics database"); process.exitCode=1; }
}
