// Native Loomr integration: orchestrator detection, vertical sidebar tabs & tools, composer quote bridge, and local skills.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, setShared, terminals, agents, spaces, openOverlay, exec, checking } from "herdr";
import { spaceTabs, activeSpace, tabAgents, showTab, showAgent, showAgentAnywhere, closeTab, openTerminal, currentTerminal, currentAgent, shownScreen, showScreen, icon, sidebarShown, toggleSidebar } from "./state.js";
import { statusMark, lightsRoom } from "./top.js";
import { openMenu, tabItems } from "./menu.js";
import { KEY_ON, resourcesButton } from "./resources.js";
import { setting } from "./config.js";
import { pureFor, orchestrators, guardedTerminals, bare, agentTitle, tabTitle, engineOf, treeRows, sideLayout, linkedKids, foldTree, foldMark, mergeQuoteText, ORCH } from "./pure.js";

export const SIDE_HEAD_H = 56;
const KEY_GUARDED = "loomr.guarded";
const GUARD_SH = 'd="${FEED_FILE:+$(dirname "$FEED_FILE")}"; cat "${d:-$HOME/loomr/.state}"/orchestrators/* 2>/dev/null; true';

function guarded() {
  const g = shared(KEY_GUARDED);
  if (!checking() && (!g || Date.now() - g.at > 30_000)) {
    setShared(KEY_GUARDED, { at: Date.now(), ids: g?.ids ?? [] });
    exec("sh", ["-c", GUARD_SH], { timeout: 3000 })
      .then((r) => setShared(KEY_GUARDED, { at: Date.now(), ids: [...guardedTerminals(r.stdout)] }), () => {});
  }
  return g?.ids ?? [];
}

let memo = { a: null, t: null, g: null, byAddr: new Map(), agentBy: new Map(), orch: new Set() };
function frame() {
  const a = agents() ?? [], t = terminals?.() ?? [], g = guarded();
  if (memo.a !== a || memo.t !== t || memo.g !== g) {
    const byAddr = new Map(t.map((k) => [bare(k.address), k]));
    memo = { a, t, g, byAddr, agentBy: new Map(a.map((x) => [bare(x.address), x])), orch: orchestrators(a, t, new Set(g)) };
  }
  return memo;
}
const termOf = (address) => frame().byAddr.get(bare(address)) ?? null;
export const isOrch = (a) => Boolean(a) && frame().orch.has(bare(a.address));
const parentOf = (a) => { const p = termOf(a?.address)?.parent; return p ? bare(p) : null; };
export const pureOn = (address) => address != null && pureFor(frame().orch.has(bare(address)), setting("orchestrator_mode"));
export const agentLabel = (a) => agentTitle(a, termOf(a.address), { orchestrator: isOrch(a) });
// A tab's lead: its orchestrator, else an agent whose parent is not in the same tab, else the first.
const leadOf = (tab, l = tabAgents(tab.id)) =>
  l.find(isOrch) ?? l.find((a) => !l.some((b) => bare(b.address) === parentOf(a))) ?? l[0] ?? null;
export function tabLabelOf(tab) { const a = leadOf(tab); return tabTitle(tab, a, termOf(a?.address), { orchestrator: isOrch(a) }); }
export const sideHidden = () => !sidebarShown();

const stop = (_e, cx) => cx.stop_propagation();
const button = (t, id, child, action, size = 26, tip = null) => div().id(id).when(Boolean(tip), (el) => el.tooltip(tip)).size(size).flex_none()
  .flex().items_center().justify_center().rounded(size / 2).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
  .on_mouse_down("left", stop).on_click(action).child(child);
export const openNewTab = () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 });

export function sideTools(t) {
  const cur = currentTerminal();
  const b = (id, child, action, _size, tip) => button(t, id, child, action, 28, tip);
  return h_flex().flex_none().gap(2).items_center()
    .when(Boolean(cur), (el) => el.child(b("terminal", svg(icon("terminal")).size(15), () => openTerminal(cur), 28, "Agent's terminal (⌃`)")))
    .when(shared(KEY_ON) === true && Boolean(cur), (el) => el.child(resourcesButton(t, cur, b)));
}

