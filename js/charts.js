// Small HTML/SVG chart builders. Each returns an HTML string.
// Hover text comes from data-tip attributes (see initTooltip in app.js).

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function fmt(n) {
  return Math.abs(n - Math.round(n)) < 1e-9 ? String(Math.round(n)) : n.toFixed(1);
}

// Horizontal bars, sorted high to low. Winners get the darker step and bold label.
export function barChart(labels, values, { winners = new Set(), max, format = fmt, tip } = {}) {
  const top = max ?? Math.max(...values, 0);
  const rows = labels
    .map((label, i) => ({ label, i, v: values[i] }))
    .sort((a, b) => b.v - a.v || a.i - b.i);
  return `<div class="bars">${rows.map(({ label, i, v }) => {
    const pct = top > 0 ? (100 * v) / top : 0;
    const win = winners.has(i);
    return `
      <div class="bar-row ${win ? "win" : ""}" data-tip="${esc(tip ? tip(i, v) : `${label}: ${format(v)}`)}">
        <span class="bar-label">${win ? `<span class="crown" aria-label="winner">👑</span>` : ""}${esc(label)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${pct.toFixed(2)}%"></span></span>
        <span class="bar-value">${esc(format(v))}</span>
      </div>`;
  }).join("")}</div>`;
}

// IRV rounds: one row per option, one column per round.
export function roundsTable(rounds, options, winners) {
  if (!rounds.length) return `<p class="muted">No rounds to show.</p>`;
  const elimRound = new Array(options.length).fill(Infinity);
  rounds.forEach((r, k) => { if (r.eliminated !== null) elimRound[r.eliminated] = k; });
  const order = options
    .map((_, i) => i)
    .sort((a, b) => {
      const wa = winners.includes(a) ? 1 : 0, wb = winners.includes(b) ? 1 : 0;
      return wb - wa || elimRound[b] - elimRound[a] || rounds[0].counts[b] - rounds[0].counts[a];
    });
  const maxAll = Math.max(1, ...rounds.map((r) => r.active));
  const last = rounds[rounds.length - 1];

  const head = rounds.map((_, k) => `<th class="num">Round ${k + 1}</th>`).join("");
  const body = order.map((i) => {
    const cells = rounds.map((r, k) => {
      if (k > elimRound[i]) return `<td><span class="round-cell gone tiny">out</span></td>`;
      const v = r.counts[i];
      const isElim = r.eliminated === i;
      const w = Math.max(2, (60 * v) / maxAll);
      const tip = `${options[i]}, round ${k + 1}: ${fmt(v)} of ${fmt(r.active)} active votes (${r.active ? Math.round((100 * v) / r.active) : 0}%)${isElim ? ". Eliminated." : ""}`;
      return `<td data-tip="${esc(tip)}"><span class="round-cell ${isElim ? "elim" : ""}"><span class="round-bar" style="width:${w}px"></span>${fmt(v)}${isElim ? " ✕" : ""}</span></td>`;
    }).join("");
    const win = winners.includes(i);
    return `<tr><th scope="row" style="text-transform:none;letter-spacing:0;font-size:.9rem;color:var(--text)">${win ? "👑 " : ""}${esc(options[i])}</th>${cells}</tr>`;
  }).join("");

  const exhaustedRow = rounds.some((r) => r.exhausted)
    ? `<tr><th scope="row" class="tiny" style="text-transform:none;letter-spacing:0">Exhausted ballots</th>${rounds.map((r) => `<td class="tiny">${r.exhausted}</td>`).join("")}</tr>`
    : "";

  const majority = last.active / 2;
  return `
    <div class="table-wrap"><table class="rounds">
      <thead><tr><th>Option</th>${head}</tr></thead>
      <tbody>${body}${exhaustedRow}</tbody>
    </table></div>
    <div class="legend">
      <span><span class="swatch" style="background:var(--bar)"></span>votes that round</span>
      <span><span class="swatch" style="background:var(--div-neg)"></span>eliminated</span>
      <span>Majority needed in final round: more than ${fmt(majority)}</span>
    </div>
    <p class="tiny" style="margin-top:8px">Exhausted ballots ranked nobody still standing. Ties for last place are broken by Borda points.</p>`;
}

// Pairwise matrix: cell [row][col] = ballots preferring row over col.
// Color is diverging on the row's margin: blue = row wins, red = row loses, gray = tie.
export function matrixTable(m, options, total) {
  const n = options.length;
  const cellColor = (margin) => {
    if (!total || margin === 0) return "var(--div-mid)";
    const t = Math.min(1, Math.abs(margin) / total);
    const pct = Math.round(25 + 75 * t);
    const pole = margin > 0 ? "var(--div-pos)" : "var(--div-neg)";
    return `color-mix(in oklab, ${pole} ${pct}%, var(--div-mid))`;
  };
  const textColor = (margin) => (total && Math.abs(margin) / total > 0.45 ? "#fff" : "var(--text)");
  const head = options.map((o) => `<th class="colh" title="${esc(o)}">${esc(o)}</th>`).join("");
  const rows = options.map((o, a) => {
    const cells = options.map((_, b) => {
      if (a === b) return `<td class="cell" style="background:transparent;color:var(--text-3)">—</td>`;
      const margin = m[a][b] - m[b][a];
      const verdict = margin > 0 ? "wins" : margin < 0 ? "loses" : "ties";
      const tip = `${options[a]} vs ${options[b]}: ${m[a][b]}–${m[b][a]}, ${options[a]} ${verdict}`;
      return `<td class="cell" data-tip="${esc(tip)}" style="background:${cellColor(margin)};color:${textColor(margin)}">${m[a][b]}–${m[b][a]}</td>`;
    }).join("");
    return `<tr><th scope="row" class="rowh">${esc(o)}</th>${cells}</tr>`;
  }).join("");
  void n;
  return `
    <div class="table-wrap"><table class="matrix">
      <thead><tr><th></th>${head}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="legend">
      <span>Read across: row vs column, as "row's votes–column's votes".</span>
      <span><span class="swatch" style="background:var(--div-pos)"></span>row wins</span>
      <span><span class="swatch" style="background:var(--div-mid);border:1px solid var(--border)"></span>tie</span>
      <span><span class="swatch" style="background:var(--div-neg)"></span>row loses</span>
    </div>`;
}

// STAR runoff: one split bar.
export function runoffBar({ a, b, prefA, prefB, equal }, options) {
  const total = prefA + prefB + equal || 1;
  const seg = (cls, v, label) =>
    v ? `<div class="${cls}" style="flex:${v}" data-tip="${esc(`${label}: ${v} ${v === 1 ? "ballot" : "ballots"}`)}">${v}</div>` : "";
  return `
    <div class="runoff" role="img" aria-label="${esc(`${options[a]} preferred on ${prefA}, ${options[b]} on ${prefB}, no preference on ${equal}`)}">
      ${seg("ro-a", prefA, `Prefer ${options[a]}`)}
      ${seg("ro-eq", equal, "No preference")}
      ${seg("ro-b", prefB, `Prefer ${options[b]}`)}
    </div>
    <div class="legend">
      <span><span class="swatch" style="background:var(--div-pos)"></span>${esc(options[a])} (${Math.round((100 * prefA) / total)}%)</span>
      <span><span class="swatch" style="background:var(--div-mid);border:1px solid var(--border)"></span>rated equal</span>
      <span><span class="swatch" style="background:var(--div-neg)"></span>${esc(options[b])} (${Math.round((100 * prefB) / total)}%)</span>
    </div>`;
}

// The official-looking seal.
export function sealSVG(word) {
  const points = [];
  const spikes = 24;
  for (let k = 0; k < spikes * 2; k++) {
    const r = k % 2 ? 44 : 49;
    const ang = (Math.PI * k) / spikes;
    points.push(`${(50 + r * Math.cos(ang)).toFixed(1)},${(50 + r * Math.sin(ang)).toFixed(1)}`);
  }
  return `
    <svg class="seal" viewBox="0 0 100 100" role="img" aria-label="Dingvote ${esc(word)} result seal">
      <defs><path id="seal-arc" d="M 50,50 m -31,0 a 31,31 0 1,1 62,0 a 31,31 0 1,1 -62,0"/></defs>
      <g class="seal-spin">
        <polygon points="${points.join(" ")}" fill="var(--gold)"/>
        <circle cx="50" cy="50" r="40" fill="none" stroke="#fff" stroke-width="1" stroke-dasharray="2 2" opacity=".8"/>
        <text font-size="7.2" font-weight="700" fill="#1c1b19" letter-spacing="1.2">
          <textPath href="#seal-arc">DINGVOTE™ · ${esc(word)} RESULT · DINGVOTE™ ·</textPath>
        </text>
      </g>
      <circle cx="50" cy="50" r="22" fill="#fff4d4" stroke="#1c1b19" stroke-width="1"/>
      <text x="50" y="58" text-anchor="middle" font-size="22">🛎️</text>
    </svg>`;
}
