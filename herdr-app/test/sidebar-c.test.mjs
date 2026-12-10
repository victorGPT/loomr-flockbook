// Sidebar scheme C: cross-directory child workers under their parent ORCH, and the collapsible "▾ N / ▸ N" subtree count.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fake, log, reset } from "./stub/herdr.mjs";
import { textOf, byId } from "./stub/ui.mjs";
import { fakeCx } from "./fake-cx.mjs";
import { agent, space } from "./fixtures.mjs";
import { linkedKids, treeRows, descendantCounts, foldTree, foldMark, sideLayout, SIDE_GROUP_GAP, SIDE_KID_PL } from "../mods/loomr/pure.js";
import { sideRows, KEY_FOLDED, toggleFold } from "../mods/loomr/loomr.js";
import { SideView } from "../mods/loomr/side.js";
import { KEY_AGENT } from "../mods/loomr/state.js";

const AGY = { key: "antigravity", name: "Antigravity" }, CC = { key: "claude", name: "Claude Code" };
const tb = (id, index, extra = {}) => ({ id, index, name: String(index), named: false, active: false, status: "idle", panes: 1, settled: false, ...extra });
const render = () => new SideView(fakeCx()).render(fakeCx());
const slots = (el, id) => (byId(el, `${id}-tree`)?.kids ?? []).filter((k) => /-line-\d+$/.test(k._a.id ?? ""))
  .map((k) => (k._a.border_b != null ? "╰" : k._a.border_l != null ? "│" : ""));
const treeBits = (row) => {
  const out = [];
  const walk = (e) => {
    if (!e || typeof e !== "object") return;
    if (e !== row && (/-(line|rail|elbow|branch|tree)/.test(e._a?.id ?? "") || e._a?.border_l != null || e._a?.border_b != null)) out.push(e._a?.id ?? e.tag);
    (e.kids ?? []).forEach(walk);
  };
  walk(row);
  return out;
};
const rowIds = (el) => byId(el, "side-tabs").kids.slice(1).map((k) => k._a.id);

beforeEach(() => reset());

test("linkedKids: live descendants at any depth, parent before child, nothing listed twice, unrelated and exited left out", () => {
  const terms = [
    { address: "g1", parent: "w1", state: "live" },          // grandchild listed before its parent: still found
    { address: "w1", parent: "hc:orch", state: "live" },
    { address: "w2", parent: "orch" },                        // no state: live
    { address: "dead", parent: "orch", state: "exited" },
    { address: "dg", parent: "dead", state: "live" },         // under an exited parent: unreachable
    { address: "x", parent: "other", state: "live" },         // another tree
    { address: "same", parent: "orch", state: "live" },       // already listed
    { address: "orch", state: "live" },
    { address: "c1", parent: "c2", state: "live" }, { address: "c2", parent: "c1", state: "live" },  // a cycle off the tree
  ];
  const out = linkedKids(["orch", "same"], terms);
  assert.deepEqual(out.map((k) => [k.key, k.parent]), [["w1", "orch"], ["w2", "orch"], ["g1", "w1"]]);
  assert.equal(out[0].term, terms[1]);
  assert.deepEqual(linkedKids([], terms), []);
  assert.deepEqual(linkedKids(["orch"], undefined), []);
  // Fed to treeRows, they hang under their parents at the right depth.
  const rows = treeRows([{ key: "orch", orch: true }, { key: "solo" }, ...out]);
  assert.deepEqual(rows.map((r) => `${r.key}:${r.depth}`), ["orch:0", "w1:1", "g1:2", "w2:1", "solo:0"]);
});

