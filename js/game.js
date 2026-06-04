import { DIRECTIONS } from "./levelManager.js";

export const GameState = Object.freeze({
  LOADING: "loading",
  MAIN_MENU: "mainMenu",
  PLAYING: "playing",
  PAUSED: "paused",
  VICTORY: "victory",
});

const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export class Game {
  constructor(levelManager, saveManager) {
    this.levelManager = levelManager;
    this.saveManager = saveManager;
    this.state = GameState.LOADING;
    this.level = null;
    this.arrows = [];
    this.moves = 0;
    this.history = [];
    this.selectedArrowId = null;
    this.activeAction = null;
    this.events = [];
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  }

  setState(nextState) {
    if (!Object.values(GameState).includes(nextState)) {
      throw new Error(`Invalid game state: ${nextState}`);
    }
    this.state = nextState;
    this.queueEvent({ type: "state", state: nextState });
  }

  startLevel(levelId) {
    this.level = this.levelManager.getLevel(levelId);
    this.arrows = this.level.arrows.map((arrow) => ({
      ...arrow,
      originalX: arrow.x,
      originalY: arrow.y,
      visualX: arrow.x,
      visualY: arrow.y,
      status: arrow.status ?? "idle",
    }));
    this.moves = 0;
    this.history = [];
    this.selectedArrowId = this.findFirstUnclearedArrow()?.id ?? null;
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
    if (!this.level) {
      return;
    }
    const levelId = this.level.id;
    this.startLevel(levelId);
    this.queueEvent({ type: "reset" });
  }

  clearTemporaryEffects() {
    this.activeAction = null;
    for (const arrow of this.arrows) {
      if (arrow.status === "moving") {
        arrow.status = "idle";
      }
      arrow.visualX = arrow.x;
      arrow.visualY = arrow.y;
    }
    this.queueEvent({ type: "effectsCleared" });
  }

  canAcceptInput() {
    return this.state === GameState.PLAYING && !this.activeAction;
  }

  activateArrow(arrowId) {
    if (!this.canAcceptInput()) {
      return false;
    }

    const arrow = this.getArrow(arrowId);
    if (!arrow || arrow.status !== "idle") {
      return false;
    }

    // NEW: Feedback for unmovable arrows
    if (!this.canArrowMove(arrow)) {
      this.queueEvent({ type: "blocked", arrowId: arrow.id, reason: "no_path" });
      return false;
    }

    this.history.push(this.createSnapshot());
    this.moves += 1;
    this.selectedArrowId = arrow.id;

    const blocker = this.findPathBlocker(arrow);
    arrow.status = "moving";

    if (blocker) {
      this.activeAction = {
        type: "collision",
        arrowId: arrow.id,
        blockerId: blocker.id,
        elapsed: 0,
        duration: this.reducedMotion ? 0.05 : 0.42,
        fromX: arrow.x,
        fromY: arrow.y,
      };
      this.queueEvent({ type: "move", moves: this.moves });
      this.queueEvent({ type: "collision", arrowId: arrow.id, blockerId: blocker.id });
      return true;
    }

    const exit = this.getExitTarget(arrow);
    this.activeAction = {
      type: "escape",
      arrowId: arrow.id,
      elapsed: 0,
      duration: this.reducedMotion ? 0.05 : 0.62,
      fromX: arrow.x,
      fromY: arrow.y,
      toX: exit.x,
      toY: exit.y,
    };
    this.queueEvent({ type: "move", moves: this.moves });
    return true;
  }

  update(dt) {
    if (!this.activeAction) {
      return;
    }

    const action = this.activeAction;
    const arrow = this.getArrow(action.arrowId);
    if (!arrow) {
      this.activeAction = null;
      return;
    }

    action.elapsed += dt;
    const t = Math.min(action.elapsed / action.duration, 1);

    if (action.type === "escape") {
      const eased = easeOutCubic(t);
      arrow.visualX = action.fromX + (action.toX - action.fromX) * eased;
      arrow.visualY = action.fromY + (action.toY - action.fromY) * eased;
      if (t >= 1) {
        arrow.status = "cleared";
        arrow.x = action.toX;
        arrow.y = action.toY;
        this.activeAction = null;
        this.queueEvent({ type: "escape", arrowId: arrow.id, x: arrow.visualX, y: arrow.visualY });
        this.selectedArrowId = this.findFirstUnclearedArrow()?.id ?? null;
        // Delay victory check to let particle effects and animation finish
        setTimeout(() => this.checkVictory(), 50);
      }
      return;
    }

    if (action.type === "collision") {
      const direction = DIRECTIONS[arrow.direction];
      const push = Math.sin(Math.min(t, 1) * Math.PI) * 0.28;
      const jiggle = Math.sin(t * Math.PI * 8) * (1 - t) * 0.08;
      arrow.visualX = action.fromX + direction.dx * push + Math.abs(direction.dy) * jiggle;
      arrow.visualY = action.fromY + direction.dy * push + Math.abs(direction.dx) * jiggle;
      if (t >= 1) {
        arrow.status = "idle";
        arrow.visualX = action.fromX;
        arrow.visualY = action.fromY;
        this.activeAction = null;
      }
    }
  }

  undo() {
    if ((this.state !== GameState.PLAYING && this.state !== GameState.VICTORY) || this.activeAction || this.history.length === 0) {
      return false;
    }
    const snapshot = this.history.pop();
    this.restoreSnapshot(snapshot);
    this.setState(GameState.PLAYING);
    this.queueEvent({ type: "undo", moves: this.moves });
    return true;
  }

  createSnapshot() {
    return {
      moves: this.moves,
      selectedArrowId: this.selectedArrowId,
      arrows: this.arrows.map((arrow) => ({
        id: arrow.id,
        x: arrow.x,
        y: arrow.y,
        visualX: arrow.visualX,
        visualY: arrow.visualY,
        status: arrow.status,
      })),
    };
  }

  restoreSnapshot(snapshot) {
    this.moves = snapshot.moves;
    this.selectedArrowId = snapshot.selectedArrowId;
    for (const savedArrow of snapshot.arrows) {
      const arrow = this.getArrow(savedArrow.id);
      if (!arrow) {
        continue;
      }
      arrow.x = savedArrow.x;
      arrow.y = savedArrow.y;
      arrow.visualX = savedArrow.visualX;
      arrow.visualY = savedArrow.visualY;
      arrow.status = savedArrow.status;
    }
    this.activeAction = null;
  }

  findPathBlocker(arrow) {
    const direction = DIRECTIONS[arrow.direction];
    if (!direction) return null;

    let closestBlocker = null;
    let minDistance = Infinity;

    for (const other of this.arrows) {
      // Skip self and already cleared arrows
      if (other.id === arrow.id || other.status === "cleared") continue;

      const dx = other.x - arrow.x;
      const dy = other.y - arrow.y;

      // Check if other arrow is in the same row/column and in front
      const sameRow = direction.dx !== 0 && dy === 0 && dx * direction.dx > 0;
      const sameCol = direction.dy !== 0 && dx === 0 && dy * direction.dy > 0;

      if (!sameRow && !sameCol) continue;

      const distance = Math.abs(direction.dx !== 0 ? dx : dy);
      if (distance < minDistance) {
        minDistance = distance;
        closestBlocker = other;
      }
    }

    return closestBlocker;
  }

  canArrowMove(arrow) {
    if (arrow.status !== "idle") return false;

    const direction = DIRECTIONS[arrow.direction];
    if (!direction) return false;

    // Check if at edge of grid
    const atEdge =
      (direction.dx === -1 && arrow.x === 0) ||
      (direction.dx === 1 && arrow.x === this.level.grid.cols - 1) ||
      (direction.dy === -1 && arrow.y === 0) ||
      (direction.dy === 1 && arrow.y === this.level.grid.rows - 1);

    if (atEdge) return true;

    // Check for blockers
    const blocker = this.findPathBlocker(arrow);
    return blocker === null;
  }

  getExitTarget(arrow) {
    const { cols, rows } = this.level.grid;
    const padding = 1.5;
    switch (arrow.direction) {
      case "U":
        return { x: arrow.x, y: -padding };
      case "D":
        return { x: arrow.x, y: rows - 1 + padding };
      case "L":
        return { x: -padding, y: arrow.y };
      case "R":
      default:
        return { x: cols - 1 + padding, y: arrow.y };
    }
  }

  checkVictory() {
    if (!this.arrows.every((arrow) => arrow.status === "cleared")) {
      return;
    }

    const stars = this.calculateStars();
    const nextLevelId = this.levelManager.getNextLevelId(this.level.id);
    this.saveManager.completeLevel(this.level.id, this.moves, stars, nextLevelId);
    this.setState(GameState.VICTORY);
    this.queueEvent({ type: "victory", levelId: this.level.id, moves: this.moves, stars, nextLevelId });
  }

  calculateStars() {
    const optimal = Math.max(1, this.level?.optimalMoves ?? this.arrows.length);
    if (this.moves <= optimal) {
      return 3;
    }
    if (this.moves <= Math.ceil(optimal * 1.35)) {
      return 2;
    }
    return 1;
  }

  selectArrow(arrowId) {
    const arrow = this.getArrow(arrowId);
    if (arrow && arrow.status !== "cleared") {
      this.selectedArrowId = arrow.id;
      this.queueEvent({ type: "selection", arrowId: arrow.id });
      return true;
    }
    return false;
  }

  selectByDirection(directionKey) {
    const direction = DIRECTIONS[directionKey];
    if (!direction) return false;

    const candidates = this.arrows.filter((a) => a.status !== "cleared");
    if (candidates.length === 0) return false;

    const current = this.getArrow(this.selectedArrowId) ?? candidates[0];

    let best = null;
    let bestScore = -Infinity;

    for (const candidate of candidates) {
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

    return this.selectArrow((best ?? candidates[0]).id);
  }

  getArrow(arrowId) {
    return this.arrows.find((arrow) => arrow.id === arrowId) ?? null;
  }

  findFirstUnclearedArrow() {
    return this.arrows.find((arrow) => arrow.status !== "cleared") ?? null;
  }

  queueEvent(event) {
    this.events.push(event);
  }

  drainEvents() {
    const events = this.events;
    this.events = [];
    return events;
  }
}
