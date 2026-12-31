// Final Cast v0.2.7 — idle fishing with hand-fought big bites.
// Vanilla JS, no dependencies. Tuning lives in src/tuning.json; hookset
// logging lives in src/playtest.js.
//
// New in 0.2.5 (VEX 5.0 review): a forgiving first-quest bite/hookset
// window (quests 1–2), a two-tone audio bite cue alongside the visual
// BITE! banner and haptic buzz, per-water pond visuals with a swimming
// fish on the canvas, legend-fight difficulty per water from tuning,
// bite hit/miss logging, quest idle-vs-active timing, and a Settings
// field for the test phone's model / Android version (multi-phone
// playtest, see docs/playtest-protocol.md).
//
// New in 0.2.6 (VEX 5.0 follow-up, suggestion 497): pacing, economy and
// difficulty tuning for the 12-quest arc, written down in src/tuning.json
// and wired in here — the idle gap comes from tuning.pacing.idleGapMs,
// bite/hookset windows tighten by quest band (tuning.pacing.difficultyRamp),
// and coin rewards come from tuning.economy. Quest-completion bonuses stay
// design targets until in-game quest tracking ships (see tuning.json).
//
// Saves live in localStorage and are written automatically — on every
// catch, every settings change, and whenever the page is hidden or
// unloaded (Lab fix #2, the save trap: no button to remember, and the HUD
// shows "Saved ✓ time" after every save so autosave is visible).
// There is still no cloud save: the first-launch tutorial warns that
// deleting the app deletes progress, and Settings offers "Back up save",
// which downloads the save as a JSON file (VEX fix #3).

import { logHooksetAttempt, logBite, logPacingEvent, logQuestComplete, logCrash, recordDevice, recordPlayDay, recordLoadTime, startFrameMonitor, sampleMemory, successRateBySize, exportSession, newSession, setPhoneDetails, noteQuestClock } from './playtest.js';

const $ = (id) => document.getElementById(id);
const SAVE_KEY = 'finalcast.save.v0_2';
const SAVE_SCHEMA = 2; // bump when save shape changes; migrateSave upgrades old saves
const TELEMETRY_OFF =
  location.hostname === 'localhost' ||
  location.hostname === '127.0.0.1' ||
  navigator.doNotTrack === '1';

const WATERS = {
  Millpond: { legend: 'Old Mossback', spot: 'Sunken Log', spots: ['Sunken Log', 'Lily Pad Cove', 'Old Dock'], timeOfDay: 'dawn', fish: ['Bluegill', 'Perch', 'Bass'], pond: ['#7fb069', '#2f7fb8'], fishColor: '#eaf6ff' },
  'Cedar Creek': { legend: 'Silver King', spot: 'Boulder Run', spots: ['Boulder Run', 'Pine Bend', 'Gravel Bar'], timeOfDay: 'dusk', fish: ['Trout', 'Chub', 'Salmon'], pond: ['#5b5f97', '#1d3557'], fishColor: '#ffb703' },
  'Ember Lake': { legend: 'Emberfin', spot: 'Hot Spring Inlet', spots: ['Hot Spring Inlet', 'Ash Point', 'Obsidian Shelf'], timeOfDay: 'night', fish: ['Ember Trout', 'Lava Carp', 'Cinder Catfish'], pond: ['#bc4b1a', '#1a0e0e'], fishColor: '#ff9e00' },
};

const TIMES_OF_DAY = ['dawn', 'dusk', 'night'];
const RETRIEVE_SPEEDS = ['slow', 'medium', 'fast'];
const WORM_DEPTHS = ['shallow', 'mid', 'deep'];
const LURES = [
  { id: 'spinner', name: 'Brass Spinner', cost: 40, desc: 'First lure (+5% big-bite chance)' },
  { id: 'minnow', name: 'Silver Minnow', cost: 120, desc: '+2 reel gain per tap' },
  { id: 'ember_jig', name: 'Ember Jig', cost: 250, desc: '+100 ms legend hookset window' },
];
const MAX_ROD_LEVEL = 5;
function rodUpgradeCost(level) { return level * 60; }

