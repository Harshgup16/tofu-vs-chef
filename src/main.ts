import { SoundEngine } from './audio';
import { S } from './i18n';
import { keyboardSpeed, quantizeMove, TOTAL_TICKS } from './math';
import { Stage } from './render/stage';
import { RunSim, type ZoneStats } from './sim/engine';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

interface RunLog {
  at: number;
  from: number;
  left: number;
  cm: number;
  won: boolean;
  count: ZoneStats[];
}

const LOG_KEY = (chef: number) => `tofu-vs-chef:runs:${chef}`;
const readRuns = (chef: number): RunLog[] => {
  try {
    const raw = localStorage.getItem(LOG_KEY(chef));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};
const saveRun = (chef: number, entry: RunLog): boolean => {
  const list = readRuns(chef);
  const prevBest = getBest(chef);
  if (!entry.from) {
    list.push(entry);
    try {
      localStorage.setItem(LOG_KEY(chef), JSON.stringify(list.slice(-30)));
    } catch {
      /* ignore */
    }
  }
  if (entry.from) return false;
  if (!prevBest) return true;
  if (entry.won && !prevBest.won) return true;
  if (entry.won && prevBest.won) return entry.left > prevBest.left;
  return !prevBest.won && entry.cm > prevBest.cm;
};
const getBest = (chef: number): RunLog | null => {
  const list = readRuns(chef).filter((r) => !r.from);
  if (!list.length) return null;
  return list.reduce((a, b) => {
    if (b.won && !a.won) return b;
    if (b.won && a.won) return b.left > a.left ? b : a;
    if (!a.won && !b.won) return b.cm > a.cm ? b : a;
    return a;
  });
};
const fmtPct = (v: number) => (v / 100).toFixed(1);

// Title diagonal 60° slash animation matching reference exact timings
function playTitleSlash(h1: HTMLElement, calm: boolean): { undo: () => void } | null {
  try {
    if (typeof h1.animate !== 'function') return null;
    const spans = [...h1.children] as HTMLElement[];
    if (spans.length < 2) return null;
    const parent = h1.parentElement!;
    const pr = parent.getBoundingClientRect();
    const hr = h1.getBoundingClientRect();
    const fs = parseFloat(getComputedStyle(h1).fontSize) || 40;
    const range = document.createRange();
    range.selectNodeContents(spans[1]);
    const cr = range.getBoundingClientRect();
    const box = { l: cr.left - hr.left, t: cr.top - hr.top, r: cr.right - hr.left, b: cr.bottom - hr.top };
    const mid = { x: (box.l + box.r) / 2, y: (box.t + box.b) / 2 };
    const dx = -Math.cos(Math.PI / 3);
    const dy = Math.sin(Math.PI / 3);
    const nx = -dy;
    const ny = dx;
    const big = 4 * (hr.width + hr.height) + 400;
    const pt = (u: number, v: number) => [mid.x + dx * u + nx * v, mid.y + dy * u + ny * v];
    const poly = (side: number) =>
      `polygon(${[[-big, 0], [big, 0], [big, side * big], [-big, side * big]]
        .map(([u, v]) => pt(u, v).map((n) => `${n.toFixed(1)}px`).join(' '))
        .join(',')})`;

    const act = parent.querySelector<HTMLElement>('.act');
    parent.classList.add('cut');
    h1.style.visibility = 'hidden';
    if (act) act.inert = true;

    const clones: HTMLElement[] = [];
    const clonePart = (hideIdx: number) => {
      const c = h1.cloneNode(true) as HTMLElement;
      c.setAttribute('aria-hidden', 'true');
      c.style.visibility = '';
      (c.children[hideIdx] as HTMLElement).style.visibility = 'hidden';
      h1.after(c);
      clones.push(c);
      return c;
    };
    const top = clonePart(1);
    const botA = clonePart(0);
    const botB = clonePart(0);
    botA.style.clipPath = poly(1);
    botB.style.clipPath = poly(-1);

    const beam = document.createElement('i');
    const [sx, sy] = pt(-fs * 1.4, 0);
    const rot = `rotate(${Math.atan2(dy, dx).toFixed(4)}rad)`;
    beam.className = 'slash';
    const thick = Math.max(2, fs * 0.04);
    beam.style.cssText = `left:${(hr.left - pr.left + sx).toFixed(1)}px;top:${(hr.top - pr.top + sy).toFixed(1)}px;width:${(fs * 3.8).toFixed(1)}px;height:${thick.toFixed(1)}px;margin-top:${(-thick / 2).toFixed(1)}px;transform:${rot} scaleX(0)`;
    parent.append(beam);

    const tr = (side: number, u: number, v: number) =>
      `translate(${(dx * u * side + nx * v * side).toFixed(2)}px,${(dy * u * side + ny * v * side).toFixed(2)}px)`;
    const anims = calm
      ? [
          beam.animate([{ transform: `${rot} scaleX(1)`, opacity: 0 }, { transform: `${rot} scaleX(1)`, opacity: 1, offset: 0.2 }, { transform: `${rot} scaleX(1)`, opacity: 0 }], { duration: 420, fill: 'forwards' }),
          ...[top, botA, botB].map((el) => el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }], { duration: 600, fill: 'forwards' })),
        ]
      : [
          beam.animate(
            [
              { transform: `${rot} scaleX(0)`, opacity: 1, easing: 'cubic-bezier(.15,.7,.3,1)' },
              { transform: `${rot} scaleX(1)`, opacity: 1, offset: 0.22, easing: 'ease-in' },
              { transform: `${rot} scaleX(1) scaleY(.35)`, opacity: 0 },
            ],
            { duration: 400, fill: 'forwards' }
          ),
          botA.animate(
            [
              { transform: 'none', opacity: 1 },
              { transform: tr(1, 0, 1.4), opacity: 1, offset: 0.26, easing: 'cubic-bezier(.55,0,.85,.45)' },
              { transform: tr(1, fs * 0.22, 2.2), opacity: 0.8, offset: 0.66 },
              { transform: tr(1, fs * 0.5, 3.1), opacity: 0 },
            ],
            { duration: 610, fill: 'forwards' }
          ),
          botB.animate(
            [
              { transform: 'none', opacity: 1 },
              { transform: tr(-1, 0, 1.4), opacity: 1, offset: 0.26, easing: 'cubic-bezier(.55,0,.85,.45)' },
              { transform: tr(-1, fs * 0.03, 2.0), opacity: 0.9, offset: 0.62 },
              { transform: tr(-1, fs * 0.06, 2.2), opacity: 0 },
            ],
            { duration: 610, fill: 'forwards' }
          ),
          top.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: 610, fill: 'forwards' }),
        ];

    return {
      undo: () => {
        anims.forEach((a) => a.cancel());
        clones.forEach((c) => c.remove());
        beam.remove();
        h1.style.visibility = '';
        parent.classList.remove('cut');
        if (act) act.inert = false;
      },
    };
  } catch {
    return null;
  }
}

