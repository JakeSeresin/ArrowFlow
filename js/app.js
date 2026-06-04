/**
 * app.js — ArrowFlow UI orchestration · Pure Sequence Puzzle edition
 *
 * Changes from the hearts/game-over version:
 *  - Hearts display replaced with a move counter (taps that actually launched
 *    an arrow). Wasted-tap count drives star rating on victory.
 *  - GameState.GAMEOVER removed — there is no failure state.
 *  - "blocked" events play a very subtle sound (or nothing); no red flash,
 *    no UI penalty, no overlay.
 *  - Victory copy now reflects tap-efficiency stars instead of hearts.
 *  - "blocked" events deliberately do NOT trigger audioManager.play("tap")
 *    so the player hears no positive feedback for a wrong guess.
 */

import { AudioManager } from "./audioManager.js";
import { Game, GameState } from "./game.js";
import { LevelManager } from "./levelManager.js";
import { Renderer } from "./renderer.js";
import { SaveManager } from "./saveManager.js";

const dom = {
  app:            document.querySelector("#app"),
  canvas:         document.querySelector("#gameCanvas"),
  loadingOverlay: document.querySelector("#loadingOverlay"),
  menuOverlay:    document.querySelector("#menuOverlay"),
  pauseOverlay:   document.querySelector("#pauseOverlay"),
  victoryOverlay: document.querySelector("#victoryOverlay"),
  levelSelect:    document.querySelector("#levelSelect"),
  levelCards:     document.querySelector("#levelCards"),
  moveCounter:    document.querySelector("#moveCounter"),  // replaces heartsDisplay
  levelBadge:     document.querySelector("#levelBadge"),
  resetButton:    document.querySelector("#resetButton"),
  pauseButton:    document.querySelector("#pauseButton"),
  soundButton:    document.querySelector("#soundButton"),
  soundIcon:      document.querySelector("#soundIcon"),
  startButton:    document.querySelector("#startButton"),
  resumeButton:   document.querySelector("#resumeButton"),
  replayButton:   document.querySelector("#replayButton"),
  nextButton:     document.querySelector("#nextButton"),
  starRating:     document.querySelector("#starRating"),
  victoryMoves:   document.querySelector("#victoryMoves"),
};

const saveManager  = new SaveManager();
const levelManager = new LevelManager();
levelManager.setSaveManager(saveManager);
const audioManager = new AudioManager(saveManager);
const game         = new Game(levelManager, saveManager);
const renderer     = new Renderer(dom.canvas);

let activeLevelId = Number(saveManager.getSetting("selectedLevel")) || 1;
let lastFrame     = performance.now();

// ── Init ───────────────────────────────────────────────────────────────────
function init() {
  audioManager.load();
  hydrateLevelUi();
  bindEvents();
  registerServiceWorker();
  game.setState(GameState.MAIN_MENU);
  updateUi();
  setTimeout(() => dom.loadingOverlay.classList.add("hidden"), 250);
  requestAnimationFrame(loop);
}

// ── Level list ──────────────────────────────────────────────────────────────
function hydrateLevelUi() {
  dom.levelSelect.innerHTML = "";
  dom.levelCards.innerHTML  = "";

  for (const level of levelManager.getAllLevels()) {
    const unlocked  = saveManager.isUnlocked(level.id);
    const bestMoves = saveManager.getBestMoves(level.id);
    const stars     = saveManager.getBestStars(level.id);

    const opt = document.createElement("option");
    opt.value       = String(level.id);
    opt.disabled    = !unlocked;
    opt.textContent = `${level.id}. ${level.name}`;
    dom.levelSelect.append(opt);

    const card = document.createElement("button");
    card.className  = "level-card";
    card.type       = "button";
    card.disabled   = !unlocked;
    card.setAttribute("aria-pressed", String(level.id === activeLevelId));
    card.dataset.levelId    = String(level.id);
    card.dataset.difficulty = level.difficulty;
    card.innerHTML = `
      <span>
        <strong>${level.name}</strong>
        <span>${level.difficulty} · ${level.arrows.length} arrows${bestMoves ? ` · Best ${bestMoves}` : ""}</span>
      </span>
      <span class="card-stars" aria-label="${stars} stars">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</span>
    `;
    dom.levelCards.append(card);
  }

  if (!saveManager.isUnlocked(activeLevelId)) {
    activeLevelId = saveManager.data.unlockedLevels.at(-1) ?? 1;
  }
  dom.levelSelect.value = String(activeLevelId);
}

