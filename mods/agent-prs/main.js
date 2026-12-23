// Agent PRs: GitHub pull requests that agents mention in their terminals, grouped by agent.
// Works for any agent and for terminals on other machines.
//
// Push, not polling: for each agent, `hc wait <t> --output github.com/` sits idle until the
// terminal prints a GitHub link; the screen is read right then. A status change (a turn
// ending, the agent blocking) triggers a read too. Titles and states come from `gh`.
//
// Everything found is kept in shared state "agent-prs", so any other mod can show it:
// shared("agent-prs").terminals[address].prs[key] = { url, owner, repo, number, contexts, first, last }
// shared("agent-prs").info[key] = { title, state, draft, at }

import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, terminals, machines, exec, run, theme, shared, setShared, props, closeOverlay, checking, window, notify } from "herdr";
import { findPullRequests } from "./scan.js";
import { phrasesFrom, historyCommand, parseHistory } from "./history.js";
import { demo } from "./demo.js";

const STORE = "agent-prs";
const VERSION = 2;
const WAIT_S = 240;            // each hc wait checks in this often, then starts again
const INFO_TTL = 10 * 60000;   // re-ask GitHub about open PRs this often
const CONTEXTS = 4;            // distinct mentions kept per PR

// Shared by every copy of this build: which copy watches which terminal, scans in flight.
const runtime = { owners: new Map(), scans: new Map(), fetching: new Set(), seen: new Set(), next: 1,
  history: new Map(), historyRunning: 0 };
const HISTORY_AT_ONCE = 3;
const HISTORY_RETRY = 5 * 60000; // a screen with nothing telling on it: try again after this

const sleep = (cx, ms) => new Promise(resolve => cx.timer.after(ms, () => resolve()));
const machineOf = address => address.includes("/") ? address.split("/")[0] : null;
const load = () => {
  const s = shared(STORE);
  // Older layouts of the store are dropped; transcripts and screens rebuild them.
  if (s?.v !== VERSION) return { v: VERSION, terminals: {}, info: {} };
  return { v: VERSION, terminals: { ...(s.terminals ?? {}) }, info: { ...(s.info ?? {}) } };
};

function openUrl(url) {
  const platform = window()?.platform;
  const [cmd, args] = platform === "macos" ? ["open", [url]]
    : platform === "windows" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  exec(cmd, args).catch(e => notify({ title: "Couldn't open the link", body: String(e?.message ?? e), level: "error" }));
}

function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function programIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint ? svg(program.icon).size(size).flex_none().text_color(t.foreground) : image(program.icon).size(size).flex_none();
}

export default class AgentPrs extends View {
  init(_props, cx) {
    this.id = runtime.next++;
    this.wanted = new Set();
    this.sigs = new Map();
    this.started = Date.now();
    this.hovered = null;
    this.width = 300;
    this.demo = props()?.demo === true;
    if (checking() || this.demo) return;
    if (shared(STORE)?.v !== VERSION) setShared(STORE, load());
    this.reconcile(cx);
    cx.timer.every(3000, cx => this.reconcile(cx));
  }

  async close() {
    this.closed = true;
    for (const [address, owner] of runtime.owners) if (owner.copy === this.id) runtime.owners.delete(address);
  }

  // Keep one watcher per live agent, scan on status changes, forget terminals that are gone.
  reconcile(cx) {
    if (this.closed) return;
    const list = agents();
    this.wanted = new Set(list.map(a => a.address));
    for (const a of list) {
      const owner = runtime.owners.get(a.address);
      if (!owner || Date.now() - owner.beat > (WAIT_S + 60) * 1000) this.watch(a.address, cx);
      const sig = `${a.status}:${a.since ?? ""}`;
      const before = this.sigs.get(a.address);
      this.sigs.set(a.address, sig);
      // First sight scans what is already on screen; later, every status change does.
      if (!runtime.seen.has(a.address)) { runtime.seen.add(a.address); this.scan(a.address, cx); }
      else if (before !== undefined && before !== sig) this.scan(a.address, cx);
    }
    this.prune();
    this.refreshInfo(cx);
  }

  watch(address, cx) {
    const own = { copy: this.id, beat: Date.now() };
    runtime.owners.set(address, own);
    cx.spawn(async cx => {
      while (!this.closed && runtime.owners.get(address) === own && this.wanted.has(address)) {
        own.beat = Date.now();
        const began = Date.now();
        let r = null;
        try {
          const res = await exec("hc", ["wait", address, "--output", "github.com/", "--timeout", String(WAIT_S), "--json"],
            { timeout: (WAIT_S + 30) * 1000 });
          r = JSON.parse(res.stdout.trim() || "null");
        } catch {
          // Unreachable machine or a terminal that just went: try again later.
          await sleep(cx, 20000);
          continue;
        }
        if (r?.reason === "output") {
          await this.scan(address, cx);
          // The agent is likely still writing around the link: read once more for the full context.
          cx.timer.after(4000, cx => this.scan(address, cx));
        } else if (r?.exit_code !== null && r?.exit_code !== undefined) break;
        else if (r?.reason !== "timeout" && Date.now() - began < 3000) await sleep(cx, 5000); // blocked/error end the wait at once
      }
      if (runtime.owners.get(address) === own) runtime.owners.delete(address);
    });
  }