const canvas = $<HTMLCanvasElement>('#stage');
const loadEl = $('#load');
const loadBar = $<HTMLElement>('#load b');
const loadText = $('#load p');
const titleEl = $('#title');
const hudEl = $('#hud');
const leftEl = $('#left');
const leftNum = $('#left b');
const cmNum = $('#cm b');
const roadBar = $('#road i');
const sayEl = $('#say');
const hintEl = $('#hint');
const resultEl = $('#result');
const resumeEl = $('#resume');
const bookEl = $<HTMLDialogElement>('#book');
const creditsEl = $<HTMLDialogElement>('#credits');
const qualSel = $<HTMLSelectElement>('#qual');

const sound = new SoundEngine();
const stage = new Stage(canvas, sound);

const QUAL_KEY = 'tofu-vs-chef:quality';
let initialQuality = matchMedia('(pointer: coarse)').matches ? 1 : 0;
try {
  const savedQ = localStorage.getItem(QUAL_KEY);
  if (savedQ !== null) {
    const parsed = Number(savedQ);
    if (parsed === 0 || parsed === 1 || parsed === 2) initialQuality = parsed;
  }
} catch {
  /* ignore */
}
stage.quality = initialQuality;
qualSel.value = String(initialQuality);
qualSel.onchange = () => {
  const q = Number(qualSel.value);
  try {
    localStorage.setItem(QUAL_KEY, String(q));
  } catch {
    /* ignore */
  }
  stage.setQuality(q, true);
};

