/**
 * game.js — ArrowFlow core logic (Tap-Away rewrite)
 *
 * Key changes from previous version:
 *  - Occupancy grid: a 2-D Set-based map tracks which cells are filled,
 *    enabling O(1) "is cell occupied?" checks instead of scanning all arrows.
 *  - isPathClear(): steps cell-by-cell from the arrow outward; blocked if any
 *    occupied cell is hit before reaching the grid boundary.
 *  - On activation:
 *      clear  → "escape" action: arrow slides off-screen then is SPLICED out
 *               of this.arrows entirely (no lingering "cleared" status).
 *      blocked → "wiggle" action: small back-and-forth displacement, arrow
 *               stays on the grid.
 *  - No originalX / originalY. Grid truth is arrow.x / arrow.y.
 *  - Undo snapshots now capture the full arrow list so removed arrows can be
 *    restored correctly.
 *  - checkVictory fires only after an arrow has been removed (arrows.length===0).
 */

import { DIRECTIONS } from "./levelManager.js";

export const GameState = Object.freeze({
  LOADING: "loading",
  MAIN_MENU: "mainMenu",
  PLAYING: "playing",
  PAUSED: "paused",
  VICTORY: "victory",
});

// ─── easing helpers ──────────────────────────────────────────────────────────
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

export class Game {
  constructor(levelManager, saveManager) {
    this.levelManager = levelManager;
    this.saveManager = saveManager;
    this.state = GameState.LOADING;
    this.level = null;
    /** @type {ArrowBlock[]} */
    this.arrows = [];
    this.moves = 0;
    this.history = [];
    this.selectedArrowId = null;
    this.activeAction = null;
    this.events = [];
    this.reducedMotion =
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

    /**
     * Occupancy grid: Map<"x,y", arrowId>
     * Updated whenever an arrow is placed, moved, or removed.
     */
    this._grid = new Map();
  }

  // ── state machine ──────────────────────────────────────────────────────────
  setState(nextState) {
    if (!Object.values(GameState).includes(nextState)) {
      throw new Error(`Invalid game state: ${nextState}`);
    }
    this.state = nextState;
    this.queueEvent({ type: "state", state: nextState });
  }

  // ── level lifecycle ────────────────────────────────────────────────────────
  startLevel(levelId) {
    this.level = this.levelManager.getLevel(levelId);

    // Build arrow objects — no originalX/Y needed
    this.arrows = this.level.arrows.map((arrow) => ({
      id: arrow.id,
      x: arrow.x,
      y: arrow.y,
      direction: arrow.direction,
      status: "idle",
      visualX: arrow.x,
      visualY: arrow.y,
    }));

    this._rebuildGrid();
    this.moves = 0;
    this.history = [];
    this.selectedArrowId = this.arrows[0]?.id ?? null;
    this.activeAction = null;
    this.setState(GameState.PLAYING);
    this.queueEvent({ type: "levelStart", levelId: this.level.id });
  }

  pause() {
    if (this.state === GameState.PLAYING && !this.activeAction) {
      this.setState(GameState.PAUSED);
    }
  }

  resume() {
    if (this.state === GameState.PAUSED) {
      this.setState(GameState.PLAYING);
    }
  }

  resetLevel() {
    if (!this.level) return;
    this.startLevel(this.level.id);
    this.queueEvent({ type: "reset" });
  }

  clearTemporaryEffects() {
    this.activeAction = null;
    for (const arrow of this.arrows) {
      if (arrow.status === "moving") arrow.status = "idle";
      arrow.visualX = arrow.x;
      arrow.visualY = arrow.y;
    }
    this.queueEvent({ type: "effectsCleared" });
  }

  canAcceptInput() {
    return this.state === GameState.PLAYING && !this.activeAction;
  }

