import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { METHODS, METHOD_ORDER, MAX_SCORE, tallyAll, isEstimated } from "./tally.js";
import { barChart, roundsTable, matrixTable, runoffBar, sealSVG } from "./charts.js";
import { initFly } from "./fly.js";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
const app = document.getElementById("app");
let cleanup = [];

// ---------- Small utilities ----------

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function fmt(n, digits = 1) {
  if (!Number.isFinite(n)) return "–";
  return Math.abs(n - Math.round(n)) < 1e-9 ? String(Math.round(n)) : n.toFixed(digits);
}

function timeAgo(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

function timeUntil(iso) {
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  if (s <= 0) return "now";
  if (s < 3600) return `in ${Math.ceil(s / 60)} min`;
  if (s < 86400) return `in ${Math.round(s / 3600)} h`;
  return `on ${new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

let toastTimer;
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3200);
}

async function copy(text, okMsg = "Copied to clipboard. Synergy achieved.") {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg);
  } catch {
    window.prompt("Copy this:", text);
  }
}

const store = {
  get name() { return localStorage.getItem("dv_name") || ""; },
  set name(v) { localStorage.setItem("dv_name", v); },
  admin(id) { return localStorage.getItem("dv_admin_" + id); },
  setAdmin(id, code) { localStorage.setItem("dv_admin_" + id, code); },
  clearAdmin(id) { localStorage.removeItem("dv_admin_" + id); },
};

function siteBase() {
  return location.origin + location.pathname;
}
function pollLink(id) {
  return `${siteBase()}#/poll/${id}`;
}
function adminLink(id, code) {
  return `${siteBase()}#/poll/${id}?admin=${code}`;
}

function errMsg(e) {
  const m = e?.message || String(e);
  if (/schema cache|does not exist|PGRST20/.test(m))
    return "Dingvote™ can't find its database tables. Run supabase/schema.sql in the Supabase SQL Editor.";
  if (/Failed to fetch|NetworkError/.test(m))
    return "Couldn't reach the database. If it's been quiet for a week, the free Supabase project may be paused: restore it from the Supabase dashboard.";
  return m;
}

// ---------- Satire department ----------

const LOADING = [
  "Consulting the Council of Dings…",
  "Normalizing ballots for maximum synergy…",
  "Warming up the democracy servers…",
  "Asking the blockchain (we don't have one)…",
  "Leveraging AI-driven consensus paradigms…",
  "Counting votes, then counting them again for vibes…",
  "Polishing the Certified Result™ seal…",
];

const TICKER = [
  "BREAKING: Local friend group fails to decide on dinner for 47th consecutive minute",
  "Dingvote™ now 30% more democratic than a group chat",
  "Studies show 9 out of 10 friends say \"I'm fine with whatever\" and then are not fine with whatever",
  "Dingvote™ is SOC 2 compliant in spirit only",
  "NEW: Ranked choice voting, for when you have Opinions™",
  "Reminder: the Condorcet paradox is not a personal attack",
  "Dingvote™ Premium coming never",
  "Our AI has reviewed your poll and has no notes, because there is no AI",
];

const TESTIMONIALS = [
  ["I used to make decisions. Now I outsource them to a website my friend made.", "A satisfied customer"],
  ["We spent 40 minutes picking an escape room and then got stuck in the escape room for 60. Worth it.", "Verified Dingvoter™"],
  ["The Condorcet matrix ended my friendship. 10/10.", "Someone in a cycle"],
  ["I didn't know there were seven ways to lose a vote. Now I know all of them.", "Frequent loser"],
];

const ORACLE = [
  "The Oracle has spoken",
  "Our proprietary DingGPT™ has decided",
  "After 0.003 seconds of deep deliberation",
  "The ancient bell has rung",
];

function loadingHTML() {
  return `<div class="loading"><div class="bell">🛎️</div><p>${esc(pick(LOADING))}</p></div>`;
}

function fillTicker() {
  const t = document.getElementById("ticker");
  t.innerHTML = [...TICKER].sort(() => Math.random() - 0.5).map((s) => `<span>🛎️ ${esc(s)}</span>`).join("");
}

// ---------- Tooltip ----------

function initTooltip() {
  const tip = document.getElementById("tooltip");
  document.addEventListener("mouseover", (e) => {
    const el = e.target.closest("[data-tip]");
    if (!el) return (tip.hidden = true);
    tip.textContent = el.dataset.tip;
    tip.hidden = false;
  });
  document.addEventListener("mousemove", (e) => {
    if (tip.hidden) return;
    const pad = 14;
    let x = e.clientX + pad, y = e.clientY + pad;
    const r = tip.getBoundingClientRect();
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - pad;
    tip.style.left = x + "px";
    tip.style.top = y + "px";
  });
  document.addEventListener("scroll", () => (tip.hidden = true), true);
}

// ---------- Router ----------

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, qs] = raw.split("?");
  return { parts: path.split("/").filter(Boolean), query: new URLSearchParams(qs || "") };
}