// The active space's tabs and agents as a parent → child tree (HC `parent`): one row per tab (its lead agent)
// and one per other agent of a tab, so a worker in its parent's tab shows under it too. Then every live terminal
// whose parent chain leads to one of those rows but whose own tab is elsewhere (`ext`: a worker in a sibling
// worktree's space, or a terminal with no tab), at any depth. A terminal in a settled tab of this space stays out.
export function sideRows() {
  const nodes = [];
  for (const tab of spaceTabs()) {
    const list = tabAgents(tab.id), lead = leadOf(tab, list), home = lead ? bare(lead.address) : `tab:${tab.id}`;
    nodes.push({ key: home, parent: parentOf(lead), orch: isOrch(lead), tab, agent: lead, lead: true });
    for (const a of list) if (a !== lead) nodes.push({ key: bare(a.address), parent: parentOf(a), home, tab, agent: a, lead: false });
  }
  const { t, agentBy } = frame(), space = activeSpace();
  const settled = new Set((space?.tabs ?? []).filter((x) => x.settled).map((x) => x.id));
  const terms = t.filter((k) => { const a = agentBy.get(bare(k.address)); return !(a && a.space === space?.id && settled.has(a.tab)); });
  for (const { key, parent, term } of linkedKids(nodes.map((n) => n.key), terms)) {
    const a = agentBy.get(key) ?? null;
    nodes.push({ key, parent, ext: true, tab: a ? tabOf(a) : null, agent: a, term, lead: false });
  }
  return treeRows(nodes);
}
const tabOf = (a) => spaces().flatMap((s) => s.tabs ?? []).find((x) => x.id === a.tab) ?? null;

// Subtrees hidden in the sidebar (row keys), shared by the docked sidebar and its peek window. Default: none.
export const KEY_FOLDED = "loomr.side.folded";
const folded = () => new Set(shared(KEY_FOLDED) ?? []);
export function toggleFold(key) {
  const s = folded();
  s.has(key) ? s.delete(key) : s.add(key);
  setShared(KEY_FOLDED, [...s]);
}
// An ext row's click: that agent in its own space and tab; a terminal with no agent opens its terminal window.
function openLinked(r) {
  if (r.agent) return showAgentAnywhere(r.agent);
  openTerminal({ address: r.term.address, name: agentTitle(null, r.term) });
}

let hovered = null;
export function sideTabs(t, floating = false) {
  const all = sideRows(), tabs = all.filter((r) => r.lead).map((r) => r.tab), cur = currentAgent();
  const split = new Set(all.filter((r) => !r.lead && !r.ext).map((r) => r.tab.id));
  const kidOn = Boolean(cur) && all.some((r) => !r.lead && !r.ext && r.agent.address === cur.address);
  const rows = foldTree(all, folded()), layout = sideLayout(rows);
  // The tree's lines: 1px in the border colour, bridging the 1px gap above the row so a rail reads as one line.
  const rails = (id, { segs, tick }) => div().id(`${id}-branch`).absolute().top(0).left(0).size_full()
    .children(segs.map((s, k) => div().id(`${id}-rail-${k}`).absolute().left(s.x).w(1).top(s.top ? s.top : -1).h(s.bottom - s.top + (s.top ? 0 : 1)).bg(t.border)))
    .when(Boolean(tick), (el) => el.child(div().id(`${id}-tick`).absolute().left(tick.x).top(tick.y).w(tick.w).h(1).bg(t.border)));
  const row = (r, i) => {
    const { tab, agent: a, lead, ext } = r;
    const id = lead ? `side-tab-${tab.id}` : `side-agent-${r.key}`, kids = lead && split.has(tab.id);
    const on = !ext && tab.active && (lead ? !kidOn : cur?.address === a.address);
    const g = layout[i];
    const x = on || hovered === id, orch = isOrch(a);
    // An ext row is named against this space: its worktree folder may be its own space's name, and tells it apart here.
    const label = lead ? tabLabelOf(tab) : !a ? agentTitle(null, r.term) : ext ? agentTitle(a, r.term, { space: activeSpace()?.name ?? "" }) : agentLabel(a);
    const engine = orch ? engineOf(a, termOf(a.address)) : null;
    const open = lead ? () => showTab(tab, kids ? a.address : null) : ext ? () => openLinked(r) : () => showAgent(a.address, tab);
    const address = a?.address ?? r.term?.address;
    const menu = lead ? () => tabItems(tab, { agent: tabAgents(tab.id)[0] ?? null, list: tabs }) : () => [{ label: "Open terminal", act: "terminal", args: { address } }];
    const fold = div().id(`${id}-fold`).flex_none().h(18).px(5).flex().items_center().rounded(4).text_size(11).text_color(t.dim)
      .tooltip(r.collapsed ? "Show workers" : "Hide workers").hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx?.stop_propagation?.(); toggleFold(r.key); cx?.notify?.(); })
      .child(foldMark(r.count, r.collapsed));
    return h_flex().id(id).relative().flex_none().h(g.h).pl(g.pl).pr(10).gap(9).items_center().rounded(7).text_size(g.font)
      .when(g.gap > 0, (el) => el.mb(g.gap))
      .text_color(on ? t.foreground : g.kid ? t.dim : t.muted).when(on, (el) => el.bg(t.selected).font_weight(600))
      .hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
      .on_hover((inside, cx) => { const h = inside ? id : hovered === id ? null : hovered; if (h !== hovered) { hovered = h; cx?.notify?.(); } })
      .on_mouse_down("left", stop).on_click(open)
      .on_mouse_down("right", (e, cx) => { cx.stop_propagation(); openMenu(menu(), floating && e?.position ? { x: e.position.x, y: e.position.y } : "pointer"); })
      .when(g.segs.length > 0 || Boolean(g.tick), (el) => el.child(rails(id, g)))
      .child(h_flex().w(22).flex_none().justify_center().child(statusMark(lead ? tab.status : a?.status ?? r.term?.status ?? null, t)))
      .child(h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().min_w(0).truncate().when(orch, (el) => el.font_weight(600).text_color(label === ORCH ? t.accent : t.foreground)).child(label))
        .when(orch && label !== ORCH, (el) => el.child(div().id(`side-orch-${tab.id}`).flex_none().h(16).px(5).flex().items_center().rounded(4).border(1).border_color(t.accent).text_color(t.accent).text_size(10.5).font_weight(600).child(ORCH)))
        .when(Boolean(engine), (el) => el.child(div().flex_none().text_size(11).text_color(t.muted).child(engine))))
      .when(r.count > 0, (el) => el.child(fold))
      .when(x && lead, (el) => el.child(button(t, `side-close-${tab.id}`, "×", (_e, cx) => { cx?.stop_propagation?.(); closeTab(tab.id); }, 18).text_size(15)));
  };
  return v_flex().id("side-tabs").pl(12).pt(2).pb(6).gap(1)
    .child(h_flex().h(28).pl(10).pr(4).gap(6).items_center()
      .child(div().flex_1().text_size(11.5).font_semibold().text_color(t.muted).child("Tabs"))
      .child(button(t, "side-tab-new", svg(icon("plus")).size(12), openNewTab, 20, "New tab (⌘T)")))
    .children(rows.length ? rows.map(row) : [div().px(10).h(26).flex().items_center().text_size(12.5).text_color(t.muted).child("No tabs in this space")]);
}

