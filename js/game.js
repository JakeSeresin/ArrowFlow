/**
 * game.js — ArrowFlow core logic with Hearts system
 *
 * Hearts replace the moves counter:
 *  - Player starts with 3 hearts per level.
 *  - Tapping a blocked arrow loses 1 heart.
 *  - Losing all 3 hearts triggers "game over" (try again).
 *  - Clearing all arrows triggers victory.
 *
 * Path check and animation from Tap-Away rewrite are preserved.
 */

import { DIRECTIONS } from "./levelManager.js";

export const GameState = Object.freeze({
  LOADING:   "loading",
  MAIN_MENU: "mainMenu",
  PLAYING:   "playing",
  PAUSED:    "paused",
  GAMEOVER:  "gameOver",
  VICTORY:   "victory",
});

const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

const MAX_HEARTS = 3;

export class Game {
  constructor(levelManager, saveManager) {
    this.levelManager = levelManager;
    this.saveManager  = saveManager;
    this.state        = GameState.LOADING;
    this.level        = null;
    this.arrows       = [];
    this.hearts       = MAX_HEARTS;
    this.moves        = 0; // kept for star calculation / save compat
    this.history      = []; // not exposed in UI but kept for undo compat
    this.selectedArrowId = null;
    this.activeAction = null;
    this.events       = [];
    this.reducedMotion =
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    this._grid = new Map(); // occupancy: "x,y" → arrowId
  }

  setState(s) {
    if (!Object.values(GameState).includes(s)) throw new Error(`Bad state: ${s}`);
    this.state = s;
    this.queueEvent({ type: "state", state: s });
  }

  // ── level lifecycle ────────────────────────────────────────────────────────
  startLevel(levelId) {
    this.level = this.levelManager.getLevel(levelId);
    this.arrows = this.level.arrows.map((a) => ({
      id: a.id, x: a.x, y: a.y,
      direction: a.direction,
      status: "idle",
      visualX: a.x, visualY: a.y,
    }));
    this._rebuildGrid();
    this.hearts = MAX_HEARTS;
    this.moves  = 0;
    this.history = [];
    this.selectedArrowId = this.arrows[0]?.id ?? null;
    this.activeAction = null;
    this.setState(GameState.PLAYING);
    this.queueEvent({ type: "levelStart", levelId: this.level.id });
  }

  pause()  { if (this.state === GameState.PLAYING  && !this.activeAction) this.setState(GameState.PAUSED); }
  resume() { if (this.state === GameState.PAUSED) this.setState(GameState.PLAYING); }

  resetLevel() {
    if (!this.level) return;
    this.startLevel(this.level.id);
    this.queueEvent({ type: "reset" });
  }

  canAcceptInput() {
    return this.state === GameState.PLAYING && !this.activeAction;
  }

  // ── core input ─────────────────────────────────────────────────────────────
  activateArrow(arrowId) {
    if (!this.canAcceptInput()) return false;
    const arrow = this.getArrow(arrowId);
    if (!arrow || arrow.status !== "idle") return false;

    const clear = this._isPathClear(arrow);
    this.moves += 1;
    this.selectedArrowId = arrow.id;
    arrow.status = "moving";

    if (!clear) {
      // ── blocked: lose a heart ────────────────────────────────────────────
      this.hearts = Math.max(0, this.hearts - 1);
      this.activeAction = {
        type: "wiggle",
        arrowId: arrow.id,
        elapsed: 0,
        duration: this.reducedMotion ? 0.05 : 0.42,
        fromX: arrow.x,
        fromY: arrow.y,
      };
      this.queueEvent({ type: "heartLost", hearts: this.hearts });
      this.queueEvent({ type: "collision", arrowId: arrow.id });

      if (this.hearts === 0) {
        // Give the wiggle animation time to play before showing game over
        setTimeout(() => {
          if (this.hearts === 0 && this.state === GameState.PLAYING) {
            this.setState(GameState.GAMEOVER);
            this.queueEvent({ type: "gameOver", levelId: this.level.id });
          }
        }, 500);
      }
      return true;
    }

    // ── clear: slide off ──────────────────────────────────────────────────
    const exit = this._getExitTarget(arrow);
    this.activeAction = {
      type: "escape",
      arrowId: arrow.id,
      elapsed: 0,
      duration: this.reducedMotion ? 0.05 : 0.48,
      fromX: arrow.x,
      fromY: arrow.y,
      toX: exit.x,
      toY: exit.y,
    };
    this._gridRemove(arrow);
    return true;
  }