const QUESTS = [
  { title: 'First cast', objective: 'Catch your first fish (idle line does the work).', done: () => save.fishCaught >= 1, progress: () => `${Math.min(save.fishCaught, 1)}/1 fish` },
  { title: 'First big bite', objective: 'Land your first hand-fought fish inside the bite window.', done: () => save.handCaught >= 1, progress: () => `${Math.min(save.handCaught, 1)}/1 hand-caught` },
  { title: 'Retrieve speeds', objective: 'Try all three retrieve speeds in Tackle (slow / medium / fast).', done: () => save.retrieveSpeedsTried.length >= 3, progress: () => `${save.retrieveSpeedsTried.length}/3 speeds` },
  { title: 'Worm depths', objective: 'Try all three depths in Tackle and catch 1 fish from deep.', done: () => save.depthsTried.length >= 3 && save.deepFishCaught >= 1, progress: () => `${save.depthsTried.length}/3 depths, ${Math.min(save.deepFishCaught, 1)}/1 deep fish` },
  { title: 'Three Millpond spots', objective: 'Catch a fish from each of the three Millpond spots.', done: () => save.millpondSpotsCaught.length >= 3, progress: () => `${save.millpondSpotsCaught.length}/3 spots` },
  { title: 'First lure', objective: 'Unlock and equip a lure in Tackle.', done: () => Boolean(save.equippedLure), progress: () => (save.equippedLure ? 'Equipped' : 'None equipped') },
  { title: 'Upgrade & land a big one', objective: 'Upgrade your rod to Lv.2+ and land a large fish.', done: () => save.rodLevel >= 2 && save.largeCaught >= 1, progress: () => `Rod Lv.${save.rodLevel}/2, ${Math.min(save.largeCaught, 1)}/1 large` },
  { title: 'Meet the Silver King', objective: 'Fish Cedar Creek at Boulder Run at dusk and encounter Silver King.', done: () => save.metSilverKing || save.legends.includes('Silver King'), progress: () => (save.legends.includes('Silver King') ? 'Caught' : save.metSilverKing ? 'Met' : 'Not yet') },
  { title: 'Cedar Creek set', objective: 'Catch all three Cedar Creek fish to unlock Ember Lake.', done: () => WATERS['Cedar Creek'].fish.every((f) => save.collection.includes(f)), progress: () => `${WATERS['Cedar Creek'].fish.filter((f) => save.collection.includes(f)).length}/3 species` },
  { title: 'Catch the Emberfin', objective: 'Land Emberfin at Hot Spring Inlet in Ember Lake at night.', done: () => save.legends.includes('Emberfin'), progress: () => (save.legends.includes('Emberfin') ? 'Caught' : 'Not yet') },
  { title: 'Full collection', objective: 'Catch one of every common fish across all three waters.', done: () => Object.values(WATERS).every((w) => w.fish.every((f) => save.collection.includes(f))), progress: () => { const all = Object.values(WATERS).flatMap((w) => w.fish); return `${all.filter((f) => save.collection.includes(f)).length}/${all.length} species`; } },
  { title: 'Old Mossback', objective: 'Land Old Mossback at Sunken Log in Millpond at dawn.', done: () => save.legends.includes('Old Mossback'), progress: () => (save.legends.includes('Old Mossback') ? 'Caught' : 'Not yet') },
];

const DEFAULT_TUNING = {
  biteWindowMsBySize: { small: 1400, medium: 1000, large: 750, legend: 600 },
  hooksetWindowMsBySize: { small: 900, medium: 700, large: 550, legend: 450 },
  firstAttemptGraceMs: 250,
  firstQuestWindowMs: { biteMs: 1800, hooksetMs: 1200, quests: [1, 2] },
  legendFight: {
    Millpond: { difficulty: 3, fightDrift: 10, reelGain: 16, tickMs: 120 },
    'Cedar Creek': { difficulty: 4, fightDrift: 12, reelGain: 14, tickMs: 120 },
    'Ember Lake': { difficulty: 5, fightDrift: 14, reelGain: 14, tickMs: 110 },
  },
  missPenalty: { type: 'lineSlack', slackSeconds: 8, spotCooldownSeconds: 30 },
  pacing: {
    idleGapMs: { min: 4000, max: 9000 },
    difficultyRamp: { quests3to5: 1, quests6to8: 0.95, quests9to12: 0.9 },
  },
  economy: { idleCatchCoins: 5, handCatchCoins: 25, legendCatchCoins: 100 },
  performance: { lowMemoryGB: 2, lowMemoryBuzzMs: 30, lowMemoryIdleDelayMs: 9000, lowMemoryFightTickMs: 200 },
};

const save = loadSave();
let tuning = DEFAULT_TUNING;
let lowMemory = false;
let biteTimer = null;
let biteStartedAt = 0;
let currentBite = null; // { size, fish, firstAttempt }
let idleTimer = null;
let missPenaltyTimer = null;
let messageTimer = null;
let fightValue = 50;
// Quest clock (VEX 5.0 item 4): idle ms accrue while the line fishes on
// its own; active ms accrue inside a bite or a fight. Flushed to the
// playtest session as the game runs (noteQuestClock).
let activeStartedAt = 0;

