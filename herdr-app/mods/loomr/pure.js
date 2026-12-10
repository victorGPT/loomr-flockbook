// Orchestrator 1v1 chat projection, orchestrator identity/naming, sidebar tree, composer queue, quote merge & fuzzy command helpers (pure JS, no gpui/herdr).
export const FOLD = "__loomr_fold_";
export const isFoldId = (id) => typeof id === "string" && id.startsWith(FOLD);
const isNote = (r) => r?.k === "user" && r.from != null;
const isTool = (r) => r?.k === "tools" || r?.k === "tool";
export const isNoise = (r) => isNote(r) || isTool(r);
export const isBlankAssistant = (r) => r?.k === "assistant" && !String(r.text ?? "").trim() && !r.pics?.length && !r.images;
export const toolCalls = (r) => (r.chips?.length ? r.chips.reduce((n, c) => n + Math.max(1, c.calls?.length ?? 0), 0) : 1);

export function visibleRows(rows, { pure = false, expandedFolds = new Set() } = {}) {
  if (!pure) return rows;
  const out = [];
  let run = null;
  const end = () => {
    if (!run) return;
    const items = run, fold = { id: FOLD + items[0].id, k: "fold", count: items.length, notes: 0, tools: 0, items };
    for (const r of items) isNote(r) ? fold.notes++ : (fold.tools += toolCalls(r));
    out.push(fold);
    if (expandedFolds.has(fold.id)) out.push(...items);
    run = null;
  };
  for (const row of rows) {
    if (isBlankAssistant(row)) continue;
    if (isNoise(row)) (run ??= []).push(row);
    else { end(); out.push(row); }
  }
  end();
  return out;
}

const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
export const foldLabel = (fold, open = false) =>
  `${[fold.notes && count(fold.notes, "quiet worker note"), fold.tools && count(fold.tools, fold.notes ? "tool call" : "quiet tool call")].filter(Boolean).join(" · ")} ${open ? "▴" : "▾"}`;

export function shownIndexOf(shown, id) {
  const i = shown.findIndex((r) => r.id === id);
  return i >= 0 ? i : shown.findIndex((r) => r.k === "fold" && r.items.some((x) => x.id === id));
}

export const ORCH = "ORCH";
export const bare = (address) => String(address ?? "").replace(/^hc:/, "");
export function orchestrators(agents = [], terms = [], guarded = new Set()) {
  const parent = new Map(), parents = new Set();
  for (const k of terms) {
    parent.set(bare(k.address), k.parent ?? null);
    if (k.parent && (k.state ?? "live") === "live") parents.add(bare(k.parent));
  }
  const top = agents.filter((a) => !parent.get(bare(a.address)));
  const bySpace = new Map();
  for (const a of top) bySpace.set(a.space, (bySpace.get(a.space) ?? 0) + 1);
  const out = new Set();
  for (const a of top) {
    const id = bare(a.address);
    if (parents.has(id) || guarded.has(id) || bySpace.get(a.space) === 1) out.add(id);
  }
  return out;
}

export const pureFor = (isOrchestrator, mode = true) => Boolean(isOrchestrator) && mode !== false;

export function guardedTerminals(text) {
  const out = new Set();
  for (const line of String(text ?? "").split("\n")) {
    try { const t = JSON.parse(line)?.terminal; if (typeof t === "string" && t) out.add(bare(t)); } catch {}
  }
  return out;
}

const GENERIC = new Set(["antigravity", "agy", "claude code", "claude-code", "claude", "codex", "pi", "agent", "zsh", "bash", "fish", "shell"]);
export function realName(s, also = []) {
  const v = String(s ?? "").trim(), low = v.toLowerCase();
  if (!v || /^\d+$/.test(v) || /^tb\d+$/.test(v) || GENERIC.has(low)) return null;
  return also.some((x) => x != null && String(x).toLowerCase() === low) ? null : v;
}

const ENGINES = { "claude-code": "claude", claude: "claude", antigravity: "agy" };
export function engineOf(a, k) {
  const app = String(k?.agent ?? a?.app ?? a?.program?.key ?? "").toLowerCase();
  return ENGINES[app] ?? (app || null);
}

export function agentTitle(a, k, { orchestrator = false, space = null } = {}) {
  const prog = [a?.program?.name, a?.app, k?.agent];
  return [k?.name, a?.pane_name, a?.tab_name].map((x) => realName(x, prog)).find(Boolean)
    ?? realName(String(k?.cwd ?? "").split("/").filter(Boolean).pop(), [...prog, space ?? a?.space_name])
    ?? (orchestrator ? ORCH : a?.program?.name ?? a?.app ?? "Agent");
}

export const tabTitle = (tab, lead, k, opts) =>
  (tab.named && realName(tab.name, [lead?.program?.name, lead?.app])) || (lead ? agentTitle(lead, k, opts) : tab.name);