  scan(address, cx) {
    const running = runtime.scans.get(address);
    if (running) { running.again = true; return running.promise; }
    const job = { again: false };
    job.promise = new Promise(resolve => cx.spawn(async cx => {
      try {
        do {
          job.again = false;
          let text = "";
          try {
            const res = await exec("hc", ["read", address, "--json"], { timeout: 20000 });
            text = JSON.parse(res.stdout || "{}").text ?? "";
          } catch { break; }
          const cols = terminals().find(k => k.address === address)?.cols ?? 0;
          const found = findPullRequests(text, cols);
          if (found.length) { this.merge(address, found); this.fetchInfo(found.map(p => p.key), cx); }
          this.history(address, text, cx);
        } while (job.again);
      } finally {
        runtime.scans.delete(address);
        resolve();
      }
    }));
    runtime.scans.set(address, job);
    return job.promise;
  }

  // Once per terminal: the PRs its agent mentioned before this mod was watching, from its transcript.
  history(address, screen, cx) {
    const done = runtime.history.get(address);
    if (done && (done.file || done.running || Date.now() - done.at < HISTORY_RETRY)) return;
    const phrases = phrasesFrom(screen);
    if (phrases.length < 2) return;
    const state = { at: Date.now(), running: true, file: null };
    runtime.history.set(address, state);
    cx.spawn(async cx => {
      // A few at a time: at start every agent asks, and each search reads transcripts on its machine.
      while (runtime.historyRunning >= HISTORY_AT_ONCE) await sleep(cx, 500);
      runtime.historyRunning++;
      try {
        const terminal = terminals().find(k => k.address === address);
        const created = terminal?.created_ms ?? Date.now() - 30 * 86400000;
        const cwd = terminal?.foreground?.cwd ?? terminal?.cwd ?? "";
        const [cmd, args] = historyCommand(phrases, (Date.now() - created) / 60000, cwd);
        const res = await exec(cmd, args, { on: machineOf(address), timeout: 90000 });
        const { file, prs } = parseHistory(res.stdout);
        state.file = file;
        if (prs.length) { this.merge(address, prs); this.fetchInfo(prs.map(p => p.key), cx); }
      } catch {}
      finally {
        runtime.historyRunning--;
        state.running = false;
        state.at = Date.now();
      }
    });
  }

  merge(address, found) {
    const store = load();
    const now = Date.now();
    const entry = { ...(store.terminals[address] ?? {}), prs: { ...(store.terminals[address]?.prs ?? {}) } };
    let changed = false;
    for (const p of found) {
      const old = entry.prs[p.key];
      const contexts = [...(old?.contexts ?? [])];
      if (p.context && !contexts.some(c => c.text === p.context)) {
        contexts.push({ text: p.context, at: now });
        while (contexts.length > CONTEXTS) contexts.shift();
        changed = true;
      }
      // Transcript history carries when it was said; a live mention is now.
      const first = Math.min(old?.first ?? Infinity, p.first ?? p.at ?? now);
      let last = old?.last ?? p.at ?? now;
      // `last` moves only with a new mention, so a PR staying on screen doesn't keep jumping up.
      if (old && contexts.length !== (old.contexts?.length ?? 0)) last = now;
      if (p.at && p.at > last) last = p.at;
      if (!old || first !== old.first || last !== old.last) changed = true;
      entry.prs[p.key] = { key: p.key, owner: p.owner, repo: p.repo, number: p.number, url: p.url, contexts, first, last };
    }
    if (!changed) return;
    entry.updated = now;
    store.terminals[address] = entry;
    setShared(STORE, store);
  }