// Save migration (VEX 5.6 item 1): every save carries schemaVersion.
// migrateSave() upgrades any older/partial save field-by-field and
// validates types, so a save from an older build (or a hand-edited
// backup) can never crash the game or inflate progress. Before a
// migration overwrites anything, the pre-migration save is kept under
// SAVE_KEY + '.pre-migration'; a corrupt (unparseable) save is kept
// under SAVE_KEY + '.corrupt' instead of being silently thrown away.
function migrateSave(raw) {
  const s = raw && typeof raw === 'object' ? { ...raw } : {};
  const num = (v, d, max) => (Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : d);
  s.coins = num(s.coins, 0, 1e9);
  s.fishCaught = num(s.fishCaught, 0, 1e9);
  s.handCaught = num(s.handCaught, 0, 1e9);
  s.questIndex = num(s.questIndex, 0, 11);
  s.questsCompleted = s.questsCompleted === true;
  if (!WATERS[s.water]) s.water = 'Millpond';
  const w = WATERS[s.water];
  s.spot = w.spots.includes(s.spot) ? s.spot : w.spot;
  s.timeOfDay = TIMES_OF_DAY.includes(s.timeOfDay) ? s.timeOfDay : w.timeOfDay;
  s.retrieveSpeed = RETRIEVE_SPEEDS.includes(s.retrieveSpeed) ? s.retrieveSpeed : 'medium';
  s.wormDepth = WORM_DEPTHS.includes(s.wormDepth) ? s.wormDepth : 'shallow';
  s.rodLevel = Math.max(1, num(s.rodLevel, 1, MAX_ROD_LEVEL));
  const validLureIds = LURES.map((l) => l.id);
  s.lures = Array.isArray(s.lures) ? s.lures.filter((x) => typeof x === 'string' && validLureIds.includes(x)) : [];
  s.equippedLure = typeof s.equippedLure === 'string' && s.lures.includes(s.equippedLure) ? s.equippedLure : null;
  s.retrieveSpeedsTried = Array.isArray(s.retrieveSpeedsTried) ? s.retrieveSpeedsTried.filter((x) => RETRIEVE_SPEEDS.includes(x)) : [s.retrieveSpeed];
  if (!s.retrieveSpeedsTried.includes(s.retrieveSpeed)) s.retrieveSpeedsTried.push(s.retrieveSpeed);
  s.depthsTried = Array.isArray(s.depthsTried) ? s.depthsTried.filter((x) => WORM_DEPTHS.includes(x)) : [s.wormDepth];
  if (!s.depthsTried.includes(s.wormDepth)) s.depthsTried.push(s.wormDepth);
  s.deepFishCaught = num(s.deepFishCaught, 0, 1e9);
  s.millpondSpotsCaught = Array.isArray(s.millpondSpotsCaught) ? s.millpondSpotsCaught.filter((x) => WATERS.Millpond.spots.includes(x)) : [];
  s.largeCaught = num(s.largeCaught, 0, 1e9);
  s.metSilverKing = s.metSilverKing === true;
  s.collection = Array.isArray(s.collection) ? s.collection.filter((x) => typeof x === 'string') : [];
  s.legends = Array.isArray(s.legends) ? s.legends.filter((x) => typeof x === 'string') : [];
  s.haptics = s.haptics !== false;
  s.sound = s.sound !== false; // audio on by default; Settings toggle (0.2.7)
  s.createdAt = Number.isFinite(s.createdAt) ? s.createdAt : Date.now();
  s.lastSavedAt = Number.isFinite(s.lastSavedAt) ? s.lastSavedAt : null;
  s.sawTutorial = s.sawTutorial === true;
  s.schemaVersion = SAVE_SCHEMA;
  return s;
}

function loadSave() {
  const rawText = localStorage.getItem(SAVE_KEY);
  if (!rawText) return freshSave();
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    try { localStorage.setItem(SAVE_KEY + '.corrupt', rawText); } catch { /* keep playing */ }
    return freshSave();
  }
  if (parsed && parsed.schemaVersion !== SAVE_SCHEMA) {
    try { localStorage.setItem(SAVE_KEY + '.pre-migration', rawText); } catch { /* keep playing */ }
  }
  return migrateSave(parsed);
}

function freshSave() {
  return migrateSave({ createdAt: Date.now() });
}

// Offline progress (VEX 5.6 item 2), integrity-first: the idle line
// earns at a deliberately slow, capped rate while away (1 fish per
// 10 minutes, max 8 hours = 48 fish), only after 30+ minutes away,
// computed from lastSavedAt. A clock set backwards earns nothing.
// persist() runs immediately after, so the same absence can never be
// paid twice. Hand-fought fish, legends and quests never progress
// offline — those stay things the player does.
function applyOfflineProgress() {
  if (!save.lastSavedAt) return;
  const awayMs = Date.now() - save.lastSavedAt;
  const MIN_AWAY = 30 * 60 * 1000, CAP = 8 * 60 * 60 * 1000, PER_FISH = 10 * 60 * 1000;
  if (awayMs < MIN_AWAY) return;
  const fish = Math.floor(Math.min(awayMs, CAP) / PER_FISH);
  if (fish <= 0) return;
  const coins = fish * (tuning.economy?.idleCatchCoins ?? 5);
  save.fishCaught += fish;
  save.coins += coins;
  persist();
  const el = $('offline-notice');
  if (el) {
    el.textContent = `While you were away your idle line caught ${fish} fish (+${coins} coins, capped at 8 hours). Big bites still need you.`;
    el.classList.remove('hidden');
  }
}

function persist() {
  save.lastSavedAt = Date.now();
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // Storage full / unavailable: say so instead of silently losing progress.
    const el = $('save-status');
    if (el) el.textContent = 'Save failed — storage unavailable';
    return;
  }
  const el = $('save-status');
  if (el) el.textContent = 'Saved ✓ ' + new Date(save.lastSavedAt).toLocaleTimeString();
}