  // ── animation tick ─────────────────────────────────────────────────────────
  update(dt) {
    if (!this.activeAction) return;
    const action = this.activeAction;
    const arrow  = this.getArrow(action.arrowId);
    if (!arrow) { this.activeAction = null; return; }

    action.elapsed += dt;
    const t = Math.min(action.elapsed / action.duration, 1);

    if (action.type === "escape") {
      const eased = easeOutCubic(t);
      arrow.visualX = action.fromX + (action.toX - action.fromX) * eased;
      arrow.visualY = action.fromY + (action.toY - action.fromY) * eased;
      if (t >= 1) {
        this.queueEvent({ type: "escape", arrowId: arrow.id, x: arrow.visualX, y: arrow.visualY });
        this.arrows = this.arrows.filter((a) => a.id !== arrow.id);
        this.activeAction = null;
        this.selectedArrowId = this.arrows[0]?.id ?? null;
        setTimeout(() => this.checkVictory(), 40);
      }
      return;
    }

    if (action.type === "wiggle") {
      const dir = DIRECTIONS[arrow.direction];
      const amp = 0.25 * (1 - t);
      const off = Math.sin(t * Math.PI * 5) * amp;
      arrow.visualX = action.fromX + dir.dx * off;
      arrow.visualY = action.fromY + dir.dy * off;
      if (t >= 1) {
        arrow.status = "idle";
        arrow.visualX = action.fromX;
        arrow.visualY = action.fromY;
        this.activeAction = null;
      }
    }
  }

  // ── victory / game-over ────────────────────────────────────────────────────
  checkVictory() {
    if (this.arrows.length !== 0) return;
    const stars = this._calcStars();
    const nextId = this.levelManager.getNextLevelId(this.level.id);
    this.saveManager.completeLevel(this.level.id, this.moves, stars, nextId);
    this.setState(GameState.VICTORY);
    this.queueEvent({ type: "victory", levelId: this.level.id, moves: this.moves, stars, nextLevelId: nextId });
  }

  // ── selection helpers ──────────────────────────────────────────────────────
  selectArrow(arrowId) {
    const arrow = this.getArrow(arrowId);
    if (arrow) { this.selectedArrowId = arrow.id; return true; }
    return false;
  }

  selectByDirection(dirKey) {
    const dir = DIRECTIONS[dirKey];
    if (!dir || !this.arrows.length) return false;
    const cur = this.getArrow(this.selectedArrowId) ?? this.arrows[0];
    let best = null, bestScore = -Infinity;
    for (const a of this.arrows) {
      if (a.id === cur.id) continue;
      const dx = a.x - cur.x, dy = a.y - cur.y;
      const fwd = dir.dx !== 0 ? dx * dir.dx : dy * dir.dy;
      if (fwd <= 0) continue;
      const lat = Math.abs(dir.dx !== 0 ? dy : dx);
      const sc  = fwd * 100 - lat * 10;
      if (sc > bestScore) { bestScore = sc; best = a; }
    }
    return this.selectArrow((best ?? this.arrows[0]).id);
  }

  getArrow(id) { return this.arrows.find((a) => a.id === id) ?? null; }

  // ── undo (kept for keyboard shortcut compat, does a full reset now) ────────
  undo() {
    if (this.state === GameState.PLAYING && !this.activeAction) {
      this.resetLevel();
      return true;
    }
    return false;
  }

  // ── private ────────────────────────────────────────────────────────────────
  _isPathClear(arrow) {
    const dir = DIRECTIONS[arrow.direction];
    if (!dir) return false;
    const { cols, rows } = this.level.grid;
    let cx = arrow.x + dir.dx, cy = arrow.y + dir.dy;
    while (cx >= 0 && cy >= 0 && cx < cols && cy < rows) {
      if (this._grid.has(`${cx},${cy}`)) return false;
      cx += dir.dx; cy += dir.dy;
    }
    return true;
  }

  _getExitTarget(arrow) {
    const { cols, rows } = this.level.grid;
    const pad = 1.8;
    switch (arrow.direction) {
      case "U": return { x: arrow.x, y: -pad };
      case "D": return { x: arrow.x, y: rows - 1 + pad };
      case "L": return { x: -pad,    y: arrow.y };
      default:  return { x: cols - 1 + pad, y: arrow.y };
    }
  }

  _rebuildGrid() {
    this._grid.clear();
    for (const a of this.arrows) this._grid.set(`${a.x},${a.y}`, a.id);
  }

  _gridRemove(arrow) { this._grid.delete(`${arrow.x},${arrow.y}`); }

  _calcStars() {
    const opt = Math.max(1, this.level?.optimalMoves ?? 1);
    if (this.hearts === MAX_HEARTS) return 3; // perfect — no hearts lost
    if (this.hearts >= 2)           return 2;
    return 1;
  }

  // ── event bus ──────────────────────────────────────────────────────────────
  queueEvent(e) { this.events.push(e); }
  drainEvents()  { const e = this.events; this.events = []; return e; }

  // ── clear temporary effects (called on resize / init) ─────────────────────
  clearTemporaryEffects() {
    this.activeAction = null;
    for (const a of this.arrows) {
      if (a.status === "moving") a.status = "idle";
      a.visualX = a.x; a.visualY = a.y;
    }
    this.queueEvent({ type: "effectsCleared" });
  }
}