let chefIdx = 0;
try {
  const saved = Number(localStorage.getItem('tofu-vs-chef:chef'));
  if (Number.isInteger(saved) && saved >= 0 && saved < 3) chefIdx = saved;
} catch {
  /* ignore */
}

let sim = new RunSim(1);
let running = false;
let paused = false;
let starting = false;
let resultShown = true;
let acc = 0;
let lastTime = 0;
let frameEma = 16.7;
let slowFrames = 0;
let sayTimer = 0;
let cutFlashTimer = 0;
let hudCache = '';
let pendingMove = 0;
let activePtr: number | null = null;
let lastPtrX = 0;
const pointers = new Map<number, number>();
const keys = { l: false, r: false, held: 0 };
let slashAnim: { undo: () => void } | null = null;
let rollRaf = 0;

function applyStrings(): void {
  document.documentElement.lang = 'en';
  document.title = S.title;
  loadText.textContent = S.prep;
  $('#go').textContent = S.start;
  $('#again').textContent = S.again;
  $('#home').textContent = S.home;
  $('#share').textContent = S.share;
  $('#open').textContent = S.records;
  $('#cm span').textContent = S.toGo;
  $('#resume').textContent = S.resume;
  $('#bookFine').textContent = S.bookFine;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  $('#hint span').textContent = fine ? S.hintKey : S.hintTouch;
  renderChefButtons();
  updateTitleText();
}

function renderChefButtons(): void {
  const box = $('#chefs');
  box.replaceChildren(
    ...S.chefs.map((c, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(i === chefIdx));
      btn.innerHTML = `<b>${c.name}</b><small>${c.level}</small>`;
      btn.onclick = () => {
        chefIdx = i;
        try {
          localStorage.setItem('tofu-vs-chef:chef', String(i));
        } catch {
          /* ignore */
        }
        sound.wake();
        sound.tap();
        stage.cast(i);
        renderChefButtons();
        updateTitleText();
      };
      return btn;
    })
  );
}

function updateTitleText(): void {
  $('#title .lead').innerHTML = S.chefs[chefIdx].lead;
  const best = getBest(chefIdx);
  const bestEl = $('#best');
  bestEl.hidden = !best;
  if (best) {
    bestEl.innerHTML = S.bestShow(`<b>${best.won ? `${fmtPct(best.left)}%` : `${Math.floor(best.cm)}cm`}</b>`);
  }
}

$('#creditsBtn').onclick = () => {
  sound.wake();
  sound.tap();
  creditsEl.showModal();
};
creditsEl.querySelector<HTMLButtonElement>('.close')!.onclick = () => creditsEl.close();

function say(text: string, ms = 0, end = false): void {
  clearTimeout(sayTimer);
  sayEl.textContent = text;
  sayEl.className = end ? 'on end' : 'on';
  if (ms > 0) {
    sayTimer = window.setTimeout(() => {
      sayEl.className = '';
      if (running && !paused && sim.zone === 0 && Math.abs(sim.goal) <= 0.25 && readRuns(chefIdx).length < 3) {
        hintEl.hidden = false;
      }
    }, ms);
  }
}

function clearSay(): void {
  clearTimeout(sayTimer);
  sayEl.className = '';
}

function updateHud(): void {
  const pct = fmtPct(sim.left);
  const cm = String(Math.ceil(((TOTAL_TICKS - sim.tick) / TOTAL_TICKS) * 300));
  const key = pct + cm;
  if (key !== hudCache) {
    hudCache = key;
    leftNum.textContent = pct;
    cmNum.textContent = cm;
  }
  roadBar.style.transform = `scaleX(${sim.tick / TOTAL_TICKS})`;
}

function clearInput(): void {
  activePtr = null;
  pointers.clear();
  keys.l = keys.r = false;
  keys.held = 0;
  pendingMove = 0;
}

function nextMoveInput(): number {
  const dir = (keys.r ? 1 : 0) - (keys.l ? 1 : 0);
  if (dir !== 0) {
    keys.held += 1 / 60;
    pendingMove += (dir * keyboardSpeed(keys.held)) / 60;
  } else {
    keys.held = 0;
  }
  const q = quantizeMove(pendingMove);
  pendingMove -= q / 2048;
  return q;
}

