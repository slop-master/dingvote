// Dingvote tally engine. Pure functions, no DOM.
//
// Every ballot is stored in the shape of the method it was cast under:
//   plurality  { choice: i }
//   approval   { approve: [i, ...] }
//   irv/borda/condorcet  { rank: [i, ...] }   (best first, may be partial)
//   score/star { scores: [s0, s1, ...] }       (0..5 per option)
//
// To re-tally under other methods, each ballot is normalized to:
//   tiers   : array of arrays of option indices, best first. Options not listed
//             share an implied last tier.
//   scores  : number 0..5 per option
//   approve : Set of option indices

export const MAX_SCORE = 5;

export const METHODS = {
  plurality: {
    name: "Plurality",
    short: "Pick one",
    blurb: "Everyone picks one. Most picks wins. The method your ancestors used, and look how that turned out.",
    ballot: "choice",
  },
  approval: {
    name: "Approval",
    short: "Pick all you'd tolerate",
    blurb: "Check every option you can live with. Most checks wins. Peak 'I'm fine with whatever' energy.",
    ballot: "approve",
  },
  irv: {
    name: "Ranked choice (IRV)",
    short: "Rank them; losers get eliminated",
    blurb: "Rank options. Last place is eliminated each round and its votes move to the next choice, until someone has a majority. Like a reality show, but for escape rooms.",
    ballot: "rank",
  },
  borda: {
    name: "Borda count",
    short: "Rank them; points by position",
    blurb: "Rank options. Each option earns a point for every option ranked below it. Invented in 1770 by a Frenchman who wanted to elect scientists. Now electing brunch spots.",
    ballot: "rank",
  },
  condorcet: {
    name: "Condorcet",
    short: "Rank them; head-to-head matchups",
    blurb: "Rank options. Every pair goes head to head. The option that beats every other one wins. If nobody does, you have a cycle, and Dingvote™ falls back to most head-to-head wins (Copeland).",
    ballot: "rank",
  },
  score: {
    name: "Score",
    short: "Rate each 0–5",
    blurb: "Rate every option from 0 to 5 stars. Highest average wins. Yelp, but binding.",
    ballot: "scores",
  },
  star: {
    name: "STAR",
    short: "Rate each 0–5, then a runoff",
    blurb: "Score Then Automatic Runoff. Rate everything 0–5; the top two by total score face off, and whichever more people rated higher wins.",
    ballot: "scores",
  },
};

export const METHOD_ORDER = ["plurality", "approval", "irv", "borda", "condorcet", "score", "star"];

// ---------- Normalization ----------

function uniqValid(list, n) {
  const seen = new Set();
  const out = [];
  for (const raw of list || []) {
    const i = Number(raw);
    if (Number.isInteger(i) && i >= 0 && i < n && !seen.has(i)) {
      seen.add(i);
      out.push(i);
    }
  }
  return out;
}

export function normalizeBallot(ballot, n) {
  const empty = { tiers: [], scores: new Array(n).fill(0), approve: new Set() };
  if (!ballot || typeof ballot !== "object" || n < 1) return empty;

  if ("choice" in ballot) {
    const [c] = uniqValid([ballot.choice], n);
    if (c === undefined) return empty;
    const scores = new Array(n).fill(0);
    scores[c] = MAX_SCORE;
    return { tiers: [[c]], scores, approve: new Set([c]) };
  }

  if ("approve" in ballot) {
    const a = uniqValid(ballot.approve, n);
    const scores = new Array(n).fill(0);
    a.forEach((i) => (scores[i] = MAX_SCORE));
    return { tiers: a.length && a.length < n ? [a] : [], scores, approve: new Set(a) };
  }

  if ("rank" in ballot) {
    const r = uniqValid(ballot.rank, n);
    const scores = new Array(n).fill(0);
    // Spread ranked positions evenly from 5 (first) down toward 0 (last of all n).
    r.forEach((i, p) => (scores[i] = n > 1 ? (MAX_SCORE * (n - 1 - p)) / (n - 1) : MAX_SCORE));
    const approveCount = Math.ceil(n / 2);
    return {
      tiers: r.map((i) => [i]),
      scores,
      approve: new Set(r.slice(0, approveCount)),
    };
  }

  if ("scores" in ballot) {
    const scores = new Array(n).fill(0).map((_, i) => {
      const s = Number((ballot.scores || [])[i]);
      return Number.isFinite(s) ? Math.max(0, Math.min(MAX_SCORE, s)) : 0;
    });
    const levels = [...new Set(scores.filter((s) => s > 0))].sort((a, b) => b - a);
    const tiers = levels.map((lv) => scores.map((s, i) => (s === lv ? i : -1)).filter((i) => i >= 0));
    // A tier that covers every option says nothing about preference.
    const useful = tiers.length === 1 && tiers[0].length === n ? [] : tiers;
    const approve = new Set(scores.map((s, i) => (s >= 3 ? i : -1)).filter((i) => i >= 0));
    return { tiers: useful, scores, approve };
  }

  return empty;
}

