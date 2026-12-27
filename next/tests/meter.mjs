// A fixed civil clock selects the reporting day. Only monotonic ticks
// contribute to duration. No real profiles, network access or user data.
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,readdirSync,unlinkSync,rmdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {DatabaseSync} from "node:sqlite";
import {RouteMeter,readMeter} from "../tools/meter.mjs";

const DAY=86400000,origin=Date.parse("2026-12-17T23:59:59+08:00");
const binding=i=>{const b=Buffer.alloc(32,0x67);b.writeUInt32BE(i);return b;};
let clock=0,civil=origin;
const options={wall:()=>civil,mono:()=>clock};
const entry=(i,kind="pc",root=i)=>({binding:binding(i),root:binding(root),kind});

// Abrupt termination leaves an unclosed row and no fictitious hangup time.
if (process.argv[2]==="child") {
  const db=new RouteMeter(process.argv[3],options);
  const active=db.session(entry(50));
  active.ready(1,"tcp");
  clock=15000;
  db.checkpoint();
  clock=16500;
  active.ready(2,"direct");
  process.exit(0);
}

{
  const db=new RouteMeter(":memory:",options);
  const empty=db.report().today;
  for (const field of ["coverage","initial_direct_rate","ever_direct_rate","relay_to_direct_rate","avg_closed_ms"])
    assert.equal(empty[field],null);
  const s=db.session(entry(1));
  assert.equal(s,db.session(entry(1)));
  assert.equal(db.session(entry(1,"web")).ready(1,"direct"),false);
  clock=100;
  assert(s.ready(1,"udp"));
  for (let i=0;i<10000;++i) assert.equal(s.ready(1,i%2?"udp":"direct"),false);
  clock=200;
  assert(s.ready(2,"direct"));
  assert(!s.ready(1,"udp"));
  clock=450;
  assert(s.pause());
  assert(!s.pause() && !s.ready(2,"direct"));
  clock=18450;
  assert(s.ready(3,"tls"));
  assert(!s.ready(3,"udp"));
  clock=18550;
  assert(s.ready(4,"udp")); // relay transport changed, still relayed
  clock=18650;
  assert(s.ready(5,"direct"));
  clock=18750;
  assert(s.ready(6,"relay"));
  clock=18850;
  assert(s.close() && !s.close() && !s.ready(7,"direct"));
  const p=db.report().today;
  assert.deepEqual([p.sessions,p.roots,p.closed,p.relay_to_direct,p.fallbacks],[1,1,1,1,2]);
  assert.deepEqual([p.initial_direct_rate,p.ever_direct_rate,p.relay_to_direct_rate,p.coverage],[0,1,1,1]);
  assert.deepEqual([p.duration_ms,p.active_ms,p.direct_ms,p.relay_ms],[18850,750,350,400]);
  clock+=100;
  db.session(entry(1)).close();
  assert.deepEqual(db.report().today,p);
  db.close();
}

// Two real admissions under one original attempt. A relay upgrade after local
// midnight belongs to yesterday. Daily percentages must not be averaged.
{
  const db=new RouteMeter(":memory:",options);
  const first=db.session(entry(2));
  first.ready(1,"udp");
  civil+=1001;
  clock+=100;
  first.ready(2,"direct");
  first.close();
  const child=db.session(entry(3,"pc",2));
  child.ready(1,"direct");
  child.ready(2,"udp");
  child.ready(3,"direct");
  child.close();
  const mobile=db.session(entry(4,"mobile"));
  mobile.ready(1,"tcp");
  mobile.close();
  const web=db.session(entry(5,"web"));
  web.ready(1,"direct");
  web.close();
  db.session(entry(6,"legacy")).close();
  const report=db.report(),week=report.last_7_days;
  assert.equal(report.yesterday.relay_to_direct,1);
  assert.equal(report.today.relay_to_direct,0);
  assert.equal(report.today.fallbacks,1);
  assert.equal(report.today.initial_direct_rate,2/3);
  assert.deepEqual([week.sessions,week.roots,week.unknown],[5,4,1]);
  assert.deepEqual([week.initial_direct_rate,week.ever_direct_rate,week.relay_to_direct_rate,week.coverage],
    [2/4,3/4,1/2,4/5]);
  assert.equal(report.by_kind.pc.last_7_days.roots,1);
  assert.equal(report.by_kind.web.today.initial_direct_rate,1);
  assert.equal(report.by_kind.mobile.today.relay_to_direct_rate,0);
  assert.equal(report.by_kind.unclassified.today.unknown,1);
  assert.equal(Object.values(report.by_kind).reduce((n,k)=>n+k.today.sessions,0),report.today.sessions);
  assert.equal(report.today.partial,false);
  assert.equal(report.yesterday.partial,true);
  civil+=6*DAY;
  assert.equal(db.report().last_7_days.sessions,4);
  civil+=2*DAY;
  assert.equal(db.report().last_7_days.sessions,0);
  assert(!db.session({...entry(2),admittedAt:origin}).ready(1,"direct"));
  db.close();
}

const dir=mkdtempSync(join(tmpdir(),"odesk-07c-")),file=join(dir,"stats.sqlite");
try {
  civil=origin;
  clock=0;
  const run=spawnSync(process.execPath,[process.argv[1],"child",file],{timeout:15000,encoding:"utf8",windowsHide:true});
  assert.equal(run.status,0,run.error?.message??run.stderr);
  // Reopen after a process exit. The first path, change, duration and session
  // are atomic. No dependence on the wall time between writer processes.
  civil+=30000;
  const db=new RouteMeter(file,options);
  const before=readMeter(file,civil).yesterday;
  assert.deepEqual([before.sessions,before.closed,before.duration_ms,before.relay_to_direct],[1,0,16500,1]);
  const recovered=db.session(entry(50));
  assert(!recovered.ready(1,"udp") && !recovered.ready(2,"direct"));
  clock=500;
  assert.deepEqual(db.report().yesterday,before);
  assert(recovered.ready(3,"udp"));
  clock=1000;
  recovered.close();
  db.close();
  const second=new RouteMeter(file,options);
  second.session(entry(50)).close();
  const replay=second.report().yesterday;
  assert.deepEqual([replay.sessions,replay.closed,replay.duration_ms,replay.fallbacks,replay.relay_to_direct],
    [1,1,17000,1,1]);
  assert.equal(second.report().today.sessions,0);
  second.close();
  // A long-delayed second writer cannot overwrite a newer closed revision.
  const a=new RouteMeter(file,options),b=new RouteMeter(file,options);
  const first=a.session(entry(51)),late=b.session(entry(51));
  first.ready(1,"direct");
  first.close();
  assert(!late.ready(1,"udp"));
  b.close();
  a.close();
  assert.equal(readMeter(file,civil).today.initial_direct,1);
  assert(!readFileSync(file).includes(binding(51)));
  assert(!JSON.stringify(readMeter(file,civil)).includes(binding(51).toString("hex")));
  // Never initialize route tables in an unrelated/legacy SQLite database.
  const foreign=join(dir,"other.sqlite");
  const writer=new DatabaseSync(foreign);
  writer.exec("CREATE TABLE unrelated(x)");
  writer.close();
  const bytes=readFileSync(foreign);
  assert.throws(()=>new RouteMeter(foreign),/not a 07C/);
  assert.deepEqual(readFileSync(foreign),bytes);
} finally {
  for (const name of readdirSync(dir)) unlinkSync(join(dir,name));
  rmdirSync(dir);
}
console.log("07C ratios, generations, durations, CST rollover, root attempts, crash replay and isolation passed");
