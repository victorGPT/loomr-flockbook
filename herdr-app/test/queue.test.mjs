// Composer Queue / Steer: Enter queues while the agent works, sends now otherwise; ⌘Enter and "Send now" steer;
// the queue goes out one message per working → idle stop, after a settle, never twice.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fake, reset } from "./stub/herdr.mjs";
import { textOf, byId } from "./stub/ui.mjs";
import { fakeCx } from "./fake-cx.mjs";
import { agent, space } from "./fixtures.mjs";
import { Composer, QUEUE_TICK_MS, EDIT_FULL } from "../mods/loomr/composer.js";
import { queueStep, queueLabel, queuePreview, isWorking, QUEUE_SETTLE_MS } from "../mods/loomr/pure.js";

const jl = (...lines) => ({ code: 0, stdout: lines.map((l) => JSON.stringify(l)).join("\n") + "\n", stderr: "" });
const header = (command) => ({ type: "header", protocol: 1, sidecar: "0.1.0", command });
const end = { type: "end", ok: true };
const T = new Proxy({}, { get: (_t, k) => `#${k}` });

let sent, gate;
beforeEach(() => {
  reset(); sent = []; gate = null;
  fake.spaces = [space()];
  fake.agents = [agent("t1", "idle"), agent("t2", "idle")];
  fake.panes = [{ terminal: "t1", cwd: "/home/test/w/app", branch: "main", status: "idle" }];
  fake.exec = (cmd, args) => {
    if (args[0] !== "send") return jl(header(args[0]), end);
    sent.push(args[4]);
    const reply = () => jl(header("send"), { type: "done", result: fake.sendResult ?? "sent", message: null }, end);
    return gate ? gate.then(reply) : reply();
  };
});
const status = (s, address = "t1") => { fake.agents.find((a) => a.address === address).status = s; };
const setup = () => { const cx = fakeCx(); const c = new Composer(cx); const b = c.box(fake.agents[0]); return { cx, c, b }; };
const enter = async (c, cx, text, e = {}) => { c.input.set_value(text); c.input._h.submit(e, cx); await cx.settle(); };
const strip = (c) => byId(c.render(fake.agents[0], T), "queue");

test("pure: queueStep arms on working, waits the settle on idle/done, sends once per stop; blocked or gone waits", () => {
  assert.equal(QUEUE_SETTLE_MS, 300);
  assert.deepEqual([isWorking("working"), isWorking("idle"), isWorking(null)], [true, false, false]);
  let s = queueStep(undefined, "idle", 0);
  assert.deepEqual(s, { st: { armed: false, idleAt: null }, flush: false }, "idle without a working spell: nothing");
  s = queueStep(s.st, "working", 10); assert.deepEqual(s.st, { armed: true, idleAt: null });
  s = queueStep(s.st, "idle", 100); assert.deepEqual(s, { st: { armed: true, idleAt: 100 }, flush: false });
  s = queueStep(s.st, "idle", 399); assert.equal(s.flush, false);
  s = queueStep(s.st, "done", 400); assert.deepEqual(s, { st: { armed: false, idleAt: null }, flush: true });
  s = queueStep(s.st, "idle", 5000); assert.equal(s.flush, false, "one send per stop");
  // A working blip inside the settle starts it over; blocked (a question on screen) and gone never flush.
  s = queueStep({ armed: true, idleAt: 0 }, "working", 200); s = queueStep(s.st, "idle", 250); s = queueStep(s.st, "idle", 500);
  assert.equal(s.flush, false); assert.equal(queueStep(s.st, "idle", 550).flush, true);
  for (const g of ["blocked", null, undefined]) assert.deepEqual(queueStep({ armed: true, idleAt: 0 }, g, 9999), { st: { armed: true, idleAt: null }, flush: false });
  assert.equal(queueLabel(2), "Queued (2) · Sends when idle");
  assert.equal(queuePreview({ text: "  fix the\n\nlogin   page  " }), "fix the login page");
  assert.equal(queuePreview({ text: "x".repeat(200) }, 20), "x".repeat(19) + "…");
  assert.equal(queuePreview({ text: "", files: ["/tmp/a.png", "/w/b c.txt"] }), "a.png, b c.txt");
});