function showTitle(): void {
  slashAnim?.undo();
  slashAnim = null;
  starting = false;
  running = false;
  paused = false;
  resultShown = true;
  sim = new RunSim(1, 0, chefIdx);
  stage.cast(chefIdx);
  stage.reset('title');
  titleEl.hidden = false;
  resultEl.hidden = true;
  hudEl.hidden = true;
  hintEl.hidden = true;
  resumeEl.hidden = true;
  clearSay();
  updateTitleText();
  document.body.dataset.view = 'title';
}

async function startRun(fromZone = 0): Promise<void> {
  if (!stage.ready || starting || bookEl.open) return;
  sound.wake();
  sound.clear();
  starting = true;
  const fromTitle = !titleEl.hidden;
  if (fromTitle) {
    slashAnim = playTitleSlash($('h1'), stage.calm);
    sound.slice(true);
    await new Promise((r) => setTimeout(r, 640));
  } else {
    sound.tap();
  }
  slashAnim?.undo();
  slashAnim = null;
  starting = false;

  stage.cast(chefIdx);
  sim = new RunSim(1 + Math.floor(Math.random() * 999999), fromZone, chefIdx);
  acc = 0;
  lastTime = 0;
  pendingMove = 0;
  keys.held = 0;
  running = true;
  paused = false;
  resultShown = false;
  stage.reset('run');

  titleEl.hidden = true;
  resultEl.hidden = true;
  resumeEl.hidden = true;
  hudEl.hidden = false;
  hintEl.hidden = true;
  hudCache = '';
  document.body.dataset.view = 'run';
  updateHud();
  say(fromZone ? S.chefs[chefIdx].words[fromZone] : S.chefs[chefIdx].first, 2000);
  canvas.focus({ preventScroll: true });
}

function showResult(): void {
  resultShown = true;
  resultEl.hidden = false;
  document.body.dataset.view = sim.won ? 'result' : 'soup result';
  const prevBest = getBest(chefIdx);
  const isNew = saveRun(chefIdx, {
    at: Date.now(),
    from: sim.from,
    left: sim.left,
    cm: sim.cm,
    won: sim.won,
    count: sim.count,
  });

  const targetVal = sim.won ? sim.left / 100 : Math.floor(sim.cm);
  const finalStr = sim.won ? fmtPct(sim.left) : String(targetVal);
  const bigNum = $('#big b');
  $('#big span').textContent = sim.won ? '%' : 'cm';
  $('#what').innerHTML = sim.won ? (sim.left === 10000 ? S.unscathed : S.tofuLeft) : S.soupLine.replace('\n', '<br>');
  bigNum.textContent = finalStr;

  cancelAnimationFrame(rollRaf);
  if (!stage.calm) {
    const startT = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - startT) / 620);
      const cur = targetVal * (1 - (1 - p) ** 3);
      bigNum.textContent = p < 1 ? (sim.won ? cur.toFixed(1) : String(Math.floor(cur))) : finalStr;
      if (p < 1) rollRaf = requestAnimationFrame(tick);
    };
    tick(startT);
  }

  const fmtRun = (r: RunLog) => (r.won ? `${fmtPct(r.left)}%` : `${Math.floor(r.cm)}cm`);
  const rec = $('#record');
  rec.className = isNew ? 'new' : '';
  const curBest = getBest(chefIdx);
  rec.textContent = sim.from
    ? S.practiceRun
    : isNew
      ? prevBest
        ? S.bestNew(fmtRun(prevBest))
        : S.bestFirst
      : curBest
        ? S.bestShow(fmtRun(curBest))
        : '';
  if (!sim.won) rec.textContent = `${S.shortBy(Math.ceil(300 - sim.cm))}  ${rec.textContent}`;
  $('#share').textContent = S.share;
}

function stepSim(): boolean {
  const input = nextMoveInput();
  for (const e of sim.step(input)) {
    stage.onEvent(e, sim);
    if (e.type === 'zone' && e.zone > sim.from && e.zone > 0) {
      say(S.chefs[chefIdx].words[e.zone], 1900);
    } else if (e.type === 'wave' && e.wave.net && chefIdx === 0 && e.wave.at < 1624) {
      say(S.netWarn, 1500);
    } else if (e.type === 'land' && e.parts.length) {
      pendingMove = 0;
      if (navigator.vibrate && sound.on) {
        navigator.vibrate(e.drops.some((d) => d.share > 0.26) ? [30, 50, 40] : 18);
      }
      leftEl.className = 'cut';
      clearTimeout(cutFlashTimer);
      cutFlashTimer = window.setTimeout(() => {
        leftEl.className = '';
      }, 90);
    } else if (e.type === 'goal' || e.type === 'soup') {
      running = false;
      hintEl.hidden = true;
      hudEl.hidden = true;
      clearSay();
      document.body.dataset.view = sim.won ? 'goal' : 'soup';
      if (e.type === 'goal' && navigator.vibrate && sound.on) navigator.vibrate([0, 120, 70]);
      return false;
    }
  }
  return true;
}