// Back up the save (VEX fix #3): there is no cloud save yet, so the player
// can download their save as a file and keep it themselves. Deleting the
// app without a backup still loses progress — the tutorial says so.
function backupSave() {
  persist();
  const blob = new Blob([JSON.stringify(save, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'final-cast-save.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function loadTuning() {
  try {
    const res = await fetch('src/tuning.json');
    if (res.ok) tuning = { ...DEFAULT_TUNING, ...(await res.json()) };
  } catch {
    tuning = DEFAULT_TUNING; // offline / file:// preview keeps defaults
  }
}

function buzz(pattern = 40) {
  if (!save.haptics || !navigator.vibrate) return;
  // Low-memory mode: one short pulse instead of a vibration pattern.
  navigator.vibrate(lowMemory ? (tuning.performance?.lowMemoryBuzzMs ?? 30) : pattern);
}

// Audio bite cue (VEX 5.0 item 2): a two-tone beep (880 Hz then 1320 Hz)
// through WebAudio — no audio asset to download, and it plays alongside
// the visual BITE! banner and the haptic buzz so a miss feels fair, not
// random. Any failure (no AudioContext, sound blocked before a gesture)
// is silent: the visual cue and haptics still fire.
let audioCtx = null;
function beep() {
  if (!save.sound) return; // Settings sound toggle (0.2.7)
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx ??= new Ctx();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    [880, 1320].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.frequency.value = freq;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      const t = audioCtx.currentTime + i * 0.11;
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      osc.start(t);
      osc.stop(t + 0.1);
    });
  } catch { /* audio cue is best-effort — visual + haptic still fire */ }
}

// Forgiving first-quest window (VEX 5.0 item 2): quests 1–2 use the wide
// firstQuestWindowMs from tuning so a first-time player succeeds most big
// bites; from quest 3 the per-size windows apply. The first-attempt grace
// period still adds on top for the hookset.
// Difficulty ramp (VEX 5.0 follow-up, suggestion 497): bite/hookset
// windows tighten by quest band — quests 3–5 at baseline, 6–8 at x0.95,
// 9–12 at x0.90 — so the arc gets harder only after the player has
// learned it. Quests 1–2 keep the forgiving first-quest window above.
// questIndex is 0-based: quest 6 is index 5, quest 9 is index 8.
function showMessage(text, durationMs = 5000) {
  const el = $('game-message');
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => { el.classList.add('hidden'); }, durationMs);
}

function checkQuestProgress() {
  let advanced = false;
  while (!save.questsCompleted && QUESTS[save.questIndex]?.done()) {
    const qNum = save.questIndex + 1;
    const bonus = tuning.economy?.questCompletionBonusCoins?.[qNum] ?? qNum * 25;
    save.coins += bonus;
    try { logQuestComplete({ quest: qNum }); } catch { /* logging must never break the game */ }
    advanced = true;
    if (save.questIndex < QUESTS.length - 1) {
      save.questIndex += 1;
      showMessage(`Quest ${qNum} complete! +${bonus} coins. Next: Quest ${save.questIndex + 1}.`, 6000);
    } else {
      save.questsCompleted = true;
      showMessage(`Quest ${qNum} complete! +${bonus} coins. All 12 quests finished!`, 8000);
      break;
    }
  }
  return advanced;
}

function questWindowMultiplier() {
  const band = tuning.pacing?.difficultyRamp;
  if (!band) return 1;
  if (save.questIndex < 5) return band.quests3to5 ?? 1;
  if (save.questIndex < 8) return band.quests6to8 ?? 0.95;
  return band.quests9to12 ?? 0.9;
}
function retrieveMultiplier() {
  if (save.retrieveSpeed === 'slow') return 1.25;
  if (save.retrieveSpeed === 'fast') return 0.8;
  return 1;
}
function biteWindowFor(size) {
  if (save.questIndex < 2) return tuning.firstQuestWindowMs?.biteMs ?? tuning.biteWindowMsBySize[size] ?? 1000;
  const lureBonus = size === 'legend' && save.equippedLure === 'ember_jig' ? 100 : 0;
  return Math.round((tuning.biteWindowMsBySize[size] ?? 1000) * questWindowMultiplier() * retrieveMultiplier()) + lureBonus;
}
function hooksetWindowFor(size) {
  if (save.questIndex < 2) return tuning.firstQuestWindowMs?.hooksetMs ?? tuning.hooksetWindowMsBySize[size] ?? 700;
  const lureBonus = size === 'legend' && save.equippedLure === 'ember_jig' ? 100 : 0;
  return Math.round((tuning.hooksetWindowMsBySize[size] ?? 700) * questWindowMultiplier() * retrieveMultiplier()) + lureBonus;
}

function sizeOf(fish) {
  if (Object.values(WATERS).some((w) => w.legend === fish)) return 'legend';
  return Math.random() < 0.25 ? 'large' : Math.random() < 0.5 ? 'medium' : 'small';
}