// Sidebar rows as a parent → child tree, flattened depth first; each row gets its `depth`.
// Node: { key, parent?, home?, orch? }. A node hangs under `parent` when that key is listed, else under `home`
// (a same-tab agent's tab lead), else at the top. Top-level orchestrator subtrees come first; siblings keep
// list order; a parent cycle is cut where the walk meets it again.
export function treeRows(nodes) {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const up = (n) => [n.parent, n.home].find((k) => k != null && k !== n.key && byKey.has(k)) ?? null;
  const kids = new Map(), seen = new Set(), out = [];
  for (const n of nodes) { const p = up(n); if (p != null) kids.set(p, [...(kids.get(p) ?? []), n]); }
  const walk = (n, depth) => {
    if (seen.has(n.key)) return;
    seen.add(n.key);
    out.push({ ...n, depth });
    for (const c of kids.get(n.key) ?? []) walk(c, depth + 1);
  };
  const tops = nodes.filter((n) => up(n) == null);
  for (const n of [...tops.filter((n) => n.orch), ...tops.filter((n) => !n.orch), ...nodes]) walk(n, 0);
  return out;
}

// The sidebar tree's geometry, stock Herdr `agents/main.js` tree lines: a top row (an ORCH or a tab on its own)
// keeps SIDE_ROW.top and draws no line at all; a row under a parent steps down to SIDE_ROW.kid and starts at
// SIDE_KID_PL, under its top row's status mark, with one SIDE_LINE slot per depth in front of its mark.
export const SIDE_ROW = { top: { h: 30, font: 13 }, kid: { h: 26, font: 12 } };
export const SIDE_PL = 10, SIDE_ICON = 22, SIDE_KID_ICON = 14, SIDE_GROUP_GAP = 7;
// A line slot: 9 wide, 4 px before the next, 1.5 px lines, the bend (╰) rounded 6. `bridge`: the flex gap between
// sidebar rows, which every line crosses upward so a line joins the row above (never reaching into it).
export const SIDE_LINE = { w: 9, mr: 4, stroke: 1.5, r: 6, bridge: 1 };
// What a slot draws in a row `h` tall, from its `sideLayout` line: `rail`, a straight left line down the whole row
// (into the next row: "│" a level that goes on, "├" a child with a later sibling); `bend`, a left + bottom line
// with a rounded corner from the top down to the mark's middle ("├" and "└", the last child ending in ╰).
export function lineSlot(l, h) {
  const top = -SIDE_LINE.bridge;
  return {
    rail: l === "│" || l === "├" ? { top, bottom: 0 } : null,
    bend: l === "├" || l === "└" ? { top, h: Math.round(h / 2) - top } : null,
  };
}
// The first slot's line sits on the axis of a top row's status mark (centred in its SIDE_ICON column).
export const SIDE_KID_PL = SIDE_PL + SIDE_ICON / 2 - 1;
// For each row of `treeRows` (in order): its height, font size and left padding; `lines`, stock's tree prefix
// ("├" a child with a later sibling, "└" the last child, "│" an ancestor level that goes on, "" one that ended;
// [] for a top row); and `gap`, the space after the last row of a squad before the next top row.
export function sideLayout(rows) {
  const depth = (r) => r?.depth ?? 0;
  return rows.map((r, i) => {
    const d = depth(r), kid = d > 0, { h, font } = kid ? SIDE_ROW.kid : SIDE_ROW.top;
    // Whether a row at depth k + 1 comes later, before any row at depth k or less: that level goes on.
    const goesOn = (k) => {
      for (let j = i + 1; j < rows.length; j++) { const e = depth(rows[j]); if (e <= k) return false; if (e === k + 1) return true; }
      return false;
    };
    const lines = [];
    for (let k = 0; k < d - 1; k++) lines.push(goesOn(k) ? "│" : "");
    if (kid) lines.push(goesOn(d - 1) ? "├" : "└");
    const gap = kid && i + 1 < rows.length && depth(rows[i + 1]) === 0 ? SIDE_GROUP_GAP : 0;
    return { h, font, pl: kid ? SIDE_KID_PL : SIDE_PL, kid, lines, gap };
  });
}

// The active space's rows in two sections: `squads`, each ORCH top row with everything under it; `sessions`, every
// other top row (a regular tab) with what is under it. `count`: the sessions' top rows.
export function sideSections(rows) {
  const squads = [], sessions = [];
  let into = squads;
  for (const r of rows) {
    if ((r.depth ?? 0) === 0) into = r.orch ? squads : sessions;
    into.push(r);
  }
  return { squads, sessions, count: sessions.filter((r) => (r.depth ?? 0) === 0).length };
}
export const sessionsLabel = (n, collapsed = false) => `Sessions (${n}) ${collapsed ? "▸" : "▾"}`;