// ── Event bindings ──────────────────────────────────────────────────────────
function bindEvents() {
  dom.levelSelect.addEventListener("change", () => {
    activeLevelId = Number(dom.levelSelect.value);
    saveManager.setSetting("selectedLevel", activeLevelId);
    if (game.state !== GameState.MAIN_MENU) startSelectedLevel();
    updateLevelCardSelection();
  });

  dom.levelCards.addEventListener("click", (e) => {
    const card = e.target.closest(".level-card");
    if (!card || card.disabled) return;
    activeLevelId = Number(card.dataset.levelId);
    dom.levelSelect.value = String(activeLevelId);
    saveManager.setSetting("selectedLevel", activeLevelId);
    updateLevelCardSelection();
  });

  dom.startButton.addEventListener("click",  startSelectedLevel);
  dom.replayButton.addEventListener("click", () => game.resetLevel());
  dom.resumeButton.addEventListener("click", () => game.resume());

  dom.pauseButton.addEventListener("click", () => {
    game.state === GameState.PAUSED ? game.resume() : game.pause();
  });

  dom.resetButton.addEventListener("click", () => {
    game.resetLevel();
    audioManager.play("tap");
  });

  dom.soundButton.addEventListener("click", () => {
    audioManager.toggle();
    updateUi();
  });

  dom.nextButton.addEventListener("click", () => {
    const nextId = levelManager.getNextLevelId(game.level.id);
    if (nextId) {
      activeLevelId = nextId;
      dom.levelSelect.value = String(nextId);
      saveManager.setSetting("selectedLevel", nextId);
      startSelectedLevel();
    } else {
      game.setState(GameState.MAIN_MENU);
    }
  });

  // Canvas tap / click
  dom.canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const arrow = renderer.hitTest(e.clientX, e.clientY, game);
    if (!arrow) return;
    game.selectArrow(arrow.id);
    // activateArrow returns true only on a successful escape launch.
    // Blocked taps return false — no "tap" sound rewarding a wrong guess.
    if (game.activateArrow(arrow.id)) audioManager.play("tap");
  });

  dom.canvas.addEventListener("keydown", handleKeyboard);
  window.addEventListener("keydown",    handleGlobalShortcuts);
  window.addEventListener("resize",     () => renderer.resize());
}

function handleKeyboard(e) {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    if (game.selectedArrowId && game.activateArrow(game.selectedArrowId)) {
      audioManager.play("tap");
    }
    return;
  }
  const map = { ArrowUp: "U", ArrowDown: "D", ArrowLeft: "L", ArrowRight: "R" };
  if (map[e.key]) { e.preventDefault(); game.selectByDirection(map[e.key]); }
}

function handleGlobalShortcuts(e) {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.key.toLowerCase() === "r") { e.preventDefault(); game.resetLevel(); }
  if (e.key === "Escape") {
    e.preventDefault();
    game.state === GameState.PAUSED ? game.resume() : game.pause();
  }
}

function startSelectedLevel() {
  game.startLevel(activeLevelId);
  dom.canvas.focus({ preventScroll: true });
  updateUi();
}

// ── Game loop ───────────────────────────────────────────────────────────────
function loop(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  game.update(dt);
  renderer.update(dt);
  const events = game.drainEvents();
  handleGameEvents(events);
  renderer.handleEvents(events, game);
  renderer.render(game);

  requestAnimationFrame(loop);
}

// ── Game event handling ─────────────────────────────────────────────────────
function handleGameEvents(events) {
  let needsUi = false;

  for (const ev of events) {
    if (["state", "levelStart", "reset"].includes(ev.type)) needsUi = true;

    // "escape" → play success sound + update move counter display
    if (ev.type === "escape") {
      audioManager.play("clear");
      updateMoveCounter();
    }

    // "blocked" → intentionally silent; no penalty, no UI change.
    // Uncomment the line below if you want a very subtle audio cue:
    // if (ev.type === "blocked") audioManager.play("blocked");

    if (ev.type === "victory") {
      audioManager.play("victory");
      hydrateLevelUi();
      renderVictory(ev);
      needsUi = true;
    }
  }

  if (needsUi) updateUi();
}

// ── Move counter ────────────────────────────────────────────────────────────
function updateMoveCounter() {
  if (!dom.moveCounter) return;
  const total  = game.level?.arrows?.length ?? 0;
  const escaped = total - game.arrows.length;
  dom.moveCounter.textContent = `${escaped} / ${total}`;
}

// ── Victory UI ──────────────────────────────────────────────────────────────
function renderVictory(ev) {
  dom.starRating.textContent = `${"★".repeat(ev.stars)}${"☆".repeat(3 - ev.stars)}`;
  const wasted = ev.totalTaps - ev.moves;
  dom.victoryMoves.textContent =
    ev.stars === 3 ? "Perfect sequence — zero wasted taps! 🎯" :
    ev.stars === 2 ? `Almost perfect — ${wasted} tap${wasted > 1 ? "s" : ""} on blocked arrows.` :
                     `Cleared in ${ev.totalTaps} taps. Keep refining the sequence!`;
  dom.nextButton.disabled    = !ev.nextLevelId;
  dom.nextButton.textContent = ev.nextLevelId ? "Next Level" : "All Done!";
}

// ── UI state sync ───────────────────────────────────────────────────────────
function updateUi() {
  const s = game.state;
  dom.app.dataset.state = s;

  dom.menuOverlay.classList.toggle("hidden",    s !== GameState.MAIN_MENU);
  dom.pauseOverlay.classList.toggle("hidden",   s !== GameState.PAUSED);
  dom.victoryOverlay.classList.toggle("hidden", s !== GameState.VICTORY);

  if (game.level) dom.levelBadge.textContent = `Lv ${game.level.id}`;

  dom.resetButton.disabled = !game.level || Boolean(game.activeAction);
  dom.pauseButton.disabled = !game.level || s === GameState.VICTORY || Boolean(game.activeAction);
  dom.pauseButton.textContent = s === GameState.PAUSED ? "▶" : "Ⅱ";
  dom.soundIcon.textContent   = audioManager.enabled ? "♪" : "∅";
  dom.soundButton.setAttribute("aria-pressed", String(audioManager.enabled));

  updateMoveCounter();
  updateLevelCardSelection();
}

function updateLevelCardSelection() {
  for (const card of dom.levelCards.querySelectorAll(".level-card")) {
    card.setAttribute("aria-pressed", String(Number(card.dataset.levelId) === activeLevelId));
  }
}

// ── Service Worker ──────────────────────────────────────────────────────────
async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try { await navigator.serviceWorker.register("./sw.js", { scope: "./" }); }
  catch { /* non-fatal */ }
}

init();