// Pond canvas (VEX 5.0 item 10): each water has its own dawn/dusk/night
// palette, and one pixel fish swims across the pond so the water is alive
// instead of a static gradient. In low-memory mode the fish is drawn once
// and does not animate.
let pondX = 0;
function drawPond() {
  const canvas = $('game');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const water = WATERS[save.water];
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, water.pond[0]);
  grad.addColorStop(1, water.pond[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Pixel fish: a body, a tail triangle and an eye, in the water's accent.
  const x = pondX % (canvas.width + 60);
  const y = canvas.height * 0.55 + Math.sin(pondX / 40) * 12;
  ctx.fillStyle = water.fishColor;
  ctx.fillRect(x, y, 34, 12);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - 12, y + 6);
  ctx.lineTo(x, y + 12);
  ctx.fill();
  ctx.fillStyle = '#111';
  ctx.fillRect(x + 24, y + 3, 3, 3);
}
function tickPond() {
  if (lowMemory) { drawPond(); return; } // static pond on small-RAM devices
  pondX += 2;
  drawPond();
  requestAnimationFrame(tickPond);
}

function render() {
  const water = WATERS[save.water];
  const currentQuest = QUESTS[save.questIndex];
  $('coins').textContent = save.coins;
  $('fish-count').textContent = save.fishCaught;
  $('water-label').textContent = `${save.water} — ${save.timeOfDay}`;
  $('quest-name').textContent = save.questsCompleted ? 'All 12 done!' : `Quest ${save.questIndex + 1} of 12`;
  const bonus = tuning.economy?.questCompletionBonusCoins?.[save.questIndex + 1] ?? (save.questIndex + 1) * 25;
  $('panel-quests').innerHTML =
    (save.questsCompleted
      ? '<p><strong>All 12 quests complete!</strong> Free-play mode active.</p>'
      : `<p><strong>Quest ${save.questIndex + 1} of 12: ${currentQuest.title}</strong></p>` +
        `<p>${currentQuest.objective}</p>` +
        `<p>Progress: ${currentQuest.progress()} | Reward: +${bonus} coins</p>`) +
    `<p>Hookset success by size: ${JSON.stringify(successRateBySize())}</p>`;

  const rodCost = rodUpgradeCost(save.rodLevel);
  $('panel-tackle').innerHTML =
    `<p><strong>Rod Lv.${save.rodLevel}</strong>` +
    (save.rodLevel < MAX_ROD_LEVEL
      ? ` <button data-upgrade-rod="1"${save.coins < rodCost ? ' disabled' : ''}>Upgrade (${rodCost} coins)</button>`
      : ' (Max)') +
    '</p>' +
    '<p>Retrieve: ' + RETRIEVE_SPEEDS.map((s) => `<button data-speed="${s}" class="${save.retrieveSpeed === s ? 'active' : ''}">${s}</button>`).join('') + '</p>' +
    '<p>Depth: ' + WORM_DEPTHS.map((d) => `<button data-depth="${d}" class="${save.wormDepth === d ? 'active' : ''}">${d}</button>`).join('') + '</p>' +
    '<p><strong>Lures:</strong></p>' +
    LURES.map((l) => {
      const owned = save.lures.includes(l.id);
      const equipped = save.equippedLure === l.id;
      const btn = owned
        ? `<button data-equip-lure="${l.id}" class="${equipped ? 'active' : ''}">${equipped ? 'Equipped' : 'Equip'}</button>`
        : `<button data-buy-lure="${l.id}"${save.coins < l.cost ? ' disabled' : ''}>Buy (${l.cost}c)</button>`;
      return `<p>${l.name} — ${l.desc} ${btn}</p>`;
    }).join('');

  $('panel-tackle').querySelectorAll('[data-upgrade-rod]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cost = rodUpgradeCost(save.rodLevel);
      if (save.rodLevel >= MAX_ROD_LEVEL || save.coins < cost) return;
      save.coins -= cost;
      save.rodLevel += 1;
      showMessage(`Rod upgraded to Lv.${save.rodLevel}!`);
      checkQuestProgress();
      persist();
      render();
    });
  });
  $('panel-tackle').querySelectorAll('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      save.retrieveSpeed = btn.dataset.speed;
      if (!save.retrieveSpeedsTried.includes(save.retrieveSpeed)) save.retrieveSpeedsTried.push(save.retrieveSpeed);
      showMessage(`Retrieve speed set to ${save.retrieveSpeed}.`);
      checkQuestProgress();
      persist();
      render();
    });
  });
  $('panel-tackle').querySelectorAll('[data-depth]').forEach((btn) => {
    btn.addEventListener('click', () => {
      save.wormDepth = btn.dataset.depth;
      if (!save.depthsTried.includes(save.wormDepth)) save.depthsTried.push(save.wormDepth);
      showMessage(`Worm depth set to ${save.wormDepth}.`);
      checkQuestProgress();
      persist();
      render();
    });
  });
  $('panel-tackle').querySelectorAll('[data-buy-lure]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lure = LURES.find((l) => l.id === btn.dataset.buyLure);
      if (!lure || save.lures.includes(lure.id) || save.coins < lure.cost) return;
      save.coins -= lure.cost;
      save.lures.push(lure.id);
      save.equippedLure = lure.id;
      showMessage(`Bought and equipped ${lure.name}!`);
      checkQuestProgress();
      persist();
      render();
    });
  });
  $('panel-tackle').querySelectorAll('[data-equip-lure]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.equipLure;
      if (!save.lures.includes(id)) return;
      save.equippedLure = id;
      const lure = LURES.find((l) => l.id === id);
      showMessage(`Equipped ${lure ? lure.name : id}.`);
      checkQuestProgress();
      persist();
      render();
    });
  });

  $('panel-waters').innerHTML =
    Object.entries(WATERS)
      .map(([name, w]) => {
        const active = save.water === name;
        return `<p><button data-water="${name}" class="${active ? 'active' : ''}">${active ? 'Active: ' : 'Go to '}${name}</button> legend: ${w.legend} at ${w.spot} (${w.timeOfDay})</p>`;
      })
      .join('') +
    '<p>Spot: ' + water.spots.map((sp) => `<button data-spot="${sp}" class="${save.spot === sp ? 'active' : ''}">${sp}</button>`).join('') + '</p>' +
    '<p>Time: ' + TIMES_OF_DAY.map((t) => `<button data-time="${t}" class="${save.timeOfDay === t ? 'active' : ''}">${t}</button>`).join('') + '</p>';

  $('panel-waters').querySelectorAll('[data-water]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.water;
      if (!WATERS[next] || save.water === next) return;
      save.water = next;
      save.spot = WATERS[next].spot;
      save.timeOfDay = WATERS[next].timeOfDay;
      showMessage(`Moved to ${next} (${save.spot}, ${save.timeOfDay}).`);
      persist();
      render();
      if (!currentBite && !missPenaltyTimer) scheduleIdleBite();
    });
  });
  $('panel-waters').querySelectorAll('[data-spot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      save.spot = btn.dataset.spot;
      showMessage(`Spot set to ${save.spot}.`);
      persist();
      render();
    });
  });
  $('panel-waters').querySelectorAll('[data-time]').forEach((btn) => {
    btn.addEventListener('click', () => {
      save.timeOfDay = btn.dataset.time;
      showMessage(`Time set to ${save.timeOfDay}.`);
      persist();
      render();
    });
  });

  $('panel-collection').innerHTML =
    `<p>Caught: ${save.collection.length} species. Legends: ${save.legends.join(', ') || 'none yet'}.</p>`;
  drawPond();
}

