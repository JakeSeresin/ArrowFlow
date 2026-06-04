/**
 * game.js — ArrowFlow core logic with Hearts system
 *
 * Arrow Escape sliding mechanics (v2):
 *  - Tapping an arrow whose immediate neighbour is blocked → wiggle + lose heart.
 *  - Tapping an arrow with at least one free cell ahead → slide to the last
 *    vacant cell before an obstruction (internal "slide stop") OR off the board
 *    (escape).  Both are valid moves; only the first case keeps the arrow alive.
 *  - Grid occupancy is updated atomically: the source cell is cleared the moment
 *    a slide starts; the destination cell is claimed the moment it comes to rest.
 *
 * State machine, delta-time loop, and level-loading contract are unchanged.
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
    this.levelManager    = levelManager;
    this.saveManager     = saveManager;
    this.state           = GameState.LOADING;
    this.level           = null;
    this.arrows          = [];
    this.hearts          = MAX_HEARTS;
    this.moves           = 0;       // kept for star calculation / save compat
    this.history         = [];      // kept for undo compat
    this.selectedArrowId = null;
    this.activeAction    = null;
    this.events          = [];
    this.reducedMotion   =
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
    this.hearts          = MAX_HEARTS;
    this.moves           = 0;
    this.history         = [];
    this.selectedArrowId = this.arrows[0]?.id ?? null;
    this.activeAction    = null;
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
  /**
   * Activate an arrow by id.
   *
   * Decision tree:
   *   1. Immediate neighbour blocked → wiggle + heart loss.
   *   2. At least one free cell ahead → slide.
   *      a. Path reaches the grid boundary unobstructed → ESCAPE (arrow removed).
   *      b. Path blocked further along → SLIDE STOP (arrow settles internally).
   *
   * Grid management:
   *   - Source cell cleared immediately when slide begins.
   *   - Destination cell claimed only after slide animation completes (see update()).
   */
  activateArrow(arrowId) {
    if (!this.canAcceptInput()) return false;
    const arrow = this.getArrow(arrowId);
    if (!arrow || arrow.status !== "idle") return false;

    const dir = DIRECTIONS[arrow.direction];
    if (!dir) return false;

    this.moves += 1;
    this.selectedArrowId = arrow.id;

    // ── Step 1: check the immediate neighbour ─────────────────────────────
    const nx = arrow.x + dir.dx;
    const ny = arrow.y + dir.dy;
    const neighbourBlocked = this._isCellBlockedOrWall(nx, ny);

    if (neighbourBlocked) {
      // Immediate neighbour is a wall or occupied → wiggle, lose heart.
      arrow.status = "moving";
      this.hearts = Math.max(0, this.hearts - 1);
      this.activeAction = {
        type:     "wiggle",
        arrowId:  arrow.id,
        elapsed:  0,
        duration: this.reducedMotion ? 0.05 : 0.42,
        fromX:    arrow.x,
        fromY:    arrow.y,
      };
      this.queueEvent({ type: "heartLost", hearts: this.hearts });
      this.queueEvent({ type: "collision", arrowId: arrow.id });

      if (this.hearts === 0) {
        setTimeout(() => {
          if (this.hearts === 0 && this.state === GameState.PLAYING) {
            this.setState(GameState.GAMEOVER);
            this.queueEvent({ type: "gameOver", levelId: this.level.id });
          }
        }, 500);
      }
      return true;
    }

    // ── Step 2: trace the full slide path ─────────────────────────────────
    const dest = this._computeSlideDestination(arrow);

    arrow.status = "moving";

    // Vacate the source cell right away so other arrows see the grid correctly.
    this._gridRemove(arrow);

    if (dest.escapes) {
      // Arrow flies off the board.
      this.activeAction = {
        type:    "escape",
        arrowId: arrow.id,
        elapsed: 0,
        duration: this.reducedMotion ? 0.05 : 0.48,
        fromX:   arrow.x,
        fromY:   arrow.y,
        toX:     dest.exitX,
        toY:     dest.exitY,
      };
    } else {
      // Arrow slides to an internal resting cell.
      // Duration scales with distance so speed feels consistent.
      const dist = Math.abs(dest.landX - arrow.x) + Math.abs(dest.landY - arrow.y);
      const dur  = this.reducedMotion ? 0.05 : Math.min(0.55, 0.18 + dist * 0.045);
      this.activeAction = {
        type:    "slide",
        arrowId: arrow.id,
        elapsed: 0,
        duration: dur,
        fromX:   arrow.x,
        fromY:   arrow.y,
        toX:     dest.landX,
        toY:     dest.landY,
      };
    }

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

    // ── escape: arrow flies off screen ──────────────────────────────────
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

    // ── slide: arrow moves to an internal cell ──────────────────────────
    if (action.type === "slide") {
      const eased = easeOutCubic(t);
      arrow.visualX = action.fromX + (action.toX - action.fromX) * eased;
      arrow.visualY = action.fromY + (action.toY - action.fromY) * eased;
      if (t >= 1) {
        // Settle the arrow permanently at its new grid position.
        arrow.x       = action.toX;
        arrow.y       = action.toY;
        arrow.visualX = action.toX;
        arrow.visualY = action.toY;
        arrow.status  = "idle";

        // Claim the destination cell so subsequent taps see the obstruction.
        this._grid.set(`${arrow.x},${arrow.y}`, arrow.id);

        this.queueEvent({ type: "slideStop", arrowId: arrow.id, x: arrow.x, y: arrow.y });
        this.activeAction = null;
      }
      return;
    }

    // ── wiggle: blocked bump animation ──────────────────────────────────
    if (action.type === "wiggle") {
      const dir = DIRECTIONS[arrow.direction];
      const amp = 0.25 * (1 - t);
      const off = Math.sin(t * Math.PI * 5) * amp;
      arrow.visualX = action.fromX + dir.dx * off;
      arrow.visualY = action.fromY + dir.dy * off;
      if (t >= 1) {
        arrow.status  = "idle";
        arrow.visualX = action.fromX;
        arrow.visualY = action.fromY;
        this.activeAction = null;
      }
    }
  }

  // ── victory / game-over ────────────────────────────────────────────────────
  checkVictory() {
    if (this.arrows.length !== 0) return;
    const stars  = this._calcStars();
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

  // ── undo (full reset for keyboard shortcut compat) ─────────────────────────
  undo() {
    if (this.state === GameState.PLAYING && !this.activeAction) {
      this.resetLevel();
      return true;
    }
    return false;
  }

  // ── private helpers ────────────────────────────────────────────────────────

  /**
   * Returns true if (cx, cy) is outside the grid bounds OR occupied by another arrow.
   */
  _isCellBlockedOrWall(cx, cy) {
    const { cols, rows } = this.level.grid;
    if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) return true; // wall
    return this._grid.has(`${cx},${cy}`);                          // occupied
  }

  /**
   * Trace how far `arrow` can slide in its pointing direction.
   *
   * Returns one of:
   *   { escapes: true,  exitX, exitY }          — arrow leaves the board
   *   { escapes: false, landX, landY }           — arrow stops before blocker
   *
   * Precondition: the immediate neighbour is NOT blocked (caller checked).
   */
  _computeSlideDestination(arrow) {
    const dir = DIRECTIONS[arrow.direction];
    const { cols, rows } = this.level.grid;

    let lastVacantX = arrow.x + dir.dx;
    let lastVacantY = arrow.y + dir.dy;
    let cx = lastVacantX + dir.dx;
    let cy = lastVacantY + dir.dy;

    while (cx >= 0 && cy >= 0 && cx < cols && cy < rows) {
      if (this._grid.has(`${cx},${cy}`)) {
        // Blocker found — arrow settles at the last vacant cell.
        return { escapes: false, landX: lastVacantX, landY: lastVacantY };
      }
      lastVacantX = cx;
      lastVacantY = cy;
      cx += dir.dx;
      cy += dir.dy;
    }

    // Loop exited because we crossed the boundary — arrow escapes.
    return {
      escapes: true,
      exitX:   this._exitCoord(arrow, dir, cols, rows),
      exitY:   this._exitCoord(arrow, dir, cols, rows, true),
    };
  }

  /**
   * Visual off-screen landing coordinate so the escape animation
   * glides the arrow cleanly past the board edge.
   */
  _exitCoord(arrow, dir, cols, rows, useY = false) {
    const pad = 1.8;
    if (!useY) {
      // X coordinate
      if (dir.dx < 0) return -pad;
      if (dir.dx > 0) return cols - 1 + pad;
      return arrow.x; // vertical movement — X stays fixed
    } else {
      // Y coordinate
      if (dir.dy < 0) return -pad;
      if (dir.dy > 0) return rows - 1 + pad;
      return arrow.y; // horizontal movement — Y stays fixed
    }
  }

  // Kept for backward compatibility — now only used internally.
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

  _rebuildGrid() {
    this._grid.clear();
    for (const a of this.arrows) this._grid.set(`${a.x},${a.y}`, a.id);
  }

  _gridRemove(arrow) { this._grid.delete(`${arrow.x},${arrow.y}`); }

  _calcStars() {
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
