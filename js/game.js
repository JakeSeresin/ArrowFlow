/**
 * game.js — ArrowFlow core logic · Pure Sequence Puzzle edition
 *
 * Mechanic (Arrow Escape rules):
 *   - Tap any arrow.
 *   - If its entire lane to the grid edge is clear → it escapes (slides off,
 *     removed from board). This is the ONLY way an arrow moves.
 *   - If anything blocks its lane → nothing happens. No penalty, no animation,
 *     no sound. The player simply tries another arrow.
 *   - There is no hearts system and no game-over state.
 *   - Victory: all arrows escaped.
 *
 * Stars are awarded by move efficiency (taps that actually launched an arrow).
 *
 * The state machine, delta-time loop, event bus, and level-loading contract
 * are all preserved so renderer.js, app.js, and levelManager.js need only
 * minimal changes.
 */

import { DIRECTIONS } from "./levelManager.js";

export const GameState = Object.freeze({
  LOADING:   "loading",
  MAIN_MENU: "mainMenu",
  PLAYING:   "playing",
  PAUSED:    "paused",
  VICTORY:   "victory",
  // GAMEOVER intentionally removed — there is no failure state in this mechanic.
});

const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

export class Game {
  constructor(levelManager, saveManager) {
    this.levelManager    = levelManager;
    this.saveManager     = saveManager;
    this.state           = GameState.LOADING;
    this.level           = null;
    this.arrows          = [];
    this.moves           = 0;  // counts only successful escapes, for star calc
    this.totalTaps       = 0;  // counts every tap (including blocked ones)
    this.selectedArrowId = null;
    this.activeAction    = null;
    this.events          = [];
    this.reducedMotion   =
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    this._grid = new Map(); // occupancy map: "x,y" → arrowId
  }

  setState(s) {
    if (!Object.values(GameState).includes(s)) throw new Error(`Bad state: ${s}`);
    this.state = s;
    this.queueEvent({ type: "state", state: s });
  }

  // ── Level lifecycle ────────────────────────────────────────────────────────
  startLevel(levelId) {
    this.level = this.levelManager.getLevel(levelId);
    this.arrows = this.level.arrows.map((a) => ({
      id: a.id, x: a.x, y: a.y,
      direction: a.direction,
      status: "idle",
      visualX: a.x, visualY: a.y,
    }));
    this._rebuildGrid();
    this.moves           = 0;
    this.totalTaps       = 0;
    this.selectedArrowId = this.arrows[0]?.id ?? null;
    this.activeAction    = null;
    this.setState(GameState.PLAYING);
    this.queueEvent({ type: "levelStart", levelId: this.level.id });
  }

  pause()  { if (this.state === GameState.PLAYING && !this.activeAction) this.setState(GameState.PAUSED); }
  resume() { if (this.state === GameState.PAUSED) this.setState(GameState.PLAYING); }

  resetLevel() {
    if (!this.level) return;
    this.startLevel(this.level.id);
    this.queueEvent({ type: "reset" });
  }

  canAcceptInput() {
    return this.state === GameState.PLAYING && !this.activeAction;
  }

  // ── Core input ─────────────────────────────────────────────────────────────
  /**
   * Attempt to activate an arrow.
   *
   * Rules:
   *   • Path fully clear to board edge → launch escape animation, return true.
   *   • Path blocked by any arrow      → do nothing silently, return false.
   *
   * "Fully clear" means every cell from (arrow.x + dx, arrow.y + dy) all the
   * way to (and past) the boundary contains no other arrow.
   *
   * The selected arrow highlight always updates so the player gets visual
   * feedback that their tap registered, even on a blocked arrow.
   */
  activateArrow(arrowId) {
    if (!this.canAcceptInput()) return false;
    const arrow = this.getArrow(arrowId);
    if (!arrow || arrow.status !== "idle") return false;

    this.totalTaps       += 1;
    this.selectedArrowId  = arrow.id; // always update selection highlight

    // ── Check: is the full lane to the edge clear? ─────────────────────
    if (!this._isPathClear(arrow)) {
      // Blocked — emit event so app.js can play a subtle sound if desired,
      // but no penalty, no animation, no state change.
      this.queueEvent({ type: "blocked", arrowId: arrow.id });
      return false; // returning false tells app.js not to play the "tap" sound
    }

    // ── Clear path — launch the arrow off the board ────────────────────
    this.moves += 1;
    arrow.status = "moving";
    this._gridRemove(arrow); // vacate source cell immediately

    const exit = this._getExitTarget(arrow);
    this.activeAction = {
      type:     "escape",
      arrowId:  arrow.id,
      elapsed:  0,
      duration: this.reducedMotion ? 0.04 : 0.44,
      fromX:    arrow.x,
      fromY:    arrow.y,
      toX:      exit.x,
      toY:      exit.y,
    };

    return true;
  }