function pauseRun(): void {
  if (!running || paused) return;
  paused = true;
  sound.rest();
  resumeEl.hidden = false;
  resumeEl.focus({ preventScroll: true });
}

function loop(now: number): void {
  requestAnimationFrame(loop);
  const dt = lastTime ? Math.max(0, (now - lastTime) / 1000) : 0;
  lastTime = now;
  const clamped = Math.min(1, dt);
  if (paused) return;

  if (running) {
    if (dt > 0 && dt < 0.25) {
      frameEma = frameEma * 0.9 + dt * 1000 * 0.1;
      if (stage.quality < 2 && frameEma > 28) {
        if (++slowFrames > 40) {
          stage.lighter();
          qualSel.value = String(stage.quality);
          slowFrames = 0;
          frameEma = 18;
        }
      } else {
        slowFrames = 0;
      }
    }
    acc += clamped;
    while (acc >= 1 / 60) {
      acc -= 1 / 60;
      if (!stepSim()) {
        acc = 0;
        break;
      }
    }
    if (running) {
      updateHud();
      sound.followRun(sim.tick / 60 + acc);
    }
  } else if (sim.over && !resultShown) {
    if (!sim.won && stage.since > 1.35 && !sayEl.className) {
      say(S.soupLine, 0, true);
    }
    const endWait = sim.won ? 3.15 : 2.5;
    if (stage.since > endWait) {
      clearSay();
      showResult();
    }
  }
  stage.frame(Math.min(0.1, clamped), sim, running ? Math.min(1, acc * 60) : 1);
}

// Pointer drag steering (touch & mouse)
canvas.addEventListener('pointerdown', (e) => {
  if (e.button > 0) return;
  sound.wake();
  canvas.focus({ preventScroll: true });
  pointers.set(e.pointerId, e.clientX);
  if (activePtr === null) {
    activePtr = e.pointerId;
    lastPtrX = e.clientX;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (activePtr === null && pointers.has(e.pointerId)) {
    activePtr = e.pointerId;
    lastPtrX = pointers.get(activePtr)!;
  }
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, e.clientX);
  if (e.pointerId === activePtr) {
    if (running && !paused) {
      pendingMove += (e.clientX - lastPtrX) * stage.perPixel;
      if (Math.abs(sim.goal) > 0.25) hintEl.hidden = true;
    }
    lastPtrX = e.clientX;
  }
});

for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  addEventListener(
    ev,
    (e) => {
      pointers.delete(e.pointerId);
      if (e.pointerId === activePtr) activePtr = null;
    },
    true
  );
}

addEventListener('keydown', (e) => {
  if (bookEl.open || creditsEl.open) return;
  if (e.key === 'ArrowLeft' && running) keys.l = true;
  else if (e.key === 'ArrowRight' && running) keys.r = true;
  else if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
    if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLSelectElement) return;
    if (!resumeEl.hidden) resumeEl.click();
    else if (!titleEl.hidden) $('#go').click();
    else if (!resultEl.hidden) $('#again').click();
    else return;
  } else return;
  e.preventDefault();
});

addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft') keys.l = false;
  if (e.key === 'ArrowRight') keys.r = false;
});

document.addEventListener('visibilitychange', () => {
  lastTime = 0;
  if (document.hidden) {
    clearInput();
    sound.rest();
    pauseRun();
  } else if (!paused) {
    sound.wake();
  }
});

let wasWide = innerWidth > innerHeight;
const handleResize = () => {
  if (innerWidth < 1 || innerHeight < 1) return;
  stage.resize(innerWidth, innerHeight);
  const nowWide = innerWidth > innerHeight;
  if (nowWide !== wasWide) {
    wasWide = nowWide;
    clearInput();
    pauseRun();
  }
};
addEventListener('resize', handleResize);

