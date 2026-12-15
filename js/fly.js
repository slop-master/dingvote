// Fly mode: a small decorative fly that wanders over the page.
// It never takes clicks (pointer-events: none) and is hidden from screen readers.

const ART_URL = "img/fly.svg";
const STORE_KEY = "dv_fly";
const SIZE = 36;
const SPEED = 110; // px per second while flying

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let el = null;
let raf = 0;
let last = 0;
let fly = null;

function rand(a, b) { return a + Math.random() * (b - a); }

async function makeEl() {
  const box = document.createElement("div");
  box.className = "fly";
  box.setAttribute("aria-hidden", "true");
  try {
    const res = await fetch(ART_URL);
    if (!res.ok) throw new Error(res.status);
    box.innerHTML = await res.text();
  } catch {
    box.textContent = "🪰";
    box.classList.add("fly-emoji");
  }
  document.body.appendChild(box);
  return box;
}

function newFly() {
  return {
    x: rand(SIZE, innerWidth - SIZE),
    y: rand(SIZE, innerHeight - SIZE),
    heading: rand(0, Math.PI * 2),
    turn: 0,
    restFor: 0,
    nextRest: rand(4, 9),
  };
}

function step(now) {
  const dt = Math.min((now - last) / 1000, 0.05); // clamp after tab switches or jank
  last = now;
  const f = fly;

  if (f.restFor > 0) {
    f.restFor -= dt;
    if (f.restFor <= 0) {
      el.classList.remove("landed");
      f.nextRest = rand(4, 9);
    }
  } else {
    f.nextRest -= dt;
    if (f.nextRest <= 0) {
      f.restFor = rand(1, 3);
      el.classList.add("landed");
    }

    // Wobble: the turn rate drifts randomly, which gives loopy fly-like paths.
    f.turn += rand(-1, 1) * 18 * dt;
    f.turn = Math.max(-5, Math.min(5, f.turn * 0.97));

    // Steer back toward the middle when close to an edge.
    const margin = 70;
    if (f.x < margin || f.x > innerWidth - margin || f.y < margin || f.y > innerHeight - margin) {
      const toCenter = Math.atan2(innerHeight / 2 - f.y, innerWidth / 2 - f.x);
      let diff = toCenter - f.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      f.turn += diff * 6 * dt;
    }

    f.heading += f.turn * dt;
    f.x += Math.cos(f.heading) * SPEED * dt;
    f.y += Math.sin(f.heading) * SPEED * dt;
    f.x = Math.max(0, Math.min(innerWidth - SIZE, f.x));
    f.y = Math.max(0, Math.min(innerHeight - SIZE, f.y));
  }

  // Art faces up (-y); heading 0 points along +x, so add 90°.
  const deg = (f.heading * 180) / Math.PI + 90;
  el.style.transform = `translate(${f.x}px, ${f.y}px) rotate(${deg}deg)`;
  raf = requestAnimationFrame(step);
}

function startLoop() {
  if (raf || document.hidden) return;
  last = performance.now();
  raf = requestAnimationFrame(step);
}

function stopLoop() {
  cancelAnimationFrame(raf);
  raf = 0;
}

async function setOn(on, btn) {
  btn.setAttribute("aria-pressed", String(on));
  localStorage.setItem(STORE_KEY, on ? "1" : "0");
  if (on) {
    if (!el) el = await makeEl();
    if (btn.getAttribute("aria-pressed") !== "true") return; // toggled off while loading
    fly = newFly();
    el.classList.remove("landed");
    el.hidden = false;
    startLoop();
  } else {
    stopLoop();
    if (el) el.hidden = true;
  }
}

export function initFly(onToggle) {
  const btn = document.getElementById("fly-toggle");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const on = btn.getAttribute("aria-pressed") !== "true";
    setOn(on, btn);
    onToggle?.(on);
  });
  document.addEventListener("visibilitychange", () => {
    if (btn.getAttribute("aria-pressed") !== "true") return;
    document.hidden ? stopLoop() : startLoop();
  });
  // Restore a previous "on", but never start it uninvited for people who prefer less motion.
  if (localStorage.getItem(STORE_KEY) === "1" && !reducedMotion.matches) setOn(true, btn);
}