// nawaban (active): ORCH t-orch and a same-space worker. loomr-xxx (a sibling worktree's space): worker t-x1 of t-orch,
// and its grandchild t-x2 in a third space; t-sh, a terminal with no agent under t-x1. roubao: its own ORCH and
// worker, unrelated. A settled tab of nawaban hides t-old though its parent is t-orch.
function world() {
  fake.spaces = [
    space("naw", { name: "nawaban", tabs: [tb("naw/1", 1, { active: true }), tb("naw/2", 2), tb("naw/3", 3, { settled: true })] }),
    space("lx", { name: "loomr-xxx", active: false, tabs: [tb("lx/1", 1, { status: "working" })] }),
    space("lf", { name: "loomr-flockbook-yyy", active: false, tabs: [tb("lf/1", 1, { status: "done" })] }),
    space("rb", { name: "roubao", active: false, tabs: [tb("rb/1", 1), tb("rb/2", 2)] }),
  ];
  fake.agents = [
    agent("hc:t-orch", "idle", { space: "naw", tab: "naw/1", program: AGY }),
    agent("hc:t-w", "working", { space: "naw", tab: "naw/2", program: CC }),
    agent("hc:t-old", "done", { space: "naw", tab: "naw/3", program: CC }),
    agent("hc:t-x1", "working", { space: "lx", space_name: "loomr-xxx", tab: "lx/1", program: CC }),
    agent("hc:t-x2", "done", { space: "lf", space_name: "loomr-flockbook-yyy", tab: "lf/1", program: CC }),
    agent("hc:t-rb", "idle", { space: "rb", tab: "rb/1", program: CC }),
    agent("hc:t-rbw", "working", { space: "rb", tab: "rb/2", program: CC }),
  ];
  fake.terminals = [
    { address: "t-orch", agent: "antigravity", state: "live" },
    { address: "t-w", agent: "claude-code", name: "same-space", parent: "t-orch", state: "live" },
    { address: "t-old", agent: "claude-code", name: "settled", parent: "t-orch", state: "live" },
    { address: "t-x1", agent: "claude-code", name: "loomr-xxx-worker", cwd: "/Users/v/loomr-xxx", parent: "t-orch", state: "live", status: "working" },
    { address: "t-x2", agent: "claude-code", cwd: "/Users/v/loomr-flockbook-yyy", parent: "hc:t-x1", state: "live", status: "done" },
    { address: "t-sh", name: "build-watch", parent: "t-x1", state: "live", status: null },
    { address: "t-rb", agent: "claude-code", state: "live" },
    { address: "t-rbw", agent: "claude-code", name: "roubao-site", parent: "t-rb", state: "live" },
  ];
}

test("sideRows: workers in sibling-worktree spaces hang under their ORCH, multi-level, no duplicates, other trees out", () => {
  world();
  const rows = sideRows();
  assert.deepEqual(rows.map((r) => [r.key, r.depth, Boolean(r.ext)]), [
    ["t-orch", 0, false], ["t-w", 1, false], ["t-x1", 1, true], ["t-x2", 2, true], ["t-sh", 2, true],
  ]);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, "each node once");
  assert.ok(!rows.some((r) => ["t-rb", "t-rbw", "t-old"].includes(r.key)), "roubao's tree and the settled tab stay out");
  assert.equal(rows[2].tab.id, "lx/1", "an ext agent carries its own tab");
  assert.equal(rows[4].agent, null, "a terminal with no agent still shows");

  const el = render();
  const ids = ["side-tab-naw/1", "side-tab-naw/2", "side-agent-t-x1", "side-agent-t-x2", "side-agent-t-sh"];
  assert.deepEqual(rowIds(el), ids);
  assert.deepEqual(ids.map((id) => byId(el, id)._a.pl), [10, SIDE_KID_PL, SIDE_KID_PL, SIDE_KID_PL, SIDE_KID_PL]);
  assert.deepEqual(ids.map((id) => byId(el, id)._a.h), [30, 26, 26, 26, 26]);
  // Names, never raw addresses: the HC name, else the worktree folder.
  assert.match(textOf(byId(el, "side-agent-t-x1")), /loomr-xxx-worker/);
  assert.match(textOf(byId(el, "side-agent-t-x2")), /loomr-flockbook-yyy/);
  assert.match(textOf(byId(el, "side-agent-t-sh")), /build-watch/);
  for (const id of ids.slice(2)) assert.doesNotMatch(textOf(byId(el, id)), /\bt-(x1|x2|sh)\b/);
  // Status marks: the agent's own status (spinner while working, check when done), a ring for a plain terminal.
  const mark = (id) => byId(el, `${id}-tree`).kids.at(-1).kids[0];
  assert.equal(mark("side-agent-t-x1").tag, "svg"); assert.match(mark("side-agent-t-x1")._a.path, /spinner/);
  assert.match(mark("side-agent-t-x2")._a.path, /check/);
  assert.equal(mark("side-agent-t-sh").tag, "div");
  assert.equal(byId(el, "side-agent-t-x1")._a.bg, undefined, "an ext row is never the selected one");
  // Stock tree lines: t-x1 is naw/1's last child, so its kids' first slot is empty ("").
  assert.deepEqual(ids.map((id) => slots(el, id)), [[], ["╰"], ["╰"], ["", "╰"], ["", "╰"]]);
  for (const id of ["side-tab-naw/1"]) assert.deepEqual(treeBits(byId(el, id)), [], "a parent row draws no line");
  assert.deepEqual(treeBits(byId(el, "side-agent-t-x1")).filter((b) => /-line-/.test(b)), ["side-agent-t-x1-line-0"], "a parent kid: only its own ╰, no stub down");
});

