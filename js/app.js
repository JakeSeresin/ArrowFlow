import { AudioManager } from "./audioManager.js";
import { Game, GameState } from "./game.js";
import { LevelManager } from "./levelManager.js";
import { Renderer } from "./renderer.js";
import { SaveManager } from "./saveManager.js";

const dom = {
  app: document.querySelector("#app"),
  canvas: document.querySelector("#gameCanvas"),
  loadingOverlay: document.querySelector("#loadingOverlay"),
  menuOverlay: document.querySelector("#menuOverlay"),
  pauseOverlay: document.querySelector("#pauseOverlay"),
  victoryOverlay: document.querySelector("#victoryOverlay"),
  levelSelect: document.querySelector("#levelSelect"),
  levelCards: document.querySelector("#levelCards"),
  moveCounter: document.querySelector("#moveCounter"),
  undoButton: document.querySelector("#undoButton"),
  resetButton: document.querySelector("#resetButton"),
  pauseButton: document.querySelector("#pauseButton"),
  soundButton: document.querySelector("#soundButton"),
  soundIcon: document.querySelector("#soundIcon"),
  startButton: document.querySelector("#startButton"),
  resumeButton: document.querySelector("#resumeButton"),
  replayButton: document.querySelector("#replayButton"),
  nextButton: document.querySelector("#nextButton"),
  starRating: document.querySelector("#starRating"),
  victoryMoves: document.querySelector("#victoryMoves"),
};

const saveManager = new SaveManager();
const levelManager = new LevelManager();
levelManager.setSaveManager(saveManager);
const audioManager = new AudioManager(saveManager);
const game = new Game(levelManager, saveManager);
const renderer = new Renderer(dom.canvas);

let activeLevelId = Number(saveManager.getSetting("selectedLevel")) || 1;
let lastFrame = performance.now();

function init() {
  audioManager.load();
  hydrateLevelUi();
  bindEvents();
  registerServiceWorker();
  game.setState(GameState.MAIN_MENU);
  updateUi();

  window.setTimeout(() => {
    dom.loadingOverlay.classList.add("hidden");
  }, 250);

  requestAnimationFrame(loop);
}

function hydrateLevelUi() {
  dom.levelSelect.innerHTML = "";
  dom.levelCards.innerHTML = "";

  for (const level of levelManager.getAllLevels()) {
    const unlocked = saveManager.isUnlocked(level.id);
    const bestMoves = saveManager.getBestMoves(level.id);
    const stars = saveManager.getBestStars(level.id);

    const option = document.createElement("option");
    option.value = String(level.id);
    option.disabled = !unlocked;
    option.textContent = `${level.id}. ${level.name}`;
    dom.levelSelect.append(option);

    const card = document.createElement("button");
    card.className = "level-card";
    card.type = "button";
    card.disabled = !unlocked;
    card.setAttribute("aria-pressed", String(level.id === activeLevelId));
    card.dataset.levelId = String(level.id);
    card.setAttribute("data-difficulty", level.difficulty);
    card.innerHTML = `
      <span>
        <strong>${level.name}</strong>
        <span>${level.difficulty} · ${level.arrows.length} arrows · Best ${bestMoves ?? "--"}</span>
      </span>
      <strong aria-label="${stars} stars">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</strong>
    `;
    dom.levelCards.append(card);
  }

  if (!saveManager.isUnlocked(activeLevelId)) {
    activeLevelId = saveManager.data.unlockedLevels.at(-1) ?? 1;
  }
  dom.levelSelect.value = String(activeLevelId);
}