resumeEl.onclick = () => {
  sound.wake();
  clearInput();
  pendingMove = sim.x - sim.goal;
  paused = false;
  resumeEl.hidden = true;
  acc = 0;
  lastTime = 0;
  canvas.focus({ preventScroll: true });
};

$('#go').onclick = () => void startRun(0);
$('#again').onclick = () => void startRun(sim.from);
$('#home').onclick = () => {
  sound.tap();
  showTitle();
};
$('#share').onclick = async () => {
  const txt = `${S.title} (${S.chefs[chefIdx].who}): ${sim.won ? `${fmtPct(sim.left)}% left` : `${Math.floor(sim.cm)} cm`}`;
  try {
    await navigator.clipboard.writeText(txt);
    $('#share').textContent = S.copied;
    setTimeout(() => ($('#share').textContent = S.share), 2000);
  } catch {
    /* ignore */
  }
};

$('#mute').onclick = (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  const muted = btn.getAttribute('aria-pressed') !== 'true';
  btn.setAttribute('aria-pressed', String(muted));
  if (!paused) sound.wake();
  sound.mute(muted);
};

// Practice & Log dialog
function openBook(): void {
  const runs = readRuns(chefIdx);
  const c = S.chefs[chefIdx];
  $('#bookName').textContent = S.logHeader(c.name);
  $('#zones').replaceChildren(
    ...[1, 2, 3, 4, 5].map((z) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.innerHTML = `<span>${c.parts[z]}</span><small>${z * 50}–${z * 50 + 50} cm</small>`;
      btn.onclick = () => {
        bookEl.close();
        void startRun(z);
      };
      return btn;
    })
  );
  const med = (arr: number[]) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  const recent = runs.slice(-10);
  const rowsHtml = [0, 1, 2, 3, 4, 5]
    .map((z) => {
      const zs = recent.map((r) => r.count[z]).filter(Boolean);
      const name = z === 0 ? 'Start' : c.parts[z];
      return `<tr><td>${name}</td><td>${med(zs.map((x) => x.hits))}</td><td>${med(zs.map((x) => x.hurt))} / ${med(zs.map((x) => x.waves))}</td></tr>`;
    })
    .join('');
  $('#sums').innerHTML = `<tr><th>${S.colZone}</th><th>${S.colLines}</th><th>${S.colHurt}</th></tr>${rowsHtml}`;
  $('#runs').innerHTML =
    runs
      .slice(-12)
      .reverse()
      .map((r) => `<li>${new Date(r.at).toLocaleDateString()} — ${r.won ? `${fmtPct(r.left)}%` : `${Math.floor(r.cm)} cm`}</li>`)
      .join('') || `<li>${S.noRuns}</li>`;
  $('#copy').textContent = S.copyText;
  $('#wipe').textContent = S.clearLog;
  bookEl.showModal();
}

$('#open').onclick = () => {
  sound.wake();
  openBook();
};
bookEl.querySelector<HTMLButtonElement>('.close')!.onclick = () => bookEl.close();
$('#copy').onclick = async () => {
  const runs = readRuns(chefIdx);
  const txt = runs.map((r) => `${new Date(r.at).toISOString()} ${r.won ? `${fmtPct(r.left)}%` : `${Math.floor(r.cm)}cm`}`).join('\n');
  try {
    await navigator.clipboard.writeText(txt || S.noRuns);
    $('#copy').textContent = S.copiedShort;
  } catch {
    /* ignore */
  }
};
$('#wipe').onclick = () => {
  const btn = $('#wipe');
  if (btn.textContent === S.confirmClear) {
    try {
      localStorage.removeItem(LOG_KEY(chefIdx));
    } catch {
      /* ignore */
    }
    bookEl.close();
    updateTitleText();
  } else {
    btn.textContent = S.confirmClear;
  }
};

// Boot
applyStrings();
handleResize();
stage
  .init((p) => {
    loadBar.style.transform = `scaleX(${p})`;
  })
  .then(() => {
    showTitle();
    loadEl.className = 'off';
    setTimeout(() => loadEl.remove(), 900);
    lastTime = 0;
    requestAnimationFrame(loop);
  })
  .catch((err) => {
    console.error(err);
    loadText.textContent = 'WebGL failed to initialize.';
  });