test("clicks on cross-directory rows: an agent opens in its own space and tab; a plain terminal opens its terminal window", () => {
  world();
  const el = render();
  byId(el, "side-agent-t-x2")._h.on_click({}, fakeCx());
  assert.deepEqual(log.run, [["space.select", { id: "lf" }], ["tab.select", { id: "lf/1" }], ["agent.focus", { terminal: "hc:t-x2" }],
    ["layout.select", { stack: "screen", child: "chat" }]]);
  assert.equal(fake.shared[KEY_AGENT], "hc:t-x2");
  log.run = [];
  byId(el, "side-agent-t-sh")._h.on_click({}, fakeCx());
  assert.deepEqual(log.run, []);
  const o = log.overlays.at(-1);
  assert.equal(o.key, "flockbook-terminal");
  assert.equal(o.layout.children[1].content.terminal, "t-sh");
  assert.equal(o.layout.children[0].content.props.name, "build-watch");
  // Right-click: open that terminal only.
  byId(render(), "side-agent-t-x1")._h.on_mouse_down_right({}, { stop_propagation() {} });
  assert.deepEqual(log.overlays.at(-1).props.items, [{ label: "Open terminal", act: "terminal", args: { address: "hc:t-x1" } }]);
});

test("descendantCounts, foldTree and foldMark: totals per row, collapse hides the whole subtree, empty rows never fold", () => {
  const rows = treeRows([{ key: "o", orch: true }, { key: "a", parent: "o" }, { key: "b", parent: "o" }, { key: "b1", parent: "b" },
    { key: "b2", parent: "b" }, { key: "c", parent: "o" }, { key: "s" }, { key: "s1", parent: "s" }]);
  assert.deepEqual(rows.map((r) => r.key), ["o", "a", "b", "b1", "b2", "c", "s", "s1"]);
  assert.deepEqual(descendantCounts(rows), [5, 0, 2, 0, 0, 0, 1, 0]);
  const open = foldTree(rows);
  assert.deepEqual(open.map((r) => [r.key, r.count, r.collapsed]), [["o", 5, false], ["a", 0, false], ["b", 2, false], ["b1", 0, false],
    ["b2", 0, false], ["c", 0, false], ["s", 1, false], ["s1", 0, false]], "default: everything expanded");
  const keys = (s) => foldTree(rows, new Set(s)).map((r) => r.key);
  assert.deepEqual(keys(["b"]), ["o", "a", "b", "c", "s", "s1"]);
  assert.deepEqual(keys(["o"]), ["o", "s", "s1"]);
  assert.deepEqual(keys(["o", "b"]), ["o", "s", "s1"], "a fold inside a folded subtree changes nothing");
  assert.deepEqual(keys(["a", "c", "s1"]), keys([]), "a row with nothing under it never folds");
  const shut = foldTree(rows, new Set(["o"]));
  assert.deepEqual([shut[0].count, shut[0].collapsed], [5, true], "the count stays the whole subtree's");
  assert.deepEqual([foldMark(5), foldMark(5, true)], ["▾ 5", "▸ 5"]);
  // Tree lines on the shown rows: a collapsed parent's kids and squad gap go; a parent row never draws a line.
  const L = sideLayout(foldTree(rows, new Set(["o"])));
  assert.deepEqual(L.map((r) => r.lines), [[], [], ["└"]]);
  assert.deepEqual(L.map((r) => r.gap), [0, 0, 0]);
  const Lb = sideLayout(foldTree(rows, new Set(["b"])));
  assert.deepEqual(Lb.map((r) => r.lines), [[], ["├"], ["├"], ["└"], [], ["└"]], "folded b: a plain ├, nothing hangs under it");
  assert.deepEqual(Lb.map((r) => r.gap), [0, 0, 0, SIDE_GROUP_GAP, 0, 0]);
  const Lo = sideLayout(open);
  assert.deepEqual(Lo.map((r) => r.lines), [[], ["├"], ["├"], ["│", "├"], ["│", "└"], ["└"], [], ["└"]]);
});