test("idle or done: Enter sends at once, as before; no queue", async () => {
  const { cx, c, b } = setup();
  for (const s of ["idle", "done", "blocked"]) {
    status(s); await enter(c, cx, `hi ${s}\n`);
    assert.equal(sent.at(-1), `hi ${s}`); assert.equal(b.input.value(), ""); assert.deepEqual(c.queueOf("t1"), []);
  }
  assert.equal(strip(c), null);
  assert.ok(cx.timers.some((x) => x.ms === QUEUE_TICK_MS), "the queue ticks");
});

test("working: Enter queues text and files and clears the box; the strip shows the count, preview and actions", async () => {
  const { cx, c, b } = setup();
  status("working");
  c.addFiles(["/tmp/a.png"], cx);
  await enter(c, cx, "first\n");
  await enter(c, cx, "second line one\nline two\n");
  assert.deepEqual(sent, [], "nothing went into the busy terminal");
  assert.equal(b.input.value(), ""); assert.deepEqual(b.files, []); assert.equal(c.empty, true);
  assert.deepEqual(c.queueOf("t1").map((x) => [x.text, x.files]), [["first", ["/tmp/a.png"]], ["second line one\nline two", []]]);
  const el = strip(c);
  assert.match(textOf(byId(el, "queue-head")), /^Queued \(2\) · Sends when idle$/);
  const [q1, q2] = c.queueOf("t1");
  assert.equal(textOf(byId(el, `queue-item-${q2.id}`)), "second line one line two Send now Edit ×");
  for (const k of ["send", "edit", "drop"]) assert.ok(byId(el, `queue-${k}-${q1.id}`));
  // Paper: no border, no shadow on the strip.
  assert.equal(el._a.border, undefined); assert.equal(el._a.shadow_sm, undefined);
  // The hint under a non-empty box while working.
  c.input.set_value("draft");
  assert.match(textOf(byId(c.render(fake.agents[0], T), "queue-hint")), /queues · ⌘↩ sends now/);
  status("idle");
  assert.equal(byId(c.render(fake.agents[0], T), "queue-hint"), null);
  // Another agent's queue is its own.
  c.box(fake.agents[1]);
  assert.equal(byId(c.render(fake.agents[1], T), "queue"), null);
});

test("steer: ⌘Enter sends now while working; Send now sends a queued one; Edit pulls it back; × drops it", async () => {
  const { cx, c, b } = setup();
  status("working");
  await enter(c, cx, "steer me\n", { secondary: true });
  assert.deepEqual(sent, ["steer me"]); assert.deepEqual(c.queueOf("t1"), []);
  await enter(c, cx, "a\n"); await enter(c, cx, "b\n"); await enter(c, cx, "c\n");
  let [qa, qb, qc] = c.queueOf("t1");
  // Send now (the strip's button) for b.
  byId(strip(c), `queue-send-${qb.id}`)._h.on_click({}, cx); await cx.settle();
  assert.deepEqual(sent, ["steer me", "b"]);
  assert.deepEqual(c.queueOf("t1").map((x) => x.text), ["a", "c"]);
  // Edit with text in the box: a note, nothing moves.
  b.input.set_value("typing");
  byId(strip(c), `queue-edit-${qa.id}`)._h.on_click({}, cx);
  assert.equal(c.note.text, EDIT_FULL); assert.equal(c.queueOf("t1").length, 2); assert.equal(b.input.value(), "typing");
  // Edit with an empty box: back into the box, out of the queue.
  b.input.set_value("");
  byId(strip(c), `queue-edit-${qa.id}`)._h.on_click({}, cx);
  assert.equal(b.input.value(), "a"); assert.equal(c.empty, false); assert.deepEqual(c.queueOf("t1").map((x) => x.text), ["c"]);
  // ×: dropped; the strip goes away with the last one.
  byId(strip(c), `queue-drop-${qc.id}`)._h.on_click({}, cx);
  assert.deepEqual(c.queueOf("t1"), []); assert.equal(strip(c), null);
  assert.deepEqual(sent, ["steer me", "b"]);
});

