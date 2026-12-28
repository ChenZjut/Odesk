// One pair of processes, twenty independent authenticated lifetimes. No real
// desktop, clipboard, keyboard or pointer access is linked into screen_test.
import assert from "node:assert/strict";
import {join,resolve} from "node:path";
import {pair} from "../tools/screen.mjs";

const out = resolve(process.argv[2]);
const binary = join(out,process.platform === "win32" ? "screen_test.exe" : "screen_test");
const samples = {host:[],viewer:[]};
const rounds = Array.from({length:20},(_,i) => [i%2 ? "client-close" : "control", i%4 < 2, true]);
await pair(out,binary,rounds,(mode,h,c) => {
  assert.equal(h.opens,1);
  assert.equal(c.opens,0);
  assert.equal(c.frames,7);
  assert.equal(h.packets,c.packets);
  assert.equal(c.changes,4);
  if (mode === "client-close") {
    // Cancel can overtake the final presentation feedback across streams.
    assert.ok(h.frames === 6 || h.frames === 7);
    assert.equal(c.lifecycle.reason,"cancelled");
    assert.equal(h.lifecycle.reason,"cancelled");
    assert.equal(h.lifecycle.confirmed,1);
  } else {
    assert.equal(h.frames,7);
    assert.equal(h.lifecycle.reason,"stopped");
    assert.equal(c.lifecycle.reason,"stopped");
  }
  samples.host.push(h.lifecycle);
  samples.viewer.push(c.lifecycle);
  console.log("05C round",samples.host.length,mode,"handles",h.lifecycle.handles,c.lifecycle.handles,
              "resident KiB",h.lifecycle.kib,c.lifecycle.kib);
});
for (const [role,rows] of Object.entries(samples)) {
  assert.equal(rows.length,20);
  assert.equal(new Set(rows.map(s => s.pid)).size,1);
  for (const [key,limit] of [["handles",8],["kib",64*1024]]) {
    const values = rows.map(s => s[key]);
    assert.ok(values.every(v => Number.isSafeInteger(v) && v > 0));
    const mean = v => Math.round(v.reduce((a,b) => a+b,0)/v.length);
    const warm = mean(values.slice(4,8)), tail = mean(values.slice(-4));
    console.log(role,key,"warm",warm,"tail",tail,"peak",Math.max(...values));
    assert.ok(tail-warm <= limit,role+" "+key+" grew after warmup");
  }
}

const faults = ["cancel-first","recover","bad-frame","late-first","no-picture","silent"];
await pair(out,binary,faults.map(mode => [mode,false]),(mode,h,c) => {
  const a = h.lifecycle, b = c.lifecycle;
  console.log("05C",mode,a.reason,b.reason,"requests",a.requests,b.requests,"presented",c.frames);
  if (mode==="recover" || mode==="bad-frame") {
    assert.ok(c.presentation.decoded>c.frames);
    assert.equal(c.presentation.presented,c.frames);
  }
  assert.equal(h.opens,1);
  assert.equal(a.requests,mode === "cancel-first" ? 0 : 1);
  assert.equal(b.requests,a.requests);
  if (mode === "cancel-first") {
    assert.equal(a.reason,"cancelled");
    assert.equal(b.reason,"cancelled");
    assert.equal(a.confirmed,1);
    assert.equal(c.frames,0);
    assert.equal(h.packets,0);
  } else if (mode === "recover" || mode === "late-first") {
    assert.equal(c.frames,mode === "recover" ? 6 : 7);
    assert.equal(h.frames,c.frames);
    assert.ok(c.keys >= 4 && h.keys >= c.keys);
    assert.equal(b.reason,"stopped");
  } else if (mode === "silent") {
    assert.equal(c.frames,1);
    assert.equal(b.reason,"offline");
  } else {
    assert.equal(c.frames,0);
    assert.equal(h.frames,0);
    assert.equal(b.reason,mode === "bad-frame" ? "media_error" : "first_timeout");
  }
});
if (!process.exitCode) console.log("05C passed: 20 consecutive sessions and",faults.length,"failure paths");

// With control heartbeats intact, distinguish an idle source from a reset
// that never delivers a new picture and a partially delivered access unit.
const stalls = ["static","stall-source","stall-packet","stall-timeout"];
await pair(out,binary,stalls.map(mode => [mode,true,mode==="stall-packet"]),(mode,h,c) => {
  const a = h.lifecycle, b = c.lifecycle;
  console.log("07B",mode,a.reason,b.reason,"requests",a.requests,b.requests,
              "freezes",b.freezes,"presented",c.frames);
  assert.equal(h.opens,1);
  assert.equal(a.requests,mode==="static" ? 0 : 1);
  assert.equal(b.requests,a.requests);
  assert.equal(b.freezes,mode==="stall-packet" ? 1 : 0);
  if (mode==="static") assert.equal(c.presentation.freezeMs,0);
  if (mode==="stall-packet") assert.ok(c.presentation.freezeMs>=250);
  assert.equal(c.frames,mode==="stall-timeout" ? 1 : mode==="stall-packet" ? 6 : 7);
  assert.equal(h.frames,c.frames);
  assert.equal(b.reason,mode==="stall-timeout" ? "media_error" : "stopped");
  if (mode!=="stall-timeout") assert.ok(c.keys>=4);
});