export const sideButton = (t) => button(t, "side-open", svg(icon("sidebar")).size(16), () => toggleSidebar(), 28, "Sidebar (⌘B)")
  .absolute().top(14).left(lightsRoom()).bg(t.chrome).border(1).border_color(t.border);

export const KEY_QUOTE = "loomr.composer.quote";
export function applyComposerQuote(composer, cx) {
  const q = shared(KEY_QUOTE);
  if (!q?.at || typeof q.text !== "string" || !q.text.trim() || q.at === composer.quoteAt) return false;
  const cur = currentAgent();
  const orchTab = !isOrch(cur) ? spaceTabs().find((tab) => isOrch(leadOf(tab))) : null;
  if (orchTab && composer.quoteSwitchAt !== q.at) {
    composer.quoteSwitchAt = q.at;
    showTab(orchTab);
    return false;
  }
  if (shownScreen() !== "chat") showScreen("chat");
  const target = currentAgent();
  if (target && composer.address !== target.address) composer.box(target);
  if (!composer.address) return false;
  composer.quoteAt = q.at;
  const next = mergeQuoteText(composer.input.value(), q.text);
  composer.setText(next);
  composer.empty = !next.trim();
  composer.input.focus?.();
  try { composer.input.set_selected_range?.({ start: next.length, end: next.length }); } catch {}
  cx?.notify?.();
  return true;
}
export function watchComposerQuote(composer, cx) {
  const q = shared(KEY_QUOTE);
  composer.quoteAt = q?.at && Date.now() - q.at >= 15_000 ? q.at : null;
  composer.quoteSwitchAt = null;
  if (!checking() && cx?.timer?.every) cx.timer.every(80, (c) => applyComposerQuote(composer, c));
}

// Every local Skill for a folder, from `loomr skills`; [] when it is missing or fails.
export async function skillList(cwd) {
  try {
    const r = await exec("loomr", ["skills", ...(cwd ? ["--cwd", cwd] : []), "--json"], { timeout: 3000 });
    const j = JSON.parse(r.stdout);
    return j.ok ? j.skills : [];
  } catch { return []; }
}