  fetchInfo(keys, cx) {
    const store = load();
    for (const key of keys) {
      const info = store.info[key];
      const fresh = info && Date.now() - info.at < (info.error ? 5 * 60000 : info.state === "OPEN" ? INFO_TTL : Infinity);
      if (fresh || runtime.fetching.has(key)) continue;
      const pr = Object.values(store.terminals).map(t => t.prs?.[key]).find(Boolean);
      if (!pr) continue;
      runtime.fetching.add(key);
      cx.spawn(async () => {
        let next;
        try {
          const res = await exec("gh", ["pr", "view", pr.url, "--json", "title,state,isDraft"], { timeout: 20000 });
          if (res.code !== 0) throw new Error(res.stderr.trim() || `gh exited ${res.code}`);
          const d = JSON.parse(res.stdout);
          next = { title: d.title, state: d.state, draft: Boolean(d.isDraft), at: Date.now() };
        } catch (e) {
          const error = String(e?.message ?? e).slice(0, 200);
          // GitHub says there is no such PR (a made-up or example link): `missing` hides it everywhere.
          const missing = /could not resolve to a|not found|404/i.test(error);
          next = { ...(load().info[key] ?? {}), error, missing, at: missing ? Date.now() + 365 * 86400000 : Date.now() };
        } finally {
          runtime.fetching.delete(key);
        }
        const now = load();
        now.info[key] = next;
        setShared(STORE, now);
      });
    }
  }

  refreshInfo(cx) {
    if (this.lastInfoSweep && Date.now() - this.lastInfoSweep < 60000) return;
    this.lastInfoSweep = Date.now();
    const keys = new Set(Object.values(load().terminals).flatMap(t => Object.keys(t.prs ?? {})));
    this.fetchInfo([...keys], cx);
  }

  // Forget terminals that ended. A machine still connecting looks empty, so wait for it.
  prune() {
    if (Date.now() - this.started < 60000) return;
    const store = load();
    const present = new Set(terminals().filter(k => k.state !== "finished").map(k => k.address));
    const ready = new Set(machines().filter(m => m.layout === "ready").map(m => m.name ?? ""));
    const gone = Object.keys(store.terminals).filter(a => !present.has(a) && ready.has(machineOf(a) ?? ""));
    if (!gone.length) return;
    for (const a of gone) delete store.terminals[a];
    const keep = new Set(Object.values(store.terminals).flatMap(t => Object.keys(t.prs ?? {})));
    for (const key of Object.keys(store.info)) if (!keep.has(key)) delete store.info[key];
    setShared(STORE, store);
  }

  hide(address, key) {
    const store = load();
    const entry = store.terminals[address];
    if (!entry?.prs?.[key]) return;
    const prs = { ...entry.prs };
    delete prs[key];
    store.terminals[address] = { ...entry, prs };
    setShared(STORE, store);
  }

  rescanAll(cx) {
    for (const [address, state] of runtime.history) if (!state.running) runtime.history.delete(address);
    for (const a of agents()) this.scan(a.address, cx);
    this.lastInfoSweep = 0;
    const keys = new Set(Object.values(load().terminals).flatMap(t => Object.keys(t.prs ?? {})));
    const store = load();
    for (const k of keys) if (store.info[k]) store.info[k] = { ...store.info[k], at: 0 };
    setShared(STORE, store);
    this.fetchInfo([...keys], cx);
  }

  // --- view ---

  groups() {
    const store = load();
    const byAddress = new Map(agents().map(a => [a.address, a]));
    const byTerminal = new Map(terminals().map(k => [k.address, k]));
    return Object.entries(store.terminals)
      .map(([address, entry]) => ({
        address, agent: byAddress.get(address), terminal: byTerminal.get(address),
        prs: Object.values(entry.prs ?? {}).filter(pr => !store.info[pr.key]?.missing).sort((a, b) => b.last - a.last),
      }))
      .filter(g => g.prs.length && (g.agent || g.terminal))
      .sort((a, b) => b.prs[0].last - a.prs[0].last);
  }

  stateLook(t, info) {
    if (!info?.state) return { color: t.dim, label: info?.error ? "Couldn't read from GitHub" : "Loading…" };
    if (info.state === "MERGED") return { color: t.ansi5 ?? t.accent, label: "Merged" };
    if (info.state === "CLOSED") return { color: t.blocked, label: "Closed" };
    if (info.draft) return { color: t.dim, label: "Draft" };
    return { color: t.working, label: "Open" };
  }

  agentLabel(g) {
    const a = g.agent;
    if (a) {
      const tab = /^\d+$/.test(a.tab_name) ? null : a.tab_name;
      return [a.space_name, a.pane_name || tab].filter(Boolean).join(" · ") || a.program?.name || g.address;
    }
    return g.terminal?.name || g.terminal?.labels?.where || g.address;
  }