// Position (0 = best) of each option on a normalized ballot; unlisted options
// share the last position.
function tierIndex(norm, n) {
  const pos = new Array(n).fill(norm.tiers.length);
  norm.tiers.forEach((tier, t) => tier.forEach((i) => (pos[i] = t)));
  return pos;
}

// ---------- Helpers ----------

function topIndices(values, eps = 1e-9) {
  let best = -Infinity;
  values.forEach((v) => (best = Math.max(best, v)));
  if (!Number.isFinite(best)) return [];
  return values.map((v, i) => (Math.abs(v - best) < eps ? i : -1)).filter((i) => i >= 0);
}

function sum(arr) {
  return arr.reduce((a, b) => a + b, 0);
}

// ---------- Methods ----------

export function tallyPlurality(norms, n) {
  const counts = new Array(n).fill(0);
  for (const b of norms) {
    const top = b.tiers[0];
    if (top && top.length) top.forEach((i) => (counts[i] += 1 / top.length));
  }
  return { counts, winners: sum(counts) ? topIndices(counts) : [], metric: "votes" };
}

export function tallyApproval(norms, n) {
  const counts = new Array(n).fill(0);
  for (const b of norms) b.approve.forEach((i) => (counts[i] += 1));
  return { counts, winners: sum(counts) ? topIndices(counts) : [], metric: "approvals" };
}

export function tallyBorda(norms, n) {
  const points = new Array(n).fill(0);
  for (const b of norms) {
    if (!b.tiers.length) continue;
    const pos = tierIndex(b, n);
    const tierSize = new Map();
    pos.forEach((p) => tierSize.set(p, (tierSize.get(p) || 0) + 1));
    for (let i = 0; i < n; i++) {
      let below = 0;
      for (let j = 0; j < n; j++) if (pos[j] > pos[i]) below++;
      points[i] += below + (tierSize.get(pos[i]) - 1) / 2;
    }
  }
  return { counts: points, winners: sum(points) ? topIndices(points) : [], metric: "points" };
}

export function pairwiseMatrix(norms, n) {
  // m[a][b] = number of ballots preferring a over b
  const m = Array.from({ length: n }, () => new Array(n).fill(0));
  for (const b of norms) {
    if (!b.tiers.length) continue;
    const pos = tierIndex(b, n);
    for (let a = 0; a < n; a++)
      for (let c = 0; c < n; c++) if (a !== c && pos[a] < pos[c]) m[a][c]++;
  }
  return m;
}

export function tallyCondorcet(norms, n) {
  const m = pairwiseMatrix(norms, n);
  const wins = new Array(n).fill(0);
  const copeland = new Array(n).fill(0);
  for (let a = 0; a < n; a++)
    for (let b = 0; b < n; b++) {
      if (a === b) continue;
      if (m[a][b] > m[b][a]) {
        wins[a]++;
        copeland[a] += 1;
      } else if (m[a][b] === m[b][a]) copeland[a] += 0.5;
    }
  const condorcetWinner = wins.findIndex((w) => w === n - 1);
  const anyPrefs = m.some((row) => row.some((v) => v > 0));
  if (!anyPrefs) return { matrix: m, counts: copeland, winners: [], condorcetWinner: -1, cycle: false, metric: "head-to-head wins" };
  if (condorcetWinner >= 0)
    return { matrix: m, counts: copeland, winners: [condorcetWinner], condorcetWinner, cycle: false, metric: "head-to-head wins" };
  return { matrix: m, counts: copeland, winners: topIndices(copeland), condorcetWinner: -1, cycle: true, metric: "head-to-head wins" };
}