function recordCatchProgress(fish, size) {
  if (save.wormDepth === 'deep') save.deepFishCaught += 1;
  if (save.water === 'Millpond' && !save.millpondSpotsCaught.includes(save.spot)) {
    save.millpondSpotsCaught.push(save.spot);
  }
  if (size === 'large') save.largeCaught += 1;
  checkQuestProgress();
}

function scheduleIdleBite() {
  clearTimeout(idleTimer);
  idleTimer = null;
  clearTimeout(missPenaltyTimer);
  missPenaltyTimer = null;
  // Low-memory mode (VEX fix #2): on small-RAM devices the idle line waits
  // a fixed, longer gap between bites, so the busiest moments do less
  // work per second on a low-end Android 6.0–8 phone.
  // Idle gap from tuning (0.2.6): pacing.idleGapMs, 4–9 s as shipped.
  const gap = tuning.pacing?.idleGapMs;
  const delay = lowMemory
    ? (tuning.performance?.lowMemoryIdleDelayMs ?? 9000)
    : gap ? gap.min + Math.random() * (gap.max - gap.min)
    : 4000 + Math.random() * 5000;
  try { noteQuestClock({ quest: save.questIndex + 1, idleMs: delay }); } catch { /* logging must never break the game */ }
  idleTimer = setTimeout(() => {
    idleTimer = null;
    const water = WATERS[save.water];
    const legendWin = tuning.legendWindows?.[save.water] ?? water;
    const legendReady = save.spot === legendWin.spot && save.timeOfDay === legendWin.timeOfDay;
    const legendChance = save.legends.includes(water.legend) ? 0.05 : 0.2;
    if (legendReady && Math.random() < legendChance) {
      startBite(water.legend);
      return;
    }
    const fish = water.fish[Math.floor(Math.random() * water.fish.length)];
    const autoCatchRate = save.equippedLure === 'spinner' ? 0.55 : 0.6;
    // Small fish are caught by the idle line automatically.
    if (Math.random() < autoCatchRate) {
      save.fishCaught += 1;
      save.coins += tuning.economy?.idleCatchCoins ?? 5;
      save.collection.includes(fish) || save.collection.push(fish);
      recordCatchProgress(fish, 'small');
      persist();
      render();
      scheduleIdleBite();
      return;
    }
    startBite(fish);
  }, delay);
}

function startBite(fish) {
  const size = sizeOf(fish);
  if (fish === 'Silver King') save.metSilverKing = true;
  currentBite = { size, fish, firstAttempt: true };
  biteStartedAt = performance.now();
  activeStartedAt = biteStartedAt;
  const grace = currentBite.firstAttempt ? (tuning.firstAttemptGraceMs ?? 0) : 0;
  const windowMs = hooksetWindowFor(size) + grace;
  $('bite-cue').classList.remove('hidden');
  $('hook-btn').disabled = false;
  buzz([60, 40, 60]);
  beep();
  try { logBite({ size, outcome: 'shown', windowMs }); } catch { /* logging must never break the game */ }
  clearTimeout(biteTimer);
  biteTimer = setTimeout(() => missBite('The fish got away — bite window closed.'), windowMs);
}