test("sidebar fold toggle: ▾ N on rows with workers, click collapses without switching tabs, ▸ N, click again expands", () => {
  world();
  let el = render();
  assert.equal(textOf(byId(el, "side-tab-naw/1-fold")), "▾ 4");
  assert.equal(textOf(byId(el, "side-agent-t-x1-fold")), "▾ 2");
  assert.equal(byId(el, "side-tab-naw/2-fold"), null, "a row with nothing under it has no toggle");
  assert.equal(byId(el, "side-agent-t-sh-fold"), null);
  // Collapse the ext worker's subtree.
  let stopped = 0;
  const cx = fakeCx(); cx.stop_propagation = () => { stopped++; };
  byId(el, "side-agent-t-x1-fold")._h.on_click({}, cx);
  assert.equal(stopped, 1, "the row under the toggle does not get the click");
  assert.deepEqual(log.run, [], "no tab switch");
  assert.ok(cx.notified > 0);
  assert.deepEqual(fake.shared[KEY_FOLDED], ["t-x1"]);
  el = render();
  assert.deepEqual(rowIds(el), ["side-tab-naw/1", "side-tab-naw/2", "side-agent-t-x1"]);
  assert.equal(textOf(byId(el, "side-agent-t-x1-fold")), "▸ 2");
  assert.equal(textOf(byId(el, "side-tab-naw/1-fold")), "▾ 4");
  // The toggle's mouse-down stops there too (the row's own press does not fire).
  assert.ok(byId(el, "side-agent-t-x1-fold")._h.on_mouse_down);
  // Collapse the ORCH: only its row is left; its kids' lines are gone.
  byId(el, "side-tab-naw/1-fold")._h.on_click({}, cx);
  el = render();
  assert.deepEqual(rowIds(el), ["side-tab-naw/1"]);
  assert.equal(textOf(byId(el, "side-tab-naw/1-fold")), "▸ 4");
  assert.equal(byId(el, "side-tab-naw/2-line-0"), null);
  assert.deepEqual(treeBits(byId(el, "side-tab-naw/1")), []);
  // Expand both again: the tree is back with its lines.
  toggleFold("t-orch"); toggleFold("t-x1");
  el = render();
  assert.deepEqual(rowIds(el).length, 5);
  assert.ok(byId(el, "side-tab-naw/2-line-0"));
  assert.deepEqual(fake.shared[KEY_FOLDED], []);
});