export function tallyIRV(norms, n) {
  const remaining = new Set([...Array(n).keys()]);
  const rounds = [];
  // Tie-break for elimination: lower Borda points goes first, then higher index.
  const borda = tallyBorda(norms, n).counts;

  while (remaining.size > 0) {
    const counts = new Array(n).fill(0);
    let exhausted = 0;
    for (const b of norms) {
      let placed = false;
      for (const tier of b.tiers) {
        const live = tier.filter((i) => remaining.has(i));
        if (live.length) {
          live.forEach((i) => (counts[i] += 1 / live.length));
          placed = true;
          break;
        }
      }
      if (!placed) exhausted++;
    }
    const active = [...remaining].reduce((a, i) => a + counts[i], 0);
    const round = { counts, remaining: [...remaining], exhausted, active, eliminated: null };
    rounds.push(round);

    if (active === 0) return { rounds, winners: [], counts: rounds[0].counts, metric: "first-choice votes" };

    const liveList = [...remaining];
    const leader = liveList.reduce((a, b) => (counts[b] > counts[a] ? b : a));
    if (counts[leader] > active / 2 || remaining.size === 1) {
      return { rounds, winners: [leader], counts: rounds[0].counts, metric: "first-choice votes" };
    }
    const maxC = Math.max(...liveList.map((i) => counts[i]));
    const minC = Math.min(...liveList.map((i) => counts[i]));
    if (Math.abs(maxC - minC) < 1e-9) {
      // Everyone left is exactly tied: it's a tie between them.
      return { rounds, winners: liveList, counts: rounds[0].counts, metric: "first-choice votes" };
    }
    const losers = liveList.filter((i) => Math.abs(counts[i] - minC) < 1e-9);
    losers.sort((a, b) => borda[a] - borda[b] || b - a);
    round.eliminated = losers[0];
    remaining.delete(losers[0]);
  }
  return { rounds, winners: [], counts: new Array(n).fill(0), metric: "first-choice votes" };
}

export function tallyScore(norms, n) {
  const totals = new Array(n).fill(0);
  norms.forEach((b) => b.scores.forEach((s, i) => (totals[i] += s)));
  const avgs = totals.map((t) => (norms.length ? t / norms.length : 0));
  return { counts: avgs, totals, winners: sum(totals) ? topIndices(totals) : [], metric: "average stars" };
}

export function tallySTAR(norms, n) {
  const { totals } = tallyScore(norms, n);
  // Finalist ties: more 5-star ratings first, then option order.
  const fives = new Array(n).fill(0);
  norms.forEach((x) => x.scores.forEach((s, i) => s === MAX_SCORE && fives[i]++));
  const order = [...Array(n).keys()].sort((a, b) => totals[b] - totals[a] || fives[b] - fives[a] || a - b);
  if (!sum(totals) || n < 2) return { counts: totals, winners: [], finalists: [], runoff: null, metric: "total stars" };
  const [a, b] = order;
  const finalistTie = n > 2 && totals[order[2]] === totals[b];
  let prefA = 0,
    prefB = 0,
    equal = 0;
  norms.forEach((x) => {
    if (x.scores[a] > x.scores[b]) prefA++;
    else if (x.scores[b] > x.scores[a]) prefB++;
    else equal++;
  });
  let winners;
  if (prefA !== prefB) winners = [prefA > prefB ? a : b];
  else if (totals[a] !== totals[b]) winners = [totals[a] > totals[b] ? a : b];
  else winners = [a, b];
  return { counts: totals, winners, finalists: [a, b], finalistTie, runoff: { a, b, prefA, prefB, equal }, metric: "total stars" };
}

const TALLIES = {
  plurality: tallyPlurality,
  approval: tallyApproval,
  irv: tallyIRV,
  borda: tallyBorda,
  condorcet: tallyCondorcet,
  score: tallyScore,
  star: tallySTAR,
};

// Run every method over the same votes.
export function tallyAll(votes, n) {
  const norms = votes.map((v) => normalizeBallot(v.ballot, n));
  const out = {};
  for (const key of METHOD_ORDER) out[key] = TALLIES[key](norms, n);
  return out;
}

// Which methods are an exact reading of a ballot cast under `native`, and which
// had to estimate missing information.
export function isEstimated(native, method) {
  if (native === method) return false;
  const nb = METHODS[native].ballot;
  const mb = METHODS[method].ballot;
  if (nb === mb) return false;
  // Ranked ballots fully determine plurality.
  if (nb === "rank" && method === "plurality") return false;
  return true;
}