function missBite(message) {
  if (!currentBite) return;
  const { size } = currentBite;
  const reactionMs = performance.now() - biteStartedAt;
  logHooksetAttempt({
    size,
    success: false,
    reactionMs,
    windowMs: hooksetWindowFor(size),
    firstAttempt: currentBite.firstAttempt,
    graceApplied: false,
  });
  try { logBite({ size, outcome: 'missed', reactionMs, windowMs: hooksetWindowFor(size) }); } catch { /* logging must never break the game */ }
  try { noteQuestClock({ quest: save.questIndex + 1, activeMs: reactionMs }); } catch { /* ignore */ }
  activeStartedAt = 0;
  endBite();
  // Stated miss penalty (src/tuning.json): line goes slack, spot rests.
  const penalty = tuning.missPenalty;
  showMessage(`${message} Line slack for ${penalty.slackSeconds}s (spot rests ${penalty.spotCooldownSeconds}s). No coins or tackle lost.`, penalty.slackSeconds * 1000);
  missPenaltyTimer = setTimeout(() => {
    missPenaltyTimer = null;
    scheduleIdleBite();
  }, penalty.slackSeconds * 1000);
}

function endBite() {
  clearTimeout(biteTimer);
  biteTimer = null;
  clearTimeout(missPenaltyTimer);
  missPenaltyTimer = null;
  currentBite = null;
  $('bite-cue').classList.add('hidden');
  $('fight-bar').classList.add('hidden');
  $('hook-btn').disabled = true;
}

function hookset() {
  if (!currentBite) return;
  const reactionMs = performance.now() - biteStartedAt;
  const { size, fish, firstAttempt } = currentBite;
  const windowMs = hooksetWindowFor(size);
  const grace = firstAttempt ? tuning.firstAttemptGraceMs : 0;
  const success = reactionMs <= windowMs + grace;
  logHooksetAttempt({ size, success, reactionMs, windowMs, firstAttempt, graceApplied: success && reactionMs > windowMs });
  if (!success) {
    missBite('Too slow — the hookset missed.');
    return;
  }
  try { logBite({ size, outcome: 'hooked', reactionMs, windowMs }); } catch { /* logging must never break the game */ }
  endBite();
  // Fight: keep the bar in the green by tapping; difficulty comes from
  // the legend-fight table in tuning (VEX 5.0 item 2) — harder legends
  // drift faster and give less per reel tap. Non-legend fish fight at
  // the Millpond baseline.
  fightValue = 50;
  $('fight-bar').classList.remove('hidden');
  $('fight-text').textContent = `Fighting ${fish}! Tap the bar to reel.`;
  const legendFight = tuning.legendFight?.[save.water] ?? { fightDrift: 10, reelGain: 16, tickMs: 120 };
  const rodBonus = (save.rodLevel - 1) * 2;
  const lureGainBonus = save.equippedLure === 'minnow' ? 2 : 0;
  // Low-memory mode (VEX fix #2): tick the fight bar slower on small-RAM devices.
  const tickMs = lowMemory ? (tuning.performance?.lowMemoryFightTickMs ?? 200) : legendFight.tickMs ?? 120;
  const fight = setInterval(() => {
    fightValue += (Math.random() - 0.45) * legendFight.fightDrift;
    fightValue = Math.max(0, Math.min(100, fightValue));
    $('fight-fill').style.width = `${fightValue}%`;
    if (fightValue <= 0 || fightValue >= 100) {
      clearInterval(fight);
      $('fight-bar').classList.add('hidden');
      if (activeStartedAt) {
        try { noteQuestClock({ quest: save.questIndex + 1, activeMs: performance.now() - activeStartedAt }); } catch { /* ignore */ }
        activeStartedAt = 0;
      }
      if (fightValue >= 100) {
        const firstHandCatch = save.handCaught === 0;
        const reward = size === 'legend'
          ? (tuning.economy?.legendCatchCoins ?? 100)
          : (tuning.economy?.handCatchCoins ?? 25);
        save.handCaught += 1;
        save.fishCaught += 1;
        save.coins += reward;
        save.collection.includes(fish) || save.collection.push(fish);
        if (size === 'legend') {
          if (!save.legends.includes(fish)) save.legends.push(fish);
          if (save.legends.length === 1) logPacingEvent('first_legend');
        }
        if (firstHandCatch) logPacingEvent('first_hand_catch');
        showMessage(`Caught ${fish}! (+${reward} coins)`);
        recordCatchProgress(fish, size);
      } else {
        showMessage(`${fish} broke the line.`);
      }
      persist();
      render();
      scheduleIdleBite();
    }
  }, tickMs);
  $('fight-bar').onclick = () => { fightValue += (legendFight.reelGain ?? 14) + rodBonus + lureGainBonus; };
}