  // ── Animation tick ─────────────────────────────────────────────────────────
  update(dt) {
    if (!this.activeAction) return;
    const action = this.activeAction;
    const arrow  = this.getArrow(action.arrowId);
    if (!arrow) { this.activeAction = null; return; }

    action.elapsed += dt;
    const t = Math.min(action.elapsed / action.duration, 1);

    // Only one action type now: escape
    if (action.type === "escape") {
      const eased   = easeOutCubic(t);
      arrow.visualX = action.fromX + (action.toX - action.fromX) * eased;
      arrow.visualY = action.fromY + (action.toY - action.fromY) * eased;

      if (t >= 1) {
        this.queueEvent({ type: "escape", arrowId: arrow.id, x: arrow.visualX, y: arrow.visualY });
        this.arrows          = this.arrows.filter((a) => a.id !== arrow.id);
        this.activeAction    = null;
        this.selectedArrowId = this.arrows[0]?.id ?? null;
        // Slight delay so the particle burst renders before victory logic fires
        setTimeout(() => this.checkVictory(), 40);
      }
    }
  }

  // ── Victory ────────────────────────────────────────────────────────────────
  checkVictory() {
    if (this.arrows.length !== 0) return;
    const stars  = this._calcStars();
    const nextId = this.levelManager.getNextLevelId(this.level.id);
    this.saveManager.completeLevel(this.level.id, this.moves, stars, nextId);
    this.setState(GameState.VICTORY);
    this.queueEvent({
      type:        "victory",
      levelId:     this.level.id,
      moves:       this.moves,
      totalTaps:   this.totalTaps,
      stars,
      nextLevelId: nextId,
    });
  }

  // ── Selection helpers ──────────────────────────────────────────────────────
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

  // ── Undo: full reset (keyboard shortcut compat) ────────────────────────────
  undo() {
    if (this.state === GameState.PLAYING && !this.activeAction) {
      this.resetLevel();
      return true;
    }
    return false;
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  /**
   * Returns true only if every cell from (arrow.x+dx, arrow.y+dy) to the
   * far edge of the grid is unoccupied. A single occupied cell anywhere in
   * the lane makes the path blocked.
   */
  _isPathClear(arrow) {
    const dir = DIRECTIONS[arrow.direction];
    if (!dir) return false;
    const { cols, rows } = this.level.grid;
    let cx = arrow.x + dir.dx;
    let cy = arrow.y + dir.dy;
    // Walk from the cell directly ahead to the boundary
    while (cx >= 0 && cy >= 0 && cx < cols && cy < rows) {
      if (this._grid.has(`${cx},${cy}`)) return false; // lane is blocked
      cx += dir.dx;
      cy += dir.dy;
    }
    return true; // walked off the board without hitting anything
  }

  /**
   * Off-screen visual target so the slide animation exits cleanly.
   * The arrow glides 1.8 cells past the board edge before disappearing.
   */
  _getExitTarget(arrow) {
    const { cols, rows } = this.level.grid;
    const pad = 1.8;
    switch (arrow.direction) {
      case "U": return { x: arrow.x, y: -pad };
      case "D": return { x: arrow.x, y: rows - 1 + pad };
      case "L": return { x: -pad,    y: arrow.y };
      default:  return { x: cols - 1 + pad, y: arrow.y }; // "R"
    }
  }

  _rebuildGrid() {
    this._grid.clear();
    for (const a of this.arrows) this._grid.set(`${a.x},${a.y}`, a.id);
  }

  _gridRemove(arrow) { this._grid.delete(`${arrow.x},${arrow.y}`); }

  /**
   * Stars based on wasted taps (totalTaps - moves = blocked tap count).
   *   0 wasted  → 3 stars (perfect sequence, no wrong taps)
   *   1–2 wasted → 2 stars
   *   3+  wasted → 1 star
   */
  _calcStars() {
    const wasted = this.totalTaps - this.moves;
    if (wasted === 0) return 3;
    if (wasted <= 2)  return 2;
    return 1;
  }

  // ── Event bus ──────────────────────────────────────────────────────────────
  queueEvent(e) { this.events.push(e); }
  drainEvents()  { const e = this.events; this.events = []; return e; }

  // ── Clear temporary effects (resize / init) ────────────────────────────────
  clearTemporaryEffects() {
    this.activeAction = null;
    for (const a of this.arrows) {
      if (a.status === "moving") a.status = "idle";
      a.visualX = a.x; a.visualY = a.y;
    }
    this.queueEvent({ type: "effectsCleared" });
  }
}