  groupHeader(t, g) {
    const machine = machineOf(g.address);
    const program = g.agent?.program ?? g.terminal?.program;
    const focus = () => g.agent?.pane ? run("pane.focus", { pane: g.agent.pane }) : run("terminal.peek", { terminal: g.address });
    return h_flex().id(`agent-prs-agent-${g.address}`).mt(6).h(26).px(8).gap(7).flex_none().items_center().rounded(7)
      .text_size(12).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .tooltip(`Show ${g.address}`).on_click(focus)
      .when(Boolean(program?.icon), el => el.child(programIcon(program, 14, t)))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(this.agentLabel(g)))
      .when(Boolean(machine), el => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(machine)));
  }

  prRow(t, g, pr, store) {
    const info = store.info[pr.key];
    const look = this.stateLook(t, info);
    const id = `${g.address}|${pr.key}`;
    const tip = [
      `${pr.owner}/${pr.repo}#${pr.number} · ${look.label}`,
      info?.title,
      pr.url,
    ].filter(Boolean).join("\n");
    const hovered = this.hovered === id;
    return v_flex().id(`agent-prs-pr-${id}`).flex_none().pl(8).pr(6).py(4).gap(1).rounded(7)
      .hover(s => s.bg(t.hover)).cursor_pointer().tooltip(tip)
      .on_hover((over, cx) => {
        if (over) this.hovered = id; else if (this.hovered === id) this.hovered = null;
        cx.notify();
      })
      .on_click(() => openUrl(pr.url))
      .child(h_flex().gap(7).items_center()
        .child(svg("mods/agent-prs/pr.svg").size(13).flex_none().text_color(look.color))
        .child(div().flex_none().text_size(12).text_color(t.dim).child(`#${pr.number}`))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground)
          .child(info?.title ?? `${pr.owner}/${pr.repo}`))
        .when(hovered, el => el.child(div().id(`agent-prs-hide-${id}`).flex_none().p(2).rounded(4).text_color(t.dim)
          .hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer().tooltip("Remove from the list")
          .on_click((_e, cx) => { cx.stop_propagation(); this.hide(g.address, pr.key); })
          .child(svg("mods/agent-prs/x.svg").size(11))))
        .when(!hovered, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ago(pr.last)))));
  }

  render(cx) {
    // view "none": keep finding PRs for other mods (shared "agent-prs") and draw nothing.
    if (props()?.view === "none") return div().size_full();
    const t = theme();
    const sample = this.demo ? demo() : null;
    const store = sample?.store ?? load();
    const groups = sample?.groups ?? this.groups();
    const count = groups.reduce((n, g) => n + g.prs.length, 0);
    const overlay = props()?.overlay;
    const narrow = this.width < 160;

    const root = v_flex().id("agent-prs-root").size_full().min_h(0).text_size(13).when(Boolean(overlay), el => el.bg(t.popover ?? t.surface))
      .on_size_change((size, cx) => { if (size.width !== this.width) { this.width = size.width; cx.notify(); } });

    if (narrow) return root.items_center().pt(8).gap(4)
      .child(h_flex().id("agent-prs-rail").gap(4).items_center().px(6).h(26).rounded(7).text_size(11.5).text_color(t.muted)
        .hover(s => s.bg(t.hover)).cursor_pointer().tooltip(`${count} pull request${count === 1 ? "" : "s"}`)
        .on_click(() => run("mod.open", { name: "agent-prs" }))
        .child(svg("mods/agent-prs/pr.svg").size(14)).child(String(count)));

    const button = (id, icon, label, action) => h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(svg(icon).size(14));

    const header = h_flex().h(30).mt(6).mx(8).pl(8).flex_none().items_center().justify_between()
      .text_size(11).font_medium().text_color(t.muted)
      .child(h_flex().gap(6).items_center().child("PULL REQUESTS")
        .when(count > 0, el => el.child(div().text_color(t.dim).child(String(count)))))
      .child(h_flex().gap(2)
        .child(button("agent-prs-refresh", "mods/agent-prs/refresh.svg", "Read agents' screens again", (_e, cx) => this.rescanAll(cx)))
        .when(Boolean(overlay), el => el.child(button("agent-prs-close", "mods/agent-prs/x.svg", "Close", () => closeOverlay(overlay)))));

    const body = groups.length === 0
      ? div().px(16).pt(2).text_size(12).line_height("18px").text_color(t.dim)
        .child("Pull requests your agents mention show up here.")
      : v_flex().id("agent-prs-list").flex_1().min_h(0).px(8).pb(8).overflow_y_scrollbar()
        .children(groups.flatMap(g => [this.groupHeader(t, g), ...g.prs.map(pr => this.prRow(t, g, pr, store))]));

    const view = root.child(header).child(body);
    // Demo: a sidebar-sized card in the middle of the pane, ready for a screenshot.
    if (this.demo) return div().size_full().flex().items_center().justify_center().bg(t.canvas ?? t.background)
      .child(div().w(360).h(372).flex().flex_col().rounded(12).border(1).border_color(t.border).bg(t.chrome ?? t.surface)
        .overflow_hidden().child(view));
    return view;
  }
}