function bindEvents() {
  dom.levelSelect.addEventListener("change", () => {
    activeLevelId = Number(dom.levelSelect.value);
    saveManager.setSetting("selectedLevel", activeLevelId);
    if (game.state !== GameState.MAIN_MENU) {
      startSelectedLevel();
    }
    updateLevelCardSelection();
  });

  dom.levelCards.addEventListener("click", (event) => {
    const card = event.target.closest(".level-card");
    if (!card || card.disabled) {
      return;
    }
    activeLevelId = Number(card.dataset.levelId);
    dom.levelSelect.value = String(activeLevelId);
    saveManager.setSetting("selectedLevel", activeLevelId);
    updateLevelCardSelection();
  });

  dom.startButton.addEventListener("click", startSelectedLevel);
  dom.replayButton.addEventListener("click", () => game.resetLevel());
  dom.resumeButton.addEventListener("click", () => game.resume());
  dom.pauseButton.addEventListener("click", () => {
    if (game.state === GameState.PAUSED) {
      game.resume();
    } else {
      game.pause();
    }
  });

  dom.undoButton.addEventListener("click", () => {
    if (game.undo()) {
      audioManager.play("tap");
      updateUi();
    }
  });

  dom.resetButton.addEventListener("click", () => {
    game.resetLevel();
    audioManager.play("tap");
    updateUi();
  });

  dom.soundButton.addEventListener("click", () => {
    audioManager.toggle();
    updateUi();
  });

  dom.nextButton.addEventListener("click", () => {
    const nextLevelId = levelManager.getNextLevelId(game.level.id);
    if (nextLevelId) {
      activeLevelId = nextLevelId;
      dom.levelSelect.value = String(nextLevelId);
      saveManager.setSetting("selectedLevel", nextLevelId);
      startSelectedLevel();
    } else {
      game.setState(GameState.MAIN_MENU);
    }
  });

  dom.canvas.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    const arrow = renderer.hitTest(event.clientX, event.clientY, game);
    if (!arrow) {
      return;
    }
    game.selectArrow(arrow.id);
    if (game.activateArrow(arrow.id)) {
      audioManager.play("tap");
    }
  });

  dom.canvas.addEventListener("keydown", handleKeyboard);
  window.addEventListener("keydown", handleGlobalShortcuts);
  window.addEventListener("resize", () => renderer.resize());
}

function handleKeyboard(event) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (game.selectedArrowId && game.activateArrow(game.selectedArrowId)) {
      audioManager.play("tap");
    }
    return;
  }

  const keyToDirection = {
    ArrowUp: "U",
    ArrowDown: "D",
    ArrowLeft: "L",
    ArrowRight: "R",
  };

  if (keyToDirection[event.key]) {
    event.preventDefault();
    game.selectByDirection(keyToDirection[event.key]);
  }
}

function handleGlobalShortcuts(event) {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    game.undo();
  }

  if (event.key.toLowerCase() === "r") {
    event.preventDefault();
    game.resetLevel();
  }

  if (event.key === "Escape") {
    event.preventDefault();
    if (game.state === GameState.PAUSED) {
      game.resume();
    } else {
      game.pause();
    }
  }
}

function startSelectedLevel() {
  game.startLevel(activeLevelId);
  dom.canvas.focus({ preventScroll: true });
  updateUi();
}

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

function handleGameEvents(events) {
  let needsUiUpdate = false;
  for (const event of events) {
    if (event.type === "move" || event.type === "undo" || event.type === "state" || event.type === "levelStart") {
      needsUiUpdate = true;
    }
    if (event.type === "collision") {
      audioManager.play("blocked");
    }
    if (event.type === "blocked") {
      audioManager.play("blocked");
    }
    if (event.type === "escape") {
      audioManager.play("clear");
    }
    if (event.type === "victory") {
      audioManager.play("victory");
      hydrateLevelUi();
      renderVictory(event);
      needsUiUpdate = true;
    }
  }
  if (needsUiUpdate) {
    updateUi();
  }
}

function renderVictory(event) {
  dom.starRating.textContent = `${"★".repeat(event.stars)}${"☆".repeat(3 - event.stars)}`;
  dom.victoryMoves.textContent = `Moves used: ${event.moves}`;
  dom.nextButton.disabled = !event.nextLevelId;
  dom.nextButton.textContent = event.nextLevelId ? "Next Level" : "All Clear";
}

function updateUi() {
  dom.app.dataset.state = game.state;
  dom.moveCounter.textContent = String(game.moves);
  dom.undoButton.disabled = game.history.length === 0 || Boolean(game.activeAction);
  dom.resetButton.disabled = !game.level || Boolean(game.activeAction);
  dom.pauseButton.disabled = !game.level || game.state === GameState.VICTORY || Boolean(game.activeAction);
  dom.pauseButton.textContent = game.state === GameState.PAUSED ? "▶" : "Ⅱ";
  dom.soundIcon.textContent = audioManager.enabled ? "♪" : "∅";
  dom.soundButton.setAttribute("aria-pressed", String(audioManager.enabled));

  dom.menuOverlay.classList.toggle("hidden", game.state !== GameState.MAIN_MENU);
  dom.pauseOverlay.classList.toggle("hidden", game.state !== GameState.PAUSED);
  dom.victoryOverlay.classList.toggle("hidden", game.state !== GameState.VICTORY);
  updateLevelCardSelection();
}

function updateLevelCardSelection() {
  for (const card of dom.levelCards.querySelectorAll(".level-card")) {
    card.setAttribute("aria-pressed", String(Number(card.dataset.levelId) === activeLevelId));
  }
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  try {
    await navigator.serviceWorker.register("./sw.js", { scope: "./" });
  } catch {
    // The app remains playable without SW registration during local file previews.
  }
}

init();