  // ── core input: tap an arrow ───────────────────────────────────────────────
  activateArrow(arrowId) {
    if (!this.canAcceptInput()) return false;

    const arrow = this.getArrow(arrowId);
    if (!arrow || arrow.status !== "idle") return false;

    // ── path check ────────────────────────────────────────────────────────
    const clear = this._isPathClear(arrow);

    this.history.push(this._createSnapshot());
    this.moves += 1;
    this.selectedArrowId = arrow.id;
    arrow.status = "moving";

    if (!clear) {
      // ── wiggle (blocked) ──────────────────────────────────────────────
      this.activeAction = {
        type: "wiggle",
        arrowId: arrow.id,
        elapsed: 0,
        duration: this.reducedMotion ? 0.05 : 0.38,
        fromX: arrow.x,
        fromY: arrow.y,
      };
      this.queueEvent({ type: "move", moves: this.moves });
      this.queueEvent({ type: "collision", arrowId: arrow.id });
      return true;
    }

    // ── slide off-grid (clear) ────────────────────────────────────────────
    const exit = this._getExitTarget(arrow);
    this.activeAction = {
      type: "escape",
      arrowId: arrow.id,
      elapsed: 0,
      duration: this.reducedMotion ? 0.05 : 0.52,
      fromX: arrow.x,
      fromY: arrow.y,
      toX: exit.x,
      toY: exit.y,
    };

    // Remove from occupancy grid immediately so other arrows see a clear path
    this._gridRemove(arrow);

    this.queueEvent({ type: "move", moves: this.moves });
    return true;
  }

  // ── animation update ───────────────────────────────────────────────────────
  update(dt) {
    if (!this.activeAction) return;

    const action = this.activeAction;
    const arrow = this.getArrow(action.arrowId);
    if (!arrow) {
      this.activeAction = null;
      return;
    }

    action.elapsed += dt;
    const t = Math.min(action.elapsed / action.duration, 1);

    // ── escape animation ──────────────────────────────────────────────────
    if (action.type === "escape") {
      const eased = easeOutCubic(t);
      arrow.visualX = action.fromX + (action.toX - action.fromX) * eased;
      arrow.visualY = action.fromY + (action.toY - action.fromY) * eased;

      if (t >= 1) {
        // Fire particle burst at final visual position (still in world coords)
        this.queueEvent({
          type: "escape",
          arrowId: arrow.id,
          x: arrow.visualX,
          y: arrow.visualY,
        });

        // Permanently remove from the arrows array
        this.arrows = this.arrows.filter((a) => a.id !== arrow.id);
        this.activeAction = null;

        // Select next remaining arrow
        this.selectedArrowId = this.arrows[0]?.id ?? null;

        // Check win condition
        setTimeout(() => this.checkVictory(), 40);
      }
      return;
    }

    // ── wiggle animation ──────────────────────────────────────────────────
    if (action.type === "wiggle") {
      const direction = DIRECTIONS[arrow.direction];
      // Decaying sinusoidal nudge in the arrow's direction
      const amplitude = 0.22 * (1 - t);
      const offset = Math.sin(t * Math.PI * 5) * amplitude;
      arrow.visualX = action.fromX + direction.dx * offset;
      arrow.visualY = action.fromY + direction.dy * offset;

      if (t >= 1) {
        arrow.status = "idle";
        arrow.visualX = action.fromX;
        arrow.visualY = action.fromY;
        this.activeAction = null;
      }
    }
  }

  // ── undo ───────────────────────────────────────────────────────────────────
  undo() {
    if (
      (this.state !== GameState.PLAYING && this.state !== GameState.VICTORY) ||
      this.activeAction ||
      this.history.length === 0
    ) {
      return false;
    }
    const snapshot = this.history.pop();
    this._restoreSnapshot(snapshot);
    this.setState(GameState.PLAYING);
    this.queueEvent({ type: "undo", moves: this.moves });
    return true;
  }

  // ── victory ────────────────────────────────────────────────────────────────
  checkVictory() {
    if (this.arrows.length !== 0) return;

    const stars = this._calculateStars();
    const nextLevelId = this.levelManager.getNextLevelId(this.level.id);
    this.saveManager.completeLevel(this.level.id, this.moves, stars, nextLevelId);
    this.setState(GameState.VICTORY);
    this.queueEvent({
      type: "victory",
      levelId: this.level.id,
      moves: this.moves,
      stars,
      nextLevelId,
    });
  }