test("auto-flush: working → idle sends the next one after the settle, once; the next waits for the next stop", async () => {
  const { cx, c } = setup();
  status("working");
  await enter(c, cx, "one\n"); await enter(c, cx, "two\n");
  const tick = async (now) => { c.tickQueue(cx, now); await cx.settle(); };
  await tick(1000); assert.deepEqual(sent, [], "still working");
  status("idle");
  await tick(2000); await tick(2299); assert.deepEqual(sent, [], "settling");
  await tick(2300); assert.deepEqual(sent, ["one"]);
  for (let k = 1; k <= 20; k++) await tick(2300 + k * 100);
  assert.deepEqual(sent, ["one"], "idle on: no second send without a new working spell");
  status("working"); await tick(5000);
  status("done"); await tick(5100); await tick(5400);
  assert.deepEqual(sent, ["one", "two"]);
  assert.deepEqual(c.queueOf("t1"), []);
  assert.equal(c.queues.size, 0);
});

test("single flight: a send in flight is never doubled by ticks or Send now; a failed send goes back and waits", async () => {
  const { cx, c } = setup();
  status("working");
  await enter(c, cx, "one\n"); await enter(c, cx, "two\n");
  let open; gate = new Promise((r) => { open = r; });
  status("idle");
  c.tickQueue(cx, 0); c.tickQueue(cx, 300);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(sent, ["one"]);
  assert.ok(c.flushing.has("t1"));
  // While it is in flight: another stop, more ticks and a Send now on the next item send nothing more.
  status("working"); c.tickQueue(cx, 400); status("idle"); c.tickQueue(cx, 500); c.tickQueue(cx, 900);
  assert.equal(await c.sendQueued("t1", c.queueOf("t1")[0].id, cx), false);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(sent, ["one"]);
  open(); gate = null; await cx.settle(); await new Promise((r) => setTimeout(r, 5));
  assert.equal(c.flushing.size, 0);
  // The stop seen during the flight is kept: the next tick after the settle sends "two".
  c.tickQueue(cx, 1000); c.tickQueue(cx, 1300); await cx.settle();
  assert.deepEqual(sent, ["one", "two"]);
  // A failed send: back in its place, a note, no retry until the next stop.
  status("working"); await enter(c, cx, "three\n");
  fake.sendResult = "failed";
  status("idle"); c.tickQueue(cx, 2000); c.tickQueue(cx, 2300); await cx.settle();
  assert.deepEqual(sent, ["one", "two", "three"]);
  assert.deepEqual(c.queueOf("t1").map((x) => x.text), ["three"]);
  assert.equal(c.note.bad, true);
  for (let k = 0; k < 10; k++) c.tickQueue(cx, 3000 + k * 400);
  await cx.settle();
  assert.equal(sent.length, 3, "no loop on a failure");
  fake.sendResult = undefined;
});

test("an agent that goes away: the queue stays, ticks do not throw or send; it reappears working → idle and flushes", async () => {
  const { cx, c } = setup();
  status("working");
  await enter(c, cx, "later\n");
  const kept = fake.agents;
  fake.agents = [];
  assert.doesNotThrow(() => { for (let k = 0; k < 10; k++) c.tickQueue(cx, k * 400); });
  await cx.settle();
  assert.deepEqual(sent, []); assert.equal(c.queueOf("t1").length, 1);
  assert.doesNotThrow(() => c.render(kept[0], T));
  fake.agents = kept; status("idle");
  c.tickQueue(cx, 10000); c.tickQueue(cx, 10300); await cx.settle();
  assert.deepEqual(sent, ["later"], "armed from the working spell before it went away");
});