async function route() {
  cleanup.forEach((fn) => fn());
  cleanup = [];
  document.getElementById("tooltip").hidden = true;
  const { parts, query } = parseHash();
  window.scrollTo(0, 0);
  try {
    if (parts[0] === "new") return renderNew();
    if (parts[0] === "methods") return renderMethods();
    if (parts[0] === "poll" && parts[1]) return await renderPoll(parts[1], query);
    return await renderHome();
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="notice err">${esc(errMsg(e))}</div><a class="btn" href="#/">Back to polls</a>`;
  }
}

// ---------- Home ----------

function pollIsOpen(p) {
  return p.is_open && (!p.closes_at || new Date(p.closes_at) > new Date());
}

async function renderHome() {
  app.innerHTML = loadingHTML();
  const { data: polls, error } = await sb
    .from("polls")
    .select("id,title,description,method,is_open,closes_at,created_at,votes(count)")
    .order("created_at", { ascending: false });
  if (error) throw error;

  const total = polls.reduce((a, p) => a + (p.votes?.[0]?.count || 0), 0);
  const open = polls.filter(pollIsOpen);
  const closed = polls.filter((p) => !pollIsOpen(p));

  const item = (p) => {
    const n = p.votes?.[0]?.count || 0;
    const isOpen = pollIsOpen(p);
    return `
      <a class="poll-item" href="#/poll/${p.id}">
        <div style="flex:1;min-width:0">
          <div class="row" style="gap:8px;margin-bottom:4px">
            <span class="pill ${isOpen ? "pill-open" : "pill-closed"}">${isOpen ? "Open" : "Closed"}</span>
            <span class="pill">${esc(METHODS[p.method]?.name || p.method)}</span>
          </div>
          <h3>${esc(p.title)}</h3>
          <div class="meta">Created ${timeAgo(p.created_at)}${isOpen && p.closes_at ? ` · closes ${timeUntil(p.closes_at)}` : ""}</div>
        </div>
        <div class="count"><b>${n}</b><span>${n === 1 ? "ballot" : "ballots"}</span></div>
      </a>`;
  };

  app.innerHTML = `
    <section class="hero">
      <div>
        <span class="kicker">Enterprise-grade democracy for groups of 3 to 11 friends</span>
        <h1>Stop arguing in the group chat. Start arguing about voting methods.</h1>
        <p class="lede">Dingvote™ is your personalized voting &amp; polling assistant. Make a poll, send the link, and let seven
          scientifically rigorous counting methods tell you where you're going this Saturday.</p>
        <div class="row">
          <a class="btn btn-primary" href="#/new">Create a poll</a>
          <a class="btn" href="#/methods">How the methods work</a>
        </div>
      </div>
      <div class="stats">
        <div class="stat"><b>${polls.length}</b><span>polls launched</span></div>
        <div class="stat"><b>${total}</b><span>ballots processed</span></div>
        <div class="stat"><b>7</b><span>ways to be outvoted</span></div>
        <div class="stat"><b>99.2%</b><span>democracy uptime*</span></div>
        <div class="stat"><b>0</b><span>arguments settled</span></div>
        <div class="stat"><b>∞</b><span>synergy</span></div>
      </div>
    </section>

    <h2>Open polls</h2>
    ${open.length ? `<div class="poll-list">${open.map(item).join("")}</div>` : `
      <div class="card empty"><div class="big">🦗</div><p>No open polls. Your friend group is either in perfect agreement or not speaking.</p>
      <a class="btn btn-primary" href="#/new">Start one</a></div>`}

    ${closed.length ? `<h2 style="margin-top:32px">The archives</h2><div class="poll-list">${closed.map(item).join("")}</div>` : ""}

    <div class="testimonials">
      ${TESTIMONIALS.map(([q, who]) => `<div class="quote">“${esc(q)}”<cite>— ${esc(who)}</cite></div>`).join("")}
    </div>
    <p class="tiny" style="margin-top:20px">*Uptime figure was decided by a Dingvote™ poll.</p>`;
}

// ---------- Create poll ----------

function renderNew() {
  const optRow = (v = "") => `
    <div class="opt-row">
      <input type="text" class="opt" maxlength="120" placeholder="An option" value="${esc(v)}">
      <button type="button" class="icon-btn rm-opt" aria-label="Remove option" data-tip="Remove">✕</button>
    </div>`;

  app.innerHTML = `
    <h1>Launch a poll</h1>
    <p class="muted">Fill this out. Dingvote™ will handle the democracy.</p>
    <form id="new-poll" class="card" autocomplete="off">
      <div class="field">
        <label for="title">What are we deciding?</label>
        <input type="text" id="title" maxlength="200" required placeholder="Which escape room on Saturday?">
      </div>
      <div class="field">
        <label for="desc">Details <span class="hint">(optional)</span></label>
        <textarea id="desc" maxlength="2000" placeholder="Budget, date, who's driving, emotional stakes…"></textarea>
      </div>
      <div class="field">
        <label>Options <span class="hint">(2 to 30)</span></label>
        <div id="opts">${optRow()}${optRow()}${optRow()}</div>
        <button type="button" class="btn btn-sm" id="add-opt">+ Add option</button>
      </div>
      <div class="field">
        <label>Voting method</label>
        <p class="hint" style="margin-top:-2px">This is how people vote and who gets crowned. Results also get re-tallied under every other method for comparison.</p>
        <div class="method-grid">
          ${METHOD_ORDER.map((k, i) => `
            <label class="method-card">
              <input type="radio" name="method" value="${k}" ${k === "irv" ? "checked" : ""}>
              <b>${esc(METHODS[k].name)}</b>
              <span>${esc(METHODS[k].short)}</span>
            </label>`).join("")}
        </div>
        <p class="hint" id="method-blurb" style="margin-top:10px"></p>
      </div>
      <div class="grid-2" style="gap:16px;margin-bottom:18px">
        <div>
          <label for="closes">Auto-close <span class="hint">(optional)</span></label>
          <input type="datetime-local" id="closes">
        </div>
        <div>
          <label>&nbsp;</label>
          <label class="check"><input type="checkbox" id="hide"> <span>Hide results until the poll closes <span class="hint">(no peeking, no bandwagons)</span></span></label>
        </div>
      </div>
      <div id="form-err"></div>
      <button class="btn btn-primary" type="submit">Launch poll 🚀</button>
    </form>`;

  const opts = document.getElementById("opts");
  const blurb = document.getElementById("method-blurb");
  const syncBlurb = () => {
    const m = document.querySelector('input[name="method"]:checked').value;
    blurb.textContent = METHODS[m].blurb;
  };
  syncBlurb();
  document.querySelectorAll('input[name="method"]').forEach((r) => r.addEventListener("change", syncBlurb));

  document.getElementById("add-opt").addEventListener("click", () => {
    if (opts.querySelectorAll(".opt").length >= 30) return toast("30 options max. Have mercy on your friends.");
    opts.insertAdjacentHTML("beforeend", optRow());
    opts.querySelector(".opt-row:last-child input").focus();
  });
  opts.addEventListener("click", (e) => {
    if (!e.target.closest(".rm-opt")) return;
    if (opts.querySelectorAll(".opt-row").length <= 2) return toast("A poll needs at least two options. That's the whole thing.");
    e.target.closest(".opt-row").remove();
  });
  opts.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.classList.contains("opt")) {
      e.preventDefault();
      document.getElementById("add-opt").click();
    }
  });

  document.getElementById("new-poll").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("form-err");
    errBox.innerHTML = "";
    const title = document.getElementById("title").value.trim();
    const description = document.getElementById("desc").value.trim();
    const options = [...opts.querySelectorAll(".opt")].map((i) => i.value.trim()).filter(Boolean);
    const method = document.querySelector('input[name="method"]:checked').value;
    const closesVal = document.getElementById("closes").value;
    const hide = document.getElementById("hide").checked;

    const lower = options.map((o) => o.toLowerCase());
    let problem = "";
    if (!title) problem = "Give your poll a title.";
    else if (options.length < 2) problem = "You need at least two options.";
    else if (new Set(lower).size !== lower.length) problem = "Two options have the same name. Dingvote™ is good, but not that good.";
    else if (closesVal && new Date(closesVal) <= new Date()) problem = "The auto-close time is in the past. Time travel is a Premium feature.";
    if (problem) return (errBox.innerHTML = `<div class="notice err">${esc(problem)}</div>`);

    const btn = e.submitter || e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    btn.textContent = "Launching…";
    const { data, error } = await sb.rpc("create_poll", {
      p_title: title,
      p_description: description,
      p_options: options,
      p_method: method,
      p_closes_at: closesVal ? new Date(closesVal).toISOString() : null,
      p_hide_results: hide,
    });
    if (error) {
      btn.disabled = false;
      btn.textContent = "Launch poll 🚀";
      return (errBox.innerHTML = `<div class="notice err">${esc(errMsg(error))}</div>`);
    }
    store.setAdmin(data.id, data.admin_code);
    renderCreated(data.id, data.admin_code, title);
  });
}

function renderCreated(id, code, title) {
  history.replaceState(null, "", `#/poll/${id}`);
  app.innerHTML = `
    <div class="card" style="text-align:center">
      <div style="font-size:3rem">🛎️</div>
      <h1>Poll launched.</h1>
      <p class="muted">“${esc(title)}” is now live. Democracy is in your hands. Please wash them.</p>
    </div>
    <div class="grid-2">
      <div class="card">
        <h2>Share with your friends</h2>
        <p class="card-sub">Anyone with this link can vote.</p>
        <div class="code-box">${esc(pollLink(id))}</div>
        <button class="btn btn-primary btn-sm" id="cp-share">Copy voting link</button>
      </div>
      <div class="card admin-box">
        <h2>Your secret admin link</h2>
        <p class="card-sub">Lets you close, reopen or delete the poll and remove ballots. This browser remembers it,
          but save it somewhere: Dingvote™ only shows it once and cannot recover it.</p>
        <div class="code-box">${esc(adminLink(id, code))}</div>
        <button class="btn btn-gold btn-sm" id="cp-admin">Copy admin link</button>
      </div>
    </div>
    <a class="btn btn-primary" href="#/poll/${id}">Go to the poll →</a>`;
  document.getElementById("cp-share").onclick = () => copy(pollLink(id));
  document.getElementById("cp-admin").onclick = () => copy(adminLink(id, code), "Admin link copied. Guard it with your life (or a notes app).");
  // The address already points at the poll, so the link alone won't fire hashchange.
  app.querySelector(`a[href="#/poll/${id}"]`).onclick = (e) => {
    e.preventDefault();
    route();
  };
}

// ---------- Poll page ----------

async function renderPoll(id, query) {
  app.innerHTML = loadingHTML();

  const urlCode = query.get("admin");
  if (urlCode) {
    const { data: ok } = await sb.rpc("check_admin", { p_poll_id: id, p_code: urlCode });
    if (ok) {
      store.setAdmin(id, urlCode);
      toast("Admin powers activated. Use them wisely.");
    } else toast("That admin code didn't work.");
    history.replaceState(null, "", `#/poll/${id}`);
  }

  const state = { poll: null, votes: [], admin: store.admin(id) };

  async function load() {
    const [p, v] = await Promise.all([
      sb.from("polls").select("*").eq("id", id).maybeSingle(),
      sb.from("votes").select("id,voter_name,ballot,created_at,updated_at").eq("poll_id", id).order("created_at"),
    ]);
    if (p.error) throw p.error;
    if (v.error) throw v.error;
    state.poll = p.data;
    state.votes = v.data || [];
  }

  await load();
  if (!state.poll) {
    app.innerHTML = `<div class="card empty"><div class="big">🕳️</div><h2>Poll not found</h2>
      <p>It was deleted, or never existed, or is hiding. Dingvote™ cannot tell which.</p><a class="btn" href="#/">All polls</a></div>`;
    return;
  }

  app.innerHTML = `
    <div id="poll-head"></div>
    <div id="poll-vote"></div>
    <div id="poll-results"></div>
    <div id="poll-admin"></div>`;

  const renderAll = () => {
    renderHead(state);
    renderResults(state);
    renderAdmin(state, { reload, renderAll });
  };

  async function reload() {
    await load();
    if (!state.poll) {
      toast("This poll was deleted.");
      location.hash = "#/";
      return;
    }
    renderAll();
    voteForm.refresh();
  }

  const voteForm = renderVote(state, { reload });
  renderAll();

  // Live updates
  let pending;
  const channel = sb
    .channel("poll-" + id)
    .on("postgres_changes", { event: "*", schema: "public", table: "votes", filter: `poll_id=eq.${id}` }, () => {
      clearTimeout(pending);
      pending = setTimeout(() => reload().catch(console.error), 300);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "polls", filter: `id=eq.${id}` }, () => {
      clearTimeout(pending);
      pending = setTimeout(() => reload().catch(console.error), 300);
    })
    .subscribe();
  // Close-time watcher: flip the page when the poll auto-closes.
  const timer = setInterval(() => {
    const p = state.poll;
    if (p?.closes_at && new Date(p.closes_at) <= new Date() && voteForm.isShowingForm()) reload().catch(console.error);
  }, 15000);
  cleanup.push(() => sb.removeChannel(channel), () => clearInterval(timer), () => clearTimeout(pending));
}

function renderHead(state) {
  const { poll, votes } = state;
  const open = pollIsOpen(poll);
  document.getElementById("poll-head").innerHTML = `
    <div class="row" style="gap:8px;margin-bottom:10px">
      <span class="pill ${open ? "pill-open" : "pill-closed"}">${open ? "Open" : "Closed"}</span>
      <span class="pill">${esc(METHODS[poll.method].name)}</span>
      <span class="pill">${votes.length} ${votes.length === 1 ? "ballot" : "ballots"}</span>
      ${poll.hide_results ? `<span class="pill">Results sealed until close</span>` : ""}
      ${state.admin ? `<span class="pill" style="background:var(--gold-soft)">You're the admin</span>` : ""}
    </div>
    <h1>${esc(poll.title)}</h1>
    ${poll.description ? `<p class="muted" style="white-space:pre-wrap">${esc(poll.description)}</p>` : ""}
    <div class="row" style="margin-bottom:24px">
      <span class="tiny">Created ${timeAgo(poll.created_at)}${open && poll.closes_at ? ` · closes ${timeUntil(poll.closes_at)}` : ""}</span>
      <span class="spacer"></span>
      <button class="btn btn-sm" id="oracle" data-tip="Ignore everyone and pick at random">🔮 Ask the Oracle</button>
      <button class="btn btn-sm btn-primary" id="share">Copy voting link</button>
    </div>`;
  document.getElementById("share").onclick = () => copy(pollLink(poll.id));
  document.getElementById("oracle").onclick = () => {
    const choice = pick(poll.options);
    toast(`${pick(ORACLE)}: ${choice}. (Not binding. Entirely random.)`);
  };
}

// ---------- Ballot widgets ----------

function ballotWidget(container, method, options) {
  const n = options.length;
  const kind = METHODS[method].ballot;
  let state;
  const reset = () => {
    state = kind === "choice" ? null : kind === "approve" ? new Set() : kind === "rank" ? [] : new Array(n).fill(0);
  };
  reset();

  function draw() {
    if (kind === "choice") {
      container.innerHTML = `<div class="choice-list" role="radiogroup">${options.map((o, i) => `
        <label class="choice"><input type="radio" name="dv-choice" value="${i}" ${state === i ? "checked" : ""}> ${esc(o)}</label>`).join("")}</div>`;
      container.querySelectorAll("input").forEach((el) => (el.onchange = () => (state = Number(el.value))));
    } else if (kind === "approve") {
      container.innerHTML = `<div class="choice-list">${options.map((o, i) => `
        <label class="choice"><input type="checkbox" value="${i}" ${state.has(i) ? "checked" : ""}> ${esc(o)}</label>`).join("")}</div>`;
      container.querySelectorAll("input").forEach((el) => (el.onchange = () => {
        el.checked ? state.add(Number(el.value)) : state.delete(Number(el.value));
      }));
    } else if (kind === "rank") {
      const unranked = options.map((_, i) => i).filter((i) => !state.includes(i));
      container.innerHTML = `
        <div class="rank-list">
          ${state.map((i, p) => `
            <div class="rank-item ranked">
              <span class="rank-num">${p + 1}</span>
              <span class="rank-label">${esc(options[i])}</span>
              <span class="rank-btns">
                <button type="button" class="icon-btn" data-act="up" data-i="${i}" ${p === 0 ? "disabled" : ""} aria-label="Move up">↑</button>
                <button type="button" class="icon-btn" data-act="down" data-i="${i}" ${p === state.length - 1 ? "disabled" : ""} aria-label="Move down">↓</button>
                <button type="button" class="icon-btn" data-act="rm" data-i="${i}" aria-label="Unrank">✕</button>
              </span>
            </div>`).join("")}
          ${unranked.length ? `<p class="tiny" style="margin:6px 0 0">${state.length ? "Tap to rank next (optional):" : "Tap options in order of preference, favorite first:"}</p>` : ""}
          ${unranked.map((i) => `
            <div class="rank-item unranked" role="button" tabindex="0" data-act="add" data-i="${i}" style="cursor:pointer">
              <span class="rank-num">+</span>
              <span class="rank-label">${esc(options[i])}</span>
            </div>`).join("")}
        </div>
        ${state.length ? `<button type="button" class="btn btn-xs" data-act="clear" style="margin-top:8px">Clear ranking</button>` : ""}`;
      const act = (el) => {
        const a = el.dataset.act;
        const i = Number(el.dataset.i);
        const p = state.indexOf(i);
        if (a === "add") state.push(i);
        if (a === "rm") state.splice(p, 1);
        if (a === "up" && p > 0) [state[p - 1], state[p]] = [state[p], state[p - 1]];
        if (a === "down" && p < state.length - 1) [state[p + 1], state[p]] = [state[p], state[p + 1]];
        if (a === "clear") state = [];
        draw();
      };
      container.querySelectorAll("[data-act]").forEach((el) => {
        el.onclick = () => act(el);
        el.onkeydown = (e) => { if ((e.key === "Enter" || e.key === " ") && el.dataset.act === "add") { e.preventDefault(); act(el); } };
      });
    } else {
      container.innerHTML = `<div class="choice-list">${options.map((o, i) => `
        <div class="score-row">
          <span>${esc(o)}</span>
          <span class="stars" role="radiogroup" aria-label="Score for ${esc(o)}">
            <button type="button" class="star-btn zero ${state[i] === 0 ? "on" : ""}" data-i="${i}" data-s="0" aria-label="0 stars">0</button>
            ${[1, 2, 3, 4, 5].map((s) => `<button type="button" class="star-btn ${state[i] >= s ? "on" : ""}" data-i="${i}" data-s="${s}" aria-label="${s} stars">★</button>`).join("")}
          </span>
        </div>`).join("")}</div>`;
      container.querySelectorAll(".star-btn").forEach((el) => (el.onclick = () => {
        state[Number(el.dataset.i)] = Number(el.dataset.s);
        draw();
      }));
    }
  }

  draw();

  return {
    load(ballot) {
      reset();
      if (!ballot) return draw();
      if (kind === "choice" && Number.isInteger(ballot.choice)) state = ballot.choice;
      if (kind === "approve" && Array.isArray(ballot.approve)) state = new Set(ballot.approve);
      if (kind === "rank" && Array.isArray(ballot.rank)) state = [...ballot.rank];
      if (kind === "scores" && Array.isArray(ballot.scores)) state = options.map((_, i) => Number(ballot.scores[i]) || 0);
      draw();
    },
    reset() { reset(); draw(); },
    value() {
      if (kind === "choice") {
        if (state === null) throw new Error("Pick an option first.");
        return { choice: state };
      }
      if (kind === "approve") {
        if (!state.size) throw new Error("Approve at least one option. Being against everything is not a strategy.");
        return { approve: [...state].sort((a, b) => a - b) };
      }
      if (kind === "rank") {
        if (!state.length) throw new Error("Rank at least one option.");
        return { rank: [...state] };
      }
      if (!state.some((s) => s > 0)) throw new Error("Give at least one option a star. Dingvote™ believes in you.");
      return { scores: [...state] };
    },
  };
}

function renderVote(state, { reload }) {
  const box = document.getElementById("poll-vote");
  let widget = null;
  let showingForm = false;

  const findVote = (name) => {
    const key = name.trim().toLowerCase();
    return key ? state.votes.find((v) => v.voter_name.trim().toLowerCase() === key) : null;
  };

  function draw() {
    const open = pollIsOpen(state.poll);
    showingForm = open;
    if (!open) {
      box.innerHTML = `<div class="notice">🔒 This poll is closed. The people have spoken${state.votes.length ? "" : " (silently, by not voting)"}.</div>`;
      widget = null;
      return;
    }
    box.innerHTML = `
      <form class="card" id="vote-form" autocomplete="off">
        <h2>Cast your ballot</h2>
        <p class="card-sub">${esc(METHODS[state.poll.method].blurb)}</p>
        <div class="field" style="max-width:360px">
          <label for="voter">Your name</label>
          <input type="text" id="voter" maxlength="60" required placeholder="So we know who to blame" value="${esc(store.name)}">
          <div class="tiny" id="voter-note" style="margin-top:4px"></div>
        </div>
        <div class="field" id="ballot"></div>
        <div id="vote-err"></div>
        <button class="btn btn-primary" type="submit" id="vote-btn">Submit ballot</button>
      </form>`;
    widget = ballotWidget(document.getElementById("ballot"), state.poll.method, state.poll.options);
    const nameEl = document.getElementById("voter");
    const note = document.getElementById("voter-note");
    const btn = document.getElementById("vote-btn");
    let lastMatch = null;
    const syncName = () => {
      const v = findVote(nameEl.value);
      if (v) {
        note.textContent = `Welcome back, ${v.voter_name}. Submitting again replaces your earlier ballot.`;
        btn.textContent = "Update ballot";
        if (lastMatch !== v.id) widget.load(v.ballot);
        lastMatch = v.id;
      } else {
        note.textContent = "";
        btn.textContent = "Submit ballot";
        if (lastMatch) widget.reset();
        lastMatch = null;
      }
    };
    nameEl.addEventListener("input", syncName);
    syncName();

    document.getElementById("vote-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = document.getElementById("vote-err");
      err.innerHTML = "";
      const name = nameEl.value.trim();
      if (!name) return (err.innerHTML = `<div class="notice err">Enter your name. Anonymous democracy is a Premium feature.</div>`);
      let ballot;
      try {
        ballot = widget.value();
      } catch (ex) {
        return (err.innerHTML = `<div class="notice err">${esc(ex.message)}</div>`);
      }
      btn.disabled = true;
      const wasUpdate = !!findVote(name);
      const { error } = await sb.rpc("cast_vote", { p_poll_id: state.poll.id, p_name: name, p_ballot: ballot });
      btn.disabled = false;
      if (error) return (err.innerHTML = `<div class="notice err">${esc(errMsg(error))}</div>`);
      store.name = name;
      toast(wasUpdate ? "Ballot updated. Flip-flopping noted." : pick([
        "🛎️ Ding! Ballot received.",
        "🛎️ Ding! Your voice has been heard (by a database).",
        "🛎️ Ding! Democracy thanks you for your service.",
      ]));
      await reload();
      document.getElementById("poll-results")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  draw();
  return {
    refresh() {
      const open = pollIsOpen(state.poll);
      // Don't wipe someone's half-filled ballot on a live update; only redraw on open/close change.
      if (open !== showingForm) draw();
      else if (open) {
        const nameEl = document.getElementById("voter");
        nameEl?.dispatchEvent(new Event("input"));
      }
    },
    isShowingForm: () => showingForm,
  };
}

// ---------- Results ----------

function winnersText(ws, options) {
  if (!ws.length) return "Nobody (yet)";
  return ws.map((i) => options[i]).join(" & ") + (ws.length > 1 ? " (tie)" : "");
}

function ballotSummary(ballot, options) {
  const o = (i) => esc(options[i] ?? "?");
  if (!ballot) return "";
  if ("choice" in ballot) return o(ballot.choice);
  if ("approve" in ballot) return ballot.approve.map(o).join(", ");
  if ("rank" in ballot) return ballot.rank.map((i, p) => `${p + 1}. ${o(i)}`).join(" › ");
  if ("scores" in ballot)
    return ballot.scores
      .map((s, i) => [s, i])
      .filter(([s]) => s > 0)
      .sort((a, b) => b[0] - a[0])
      .map(([s, i]) => `${o(i)} ${"★".repeat(s)}`)
      .join(", ");
  return "";
}

const ESTIMATE_NOTES = {
  choice: "Ballots only named one favorite, so Dingvote™ treats that pick as first place and everything else as tied for last.",
  approve: "Ballots were approve/disapprove, so approved options count as tied for first (5★) and the rest tied for last (0★).",
  rank: "Ballots were rankings. For approval, the top half of each ranking counts as approved. For scores, rank positions are spread evenly from 5★ down to 0★.",
  scores: "Ballots were star ratings. Higher stars rank higher, equal stars tie, and 3★ or more counts as approval.",
};

function methodDetail(key, t, poll, total) {
  const options = poll.options;
  const winSet = new Set(t.winners);
  const est = isEstimated(poll.method, key);
  const estNote = est
    ? `<p class="tiny" style="margin-top:12px">📐 Estimated. ${esc(ESTIMATE_NOTES[METHODS[poll.method].ballot])}</p>`
    : "";
  let body = "";

  if (key === "plurality" || key === "approval" || key === "borda") {
    const unit = { plurality: ["vote", "votes"], approval: ["approval", "approvals"], borda: ["point", "points"] }[key];
    body = barChart(options, t.counts, {
      winners: winSet,
      format: (v) => fmt(v),
      tip: (i, v) => `${options[i]}: ${fmt(v)} ${v === 1 ? unit[0] : unit[1]}${key !== "borda" && total ? ` (${Math.round((100 * v) / total)}% of ballots)` : ""}`,
    });
    if (key === "borda") body += `<p class="tiny" style="margin-top:10px">Each option earns 1 point per option ranked below it on each ballot. Ties split the difference.</p>`;
  } else if (key === "score") {
    body = barChart(options, t.counts, {
      winners: winSet,
      max: MAX_SCORE,
      format: (v) => `${v.toFixed(2)}★`,
      tip: (i, v) => `${options[i]}: ${v.toFixed(2)} average stars (${fmt(t.totals[i])} total)`,
    });
  } else if (key === "star") {
    body = `<h3>Scoring round</h3>` + barChart(options, t.counts, {
      winners: new Set(t.finalists),
      format: (v) => `${fmt(v)}★`,
      tip: (i, v) => `${options[i]}: ${fmt(v)} total stars${t.finalists.includes(i) ? " (finalist)" : ""}`,
    });
    if (t.finalistTie) body += `<p class="tiny" style="margin-top:8px">⚖️ Several options tied for a finalist spot. Dingvote™ broke the tie by most 5★ ratings, then by list order.</p>`;
    if (t.runoff) body += `<h3 style="margin-top:18px">Automatic runoff</h3>` + runoffBar(t.runoff, options);
  } else if (key === "irv") {
    body = roundsTable(t.rounds, options, t.winners);
  } else if (key === "condorcet") {
    body = (t.cycle
      ? `<div class="notice">🌀 <b>Condorcet cycle detected.</b> Every option loses to something (rock, paper, scissors style). Dingvote™ falls back to whoever won the most head-to-head matchups.</div>`
      : t.condorcetWinner >= 0
        ? `<p class="muted"><b>${esc(options[t.condorcetWinner])}</b> beats every other option head to head. A true Condorcet winner. Very rare. Very majestic.</p>`
        : "") + matrixTable(t.matrix, options, total);
  }

  return body + estNote;
}

function renderResults(state) {
  const box = document.getElementById("poll-results");
  const { poll, votes } = state;
  const options = poll.options;
  const total = votes.length;
  const open = pollIsOpen(poll);

  if (poll.hide_results && open && !state.admin) {
    box.innerHTML = `<div class="card empty"><div class="big">🐉</div><h2>Results are sealed</h2>
      <p>Dingvote™ is sitting on ${total} ${total === 1 ? "ballot" : "ballots"} like a dragon on gold until the poll closes.</p></div>`;
    return;
  }
  if (!total) {
    box.innerHTML = `<div class="card empty"><div class="big">📭</div><h2>No ballots yet</h2><p>Be the first. Set the tone. Become a legend.</p></div>`;
    return;
  }

  const all = tallyAll(votes, options.length);
  const native = all[poll.method];
  const nativeWin = native.winners;

  // How many methods crown the same single winner as the official method.
  const agreeing = nativeWin.length === 1 ? METHOD_ORDER.filter((k) => all[k].winners.length === 1 && all[k].winners[0] === nativeWin[0]) : [];
  const agreePct = Math.round((100 * agreeing.length) / METHOD_ORDER.length);
  const verdict =
    nativeWin.length !== 1 ? "Inconclusive. Dingvote™ recommends a rematch, or rock-paper-scissors."
    : agreePct === 100 ? "Unanimous across every method. Mathematically, there is nothing to argue about. You will argue anyway."
    : agreePct >= 70 ? "Strong mandate. A few methods dissent, but they're probably just being contrarian."
    : agreePct >= 40 ? "Contested. The winner depends on how you count, which is the most democratic outcome of all."
    : "Chaos. The official winner is the minority opinion among methods. Proceed at your own risk.";

  const sealLabel = open ? "PROVISIONAL" : "CERTIFIED";
  box.innerHTML = `
    <h2>Results</h2>
    ${poll.hide_results && open ? `<div class="notice">👀 Admin preview. Voters can't see these until the poll closes.</div>` : ""}
    <div class="winner-banner">
      ${sealSVG(sealLabel)}
      <div>
        <div class="label">${open ? "Currently winning" : "Winner"} · ${esc(METHODS[poll.method].name)} · ${total} ${total === 1 ? "ballot" : "ballots"}</div>
        <div class="name">${esc(winnersText(nativeWin, options))}</div>
        ${open ? `<div class="tiny">Provisional. Polls are still open, so this could change.</div>` : ""}
      </div>
    </div>

    <div class="grid-2" style="margin-bottom:20px">
      <div class="card">
        <h3>Dingvote™ Consensus Index</h3>
        <div style="font-size:2rem;font-weight:800;letter-spacing:-.02em">${nativeWin.length === 1 ? `${agreeing.length} of ${METHOD_ORDER.length}` : "—"}</div>
        <div class="agree-meter" role="img" aria-label="${agreePct}% of methods agree"><div style="width:${agreePct}%"></div></div>
        <p class="tiny">methods agree with the official winner. ${esc(verdict)}</p>
      </div>
      <div class="card">
        <h3>Every method's verdict</h3>
        <div class="table-wrap"><table>
          <tbody>
            ${METHOD_ORDER.map((k) => `
              <tr>
                <td>${esc(METHODS[k].name)}${k === poll.method ? ` <span class="pill" style="background:var(--gold-soft)">official</span>` : ""}${isEstimated(poll.method, k) ? `<span class="est" data-tip="${esc(ESTIMATE_NOTES[METHODS[poll.method].ballot])}">est.</span>` : ""}</td>
                <td>${all[k].winners.length === 1 && all[k].winners[0] === nativeWin[0] && nativeWin.length === 1 ? `<span class="crown">👑</span>` : ""}<b>${esc(winnersText(all[k].winners, options))}</b></td>
              </tr>`).join("")}
          </tbody>
        </table></div>
      </div>
    </div>

    <div class="card">
      <div class="tabs" role="tablist">
        ${METHOD_ORDER.map((k) => `<button class="tab" role="tab" data-k="${k}" aria-selected="${k === poll.method}">${esc(METHODS[k].name)}${k === poll.method ? `<span class="native">●</span>` : ""}</button>`).join("")}
      </div>
      <div id="method-panel"></div>
    </div>

    <div class="card">
      <h2>The voter roll</h2>
      <p class="card-sub">Full transparency. Everyone can see everyone's ballot. Choose your friends wisely.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Name</th><th>Ballot</th><th class="num">When</th>${state.admin ? "<th></th>" : ""}</tr></thead>
        <tbody>
          ${votes.map((v) => `
            <tr>
              <td><b>${esc(v.voter_name)}</b></td>
              <td class="ballot-summary">${ballotSummary(v.ballot, options)}</td>
              <td class="num tiny">${timeAgo(v.updated_at || v.created_at)}</td>
              ${state.admin ? `<td><button class="btn btn-xs btn-danger" data-del-vote="${v.id}" data-name="${esc(v.voter_name)}">Remove</button></td>` : ""}
            </tr>`).join("")}
        </tbody>
      </table></div>
    </div>`;

  const panel = document.getElementById("method-panel");
  const show = (k) => {
    box.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.k === k)));
    panel.innerHTML = `
      <p class="muted" style="margin-bottom:6px">${esc(METHODS[k].blurb)}</p>
      <p style="margin-bottom:16px">Winner: <b>${esc(winnersText(all[k].winners, options))}</b></p>
      ${methodDetail(k, all[k], poll, total)}`;
    state.tab = k;
  };
  box.querySelectorAll(".tab").forEach((t) => (t.onclick = () => show(t.dataset.k)));
  show(state.tab || poll.method);

  box.querySelectorAll("[data-del-vote]").forEach((b) => (b.onclick = async () => {
    if (!confirm(`Remove ${b.dataset.name}'s ballot? This can't be undone.`)) return;
    const { error } = await sb.rpc("delete_vote", { p_poll_id: poll.id, p_code: state.admin, p_vote_id: b.dataset.delVote });
    if (error) return toast(errMsg(error));
    toast("Ballot removed. Democracy has been… curated.");
    state.votes = state.votes.filter((v) => v.id !== b.dataset.delVote);
    renderResults(state);
    renderHead(state);
  }));
}

// ---------- Admin ----------

function renderAdmin(state, { reload }) {
  const box = document.getElementById("poll-admin");
  const { poll } = state;
  if (!state.admin) {
    box.innerHTML = `<p class="tiny" style="margin-top:24px;text-align:center">Made this poll on another device? Open your admin link here to manage it.</p>`;
    return;
  }
  const open = pollIsOpen(poll);
  box.innerHTML = `
    <div class="card admin-box">
      <h2>Admin console</h2>
      <p class="card-sub">With great power comes great responsibility. Also a delete button.</p>
      <div class="row">
        ${open
          ? `<button class="btn btn-gold" id="adm-toggle">Close poll now</button>`
          : `<button class="btn btn-gold" id="adm-toggle">Reopen poll</button>`}
        <button class="btn" id="adm-link">Copy admin link</button>
        <button class="btn" id="adm-forget" data-tip="Remove admin powers from this browser">Forget admin on this device</button>
        <span class="spacer"></span>
        <button class="btn btn-danger" id="adm-delete">Delete poll</button>
      </div>
    </div>`;

  document.getElementById("adm-toggle").onclick = async () => {
    const { error } = await sb.rpc("set_poll_open", { p_poll_id: poll.id, p_code: state.admin, p_open: !open });
    if (error) return toast(errMsg(error));
    toast(open ? "Poll closed. The results are now Certified™." : "Poll reopened. Democracy resumes.");
    await reload();
  };
  document.getElementById("adm-link").onclick = () => copy(adminLink(poll.id, state.admin));
  document.getElementById("adm-forget").onclick = () => {
    if (!confirm("Remove admin powers from this browser? You'll need the admin link to get them back.")) return;
    store.clearAdmin(poll.id);
    state.admin = null;
    reload();
  };
  document.getElementById("adm-delete").onclick = async () => {
    if (!confirm(`Delete “${poll.title}” and all ${state.votes.length} ballots? This cannot be undone.`)) return;
    const { error } = await sb.rpc("delete_poll", { p_poll_id: poll.id, p_code: state.admin });
    if (error) return toast(errMsg(error));
    store.clearAdmin(poll.id);
    toast("Poll deleted. It's like it never happened.");
    location.hash = "#/";
  };
}

// ---------- Methods explainer ----------

function renderMethods() {
  app.innerHTML = `
    <h1>The seven methods</h1>
    <p class="muted">Every poll is officially decided by the method its creator picked, and every poll is also re-counted under
      all the others, so you can see whether the winner depends on how you count. (It often does. Welcome to social choice theory.)</p>
    <div class="card">
      ${METHOD_ORDER.map((k) => `
        <div class="method-explainer">
          <h3>${esc(METHODS[k].name)} <span class="pill">${esc(METHODS[k].short)}</span></h3>
          <p class="muted">${esc(METHODS[k].blurb)}</p>
        </div>`).join("")}
    </div>
    <div class="card">
      <h2>Re-counting under other methods</h2>
      <p class="muted">Ballots from one method don't always carry enough information for another, so Dingvote™ fills the gaps and labels the result <span class="est">est.</span></p>
      <ul class="muted">
        ${Object.values(ESTIMATE_NOTES).map((s) => `<li>${esc(s)}</li>`).join("")}
      </ul>
      <p class="muted">If you want the comparisons to be as fair as possible, pick a ranked or score method: they collect the most information.</p>
    </div>
    <a class="btn btn-primary" href="#/new">Create a poll</a>`;
}

// ---------- Boot ----------

fillTicker();
initTooltip();
initFly((on) => toast(on
  ? "Fly mode engaged. Dingvote™ accepts no liability for the fly."
  : "The fly has been escorted out. It did not vote."));
window.addEventListener("hashchange", route);
route();