  // ── selection helpers ──────────────────────────────────────────────────────
  selectArrow(arrowId) {
    const arrow = this.getArrow(arrowId);
    if (arrow) {
      this.selectedArrowId = arrow.id;
      this.queueEvent({ type: "selection", arrowId: arrow.id });
      return true;
    }
    return false;
  }

  selectByDirection(directionKey) {
    const direction = DIRECTIONS[directionKey];
    if (!direction || this.arrows.length === 0) return false;

    const current = this.getArrow(this.selectedArrowId) ?? this.arrows[0];
    let best = null;
    let bestScore = -Infinity;

    for (const candidate of this.arrows) {
      if (candidate.id === current.id) continue;
      const dx = candidate.x - current.x;
      const dy = candidate.y - current.y;
      const forward = direction.dx !== 0 ? dx * direction.dx : dy * direction.dy;
      if (forward <= 0) continue;
      const lateral = Math.abs(direction.dx !== 0 ? dy : dx);
      const score = forward * 100 - lateral * 10;
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    return this.selectArrow((best ?? this.arrows[0]).id);
  }

  getArrow(arrowId) {
    return this.arrows.find((a) => a.id === arrowId) ?? null;
  }

  // ── private helpers ────────────────────────────────────────────────────────

  /**
   * isPathClear — steps cell-by-cell in the arrow's direction.
   * Returns true if every cell between the arrow and the grid edge is empty.
   * Returns false if any occupied cell is encountered first.
   *
   * This is the canonical "Tap-Away" path check.
   */
  _isPathClear(arrow) {
    const dir = DIRECTIONS[arrow.direction];
    if (!dir) return false;

    const { cols, rows } = this.level.grid;
    let cx = arrow.x + dir.dx;
    let cy = arrow.y + dir.dy;

    while (cx >= 0 && cy >= 0 && cx < cols && cy < rows) {
      if (this._grid.has(`${cx},${cy}`)) {
        return false; // another arrow occupies this cell
      }
      cx += dir.dx;
      cy += dir.dy;
    }
    return true; // reached the boundary without hitting anything
  }

  /**
   * Compute the off-screen target position for a sliding arrow.
   * The target is placed 1.8 cells beyond the grid edge so the arrow
   * visually exits the board fully before being removed.
   */
  _getExitTarget(arrow) {
    const { cols, rows } = this.level.grid;
    const pad = 1.8;
    switch (arrow.direction) {
      case "U": return { x: arrow.x, y: -pad };
      case "D": return { x: arrow.x, y: rows - 1 + pad };
      case "L": return { x: -pad,    y: arrow.y };
      case "R":
      default:  return { x: cols - 1 + pad, y: arrow.y };
    }
  }

  // ── occupancy grid bookkeeping ─────────────────────────────────────────────

  _rebuildGrid() {
    this._grid.clear();
    for (const arrow of this.arrows) {
      this._grid.set(`${arrow.x},${arrow.y}`, arrow.id);
    }
  }

  _gridRemove(arrow) {
    this._grid.delete(`${arrow.x},${arrow.y}`);
  }

  // ── snapshot / restore for undo ────────────────────────────────────────────

  _createSnapshot() {
    return {
      moves: this.moves,
      selectedArrowId: this.selectedArrowId,
      // Deep-clone the entire arrows array so removed arrows can be restored
      arrows: this.arrows.map((a) => ({ ...a })),
    };
  }

  _restoreSnapshot(snapshot) {
    this.moves = snapshot.moves;
    this.selectedArrowId = snapshot.selectedArrowId;
    // Fully replace the arrows array from the snapshot
    this.arrows = snapshot.arrows.map((a) => ({ ...a }));
    this._rebuildGrid();
    this.activeAction = null;
  }

  _calculateStars() {
    const optimal = Math.max(1, this.level?.optimalMoves ?? 1);
    if (this.moves <= optimal)                       return 3;
    if (this.moves <= Math.ceil(optimal * 1.35))     return 2;
    return 1;
  }

  // ── event bus ──────────────────────────────────────────────────────────────
  queueEvent(event) {
    this.events.push(event);
  }

  drainEvents() {
    const events = this.events;
    this.events = [];
    return events;
  }
}