function initTabs() {
  document.querySelectorAll('#tabs button').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
      $(`panel-${btn.dataset.tab}`).classList.remove('hidden');
    });
  });
}

async function init() {
  await loadTuning();
  // Low-memory mode (Lab fix #3): on small-RAM devices, cap effects —
  // one short haptic pulse, no pulsing bite-cue animation (see CSS
  // .low-memory). The RAM bucket is recorded in the playtest session.
  const ramGB = typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : null;
  const lowGB = tuning.performance?.lowMemoryGB ?? 2;
  lowMemory = ramGB !== null && ramGB <= lowGB;
  if (lowMemory) document.getElementById('app').classList.add('low-memory');
  recordDevice();
  if (!localStorage.getItem('finalcast.playtest.v0_2')) newSession();
  // Multi-phone playtest (VEX 5.0 item 1): screen size and orientation
  // are recorded automatically; the tester enters the phone model and
  // Android version in Settings (see below).
  try {
    setPhoneDetails({
      screenSize: `${window.innerWidth}x${window.innerHeight}`,
      orientation: window.matchMedia('(orientation: landscape)').matches ? 'landscape' : 'portrait',
    });
  } catch { /* logging must never break the game */ }
  // Retention tracking (VEX fix #5): record today's play day so day-1 /
  // day-7 return can be read from the exported session.
  recordPlayDay();
  // Performance logging for the low-end test pass (Lab 3.8 fix #3):
  // load time once, frame drops for the first 10 minutes, JS heap
  // sampled every 30 s while the game runs. All on-device, exported
  // with the playtest session from Settings.
  try { recordLoadTime(); startFrameMonitor(); } catch { /* logging must never break the game */ }
  setInterval(() => { try { sampleMemory(); } catch { /* ignore */ } }, 30000);
  // Crash logging by device RAM (Lab fix #3). Logging must never break the game.
  window.addEventListener('error', (e) => {
    try { logCrash({ message: String((e && e.message) || 'unknown error'), source: (e && e.filename) || '' }); } catch { /* ignore */ }
  });
  // Autosave (Lab fix #2): persist whenever the page is hidden or unloaded,
  // so a background kill or reinstall-era tab close never loses progress.
  document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); });
  window.addEventListener('pagehide', persist);
  // First-launch tutorial (Lab fix #4): unmissable, and it names the first
  // hand-fought fish and the first legend so the first 10 minutes have a
  // goal players can remember. It also states that saving is automatic.
  if (!save.sawTutorial) $('tutorial').classList.remove('hidden');
  $('tutorial-done').addEventListener('click', () => {
    save.sawTutorial = true;
    persist();
    $('tutorial').classList.add('hidden');
  });
  $('cast-btn').addEventListener('click', () => {
    if (missPenaltyTimer) {
      showMessage('Line is slack — wait for the miss cooldown to finish.');
      return;
    }
    $('cast-btn').disabled = true;
    setTimeout(() => { $('cast-btn').disabled = false; }, 1500);
    scheduleIdleBite();
  });
  $('hook-btn').addEventListener('click', hookset);
  $('opt-haptics').checked = save.haptics;
  $('opt-haptics').addEventListener('change', (e) => { save.haptics = e.target.checked; persist(); });
  $('opt-telemetry').checked = !TELEMETRY_OFF;
  $('opt-telemetry').disabled = TELEMETRY_OFF;
  $('export-playtest').addEventListener('click', () => { $('playtest-log').textContent = exportSession(); });
  $('backup-save').addEventListener('click', backupSave);
  // Restore a backup (0.2.7): the imported file goes through the same
  // migrateSave validation as a local save, so an old or edited backup
  // is upgraded and clamped instead of trusted blindly.
  $('import-save').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const imported = migrateSave(JSON.parse(await file.text()));
      Object.assign(save, imported);
      persist(); render();
      $('opt-haptics').checked = save.haptics;
      $('opt-sound').checked = save.sound;
      showMessage('Save restored from backup.');
    } catch {
      showMessage('That file is not a Final Cast save backup — nothing was changed.');
    }
    e.target.value = '';
  });
  $('opt-sound').checked = save.sound;
  $('opt-sound').addEventListener('change', (e) => { save.sound = e.target.checked; persist(); });
  // Test-phone details (VEX 5.0 item 1): the tester records which phone
  // this session ran on, so one exported log is one phone's full session.
  $('save-phone').addEventListener('click', () => {
    try {
      const phone = setPhoneDetails({
        model: $('phone-model').value.trim(),
        androidVersion: $('android-version').value.trim(),
      });
      $('phone-status').textContent = `Phone saved: ${phone.model || 'unknown model'} / Android ${phone.androidVersion || 'unknown'} (${phone.screenSize || ''} ${phone.orientation || ''})`;
    } catch {
      $('phone-status').textContent = 'Could not save phone details.';
    }
  });
  initTabs();
  applyOfflineProgress();
  render();
  tickPond();
  persist(); // show "Saved ✓" on launch so autosave is visible from the start
  scheduleIdleBite();
  if (window.matchMedia('(orientation: landscape)').matches) {
    document.getElementById('app').classList.replace('portrait', 'landscape');
  }
}

init();