// A terminal address's short form ("hc:t2qm" → "t2qm").
export const shortAddr = (address) => bare(address).split(/[:/]/).filter(Boolean).pop() ?? "";
// A regular session's title: a name the person set (the tab's, the terminal's, the pane's), else its engine and short
// address ("agy · t2qm"), never a bare tab number or a generic app name.
export function sessionTitle(tab, lead, k) {
  const prog = [lead?.program?.name, lead?.app, k?.agent];
  const named = (tab?.named && realName(tab.name, prog)) || [k?.name, lead?.pane_name, lead?.tab_name].map((x) => realName(x, prog)).find(Boolean);
  if (named) return named;
  if (!lead) return realName(tab?.name) ?? `shell · tab ${tab?.index ?? "?"}`;
  const engine = engineOf(lead, k) ?? (String(lead.program?.name ?? "").toLowerCase() || "shell");
  const addr = shortAddr(lead.address);
  return addr ? `${engine} · ${addr}` : engine;
}

// Cross-directory children: live terminals whose HC `parent` chain reaches a key in `have` (the rows already
// listed), though their own tab is elsewhere (a worker started in a sibling worktree, so another space). Each once,
// a parent before its children; a key already listed is never added again. Item: { key, parent, term }.
export function linkedKids(have, terms = []) {
  const known = new Set(have), out = [];
  const live = (terms ?? []).filter((k) => k?.parent && (k.state ?? "live") === "live");
  for (let grew = true; grew;) {
    grew = false;
    for (const k of live) {
      const key = bare(k.address), p = bare(k.parent);
      if (key && !known.has(key) && known.has(p)) { known.add(key); out.push({ key, parent: p, term: k }); grew = true; }
    }
  }
  return out;
}

// For each row of `treeRows`: how many rows sit under it (every deeper row before the next row at its depth or less).
export function descendantCounts(rows) {
  const depth = (r) => r?.depth ?? 0;
  return rows.map((r, i) => {
    let n = 0;
    for (let j = i + 1; j < rows.length && depth(rows[j]) > depth(r); j++) n++;
    return n;
  });
}

// The rows left shown when the rows keyed in `collapsed` hide what is under them. Each row gets `count`, its
// descendants in the whole tree (hidden ones too), and `collapsed`; a row with nothing under it never collapses.
export function foldTree(rows, collapsed = new Set()) {
  const counts = descendantCounts(rows), out = [];
  let under = Infinity;   // rows deeper than this are inside a collapsed subtree
  rows.forEach((r, i) => {
    const d = r.depth ?? 0;
    if (d > under) return;
    under = Infinity;
    const shut = counts[i] > 0 && collapsed.has(r.key);
    out.push({ ...r, count: counts[i], collapsed: shut });
    if (shut) under = d;
  });
  return out;
}
// The toggle on a row with rows under it: "▾ N" while they show, "▸ N" while collapsed.
export const foldMark = (count, collapsed = false) => `${collapsed ? "▸" : "▾"} ${count}`;

// Composer queue: while the agent works, Enter queues the message; it goes out once the agent has stopped working
// (idle or done) for QUEUE_SETTLE_MS, so the agent's screen has finished drawing. One item per stop.
export const QUEUE_SETTLE_MS = 300;
export const isWorking = (status) => status === "working";
const canFlush = (status) => status === "idle" || status === "done";
// One tick of an agent's queue. `st`: { armed, idleAt } (armed: working was seen since the last send). Returns the
// next state and whether to send the next item now. A blocked agent (a question on screen) or one that is gone
// gets nothing: the queue waits.
export function queueStep(st, status, now, settle = QUEUE_SETTLE_MS) {
  const armed = Boolean(st?.armed);
  if (isWorking(status)) return { st: { armed: true, idleAt: null }, flush: false };
  if (!armed || !canFlush(status)) return { st: { armed, idleAt: null }, flush: false };
  const idleAt = st?.idleAt ?? now;
  if (now - idleAt >= settle) return { st: { armed: false, idleAt: null }, flush: true };
  return { st: { armed: true, idleAt }, flush: false };
}
export const queueLabel = (n) => `Queued (${n}) · Sends when idle`;
// A queued message on one line, cut at `max` characters; files only: their names.
export function queuePreview(item, max = 120) {
  const text = String(item?.text ?? "").replace(/\s+/g, " ").trim();
  const files = (item?.files ?? []).map((p) => String(p).split("/").pop());
  const s = text || files.join(", ");
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

export function mergeQuoteText(existing, quote) {
  const q = String(quote ?? "").trim();
  if (!q) return String(existing ?? "");
  const cur = String(existing ?? "");
  if (!cur.trim()) return q;
  if (cur.includes(q)) return cur;
  return cur.endsWith("\n") ? cur + q : cur + "\n" + q;
}

// Local Skills join the helper's command list: the helper's entries (builtin, plugin, args) win on name.
export function mergeSkills(list, skills) {
  const have = new Set((list ?? []).map((c) => c.name));
  return [...(list ?? []), ...(skills ?? []).filter((s) => s?.name && !have.has(s.name))];
}

// "/<query>": names starting with it first, then names containing it (any case); each group in list order.
export function fuzzyCommands(list, query) {
  const q = String(query ?? "").toLowerCase(), head = [], rest = [];
  for (const c of list ?? []) {
    const i = String(c.name).toLowerCase().indexOf(q);
    if (i === 0) head.push(c);
    else if (i > 0) rest.push(c);
  }
  return head.concat(rest);
}
