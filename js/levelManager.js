/**
 * levelManager.js — Shape-based level generator
 *
 * Each level uses a shape mask (a 2D boolean grid) to determine which cells
 * can contain arrows. The arrows are placed only inside the shape, so the
 * board silhouette forms a recognizable figure: arrow up, diamond, star, etc.
 *
 * Shape masks are defined as functions that return true for cells that belong
 * to the shape, given (col, row, cols, rows).
 */

export const DIRECTIONS = Object.freeze({
  U: Object.freeze({ dx: 0, dy: -1, label: "Up" }),
  D: Object.freeze({ dx: 0, dy:  1, label: "Down" }),
  L: Object.freeze({ dx: -1, dy: 0, label: "Left" }),
  R: Object.freeze({ dx:  1, dy: 0, label: "Right" }),
});

// ── Shape mask library ─────────────────────────────────────────────────────
// Each mask(col, row, cols, rows) → boolean

const SHAPES = [
  {
    name: "Arrow Up",
    mask(c, r, cols, rows) {
      const cx = (cols - 1) / 2;
      const mid = Math.floor(rows * 0.45);
      // Triangle head
      if (r < mid) return Math.abs(c - cx) <= r * (cx / (mid - 1) || 1);
      // Rectangle tail (center third)
      const tailW = Math.max(1, Math.floor(cols / 3));
      return c >= Math.floor(cx - tailW / 2) && c <= Math.floor(cx + tailW / 2);
    },
  },
  {
    name: "Diamond",
    mask(c, r, cols, rows) {
      const cx = (cols - 1) / 2;
      const cy = (rows - 1) / 2;
      return Math.abs(c - cx) / (cx + 0.5) + Math.abs(r - cy) / (cy + 0.5) <= 1;
    },
  },
  {
    name: "Heart",
    mask(c, r, cols, rows) {
      // Normalise to [-1,1]
      const x = (c / (cols - 1)) * 2 - 1;
      const y = (r / (rows - 1)) * 2 - 1;
      // Classic heart equation: (x²+y²-1)³ ≤ x²·y³
      const v = Math.pow(x * x + y * y - 1, 3) - x * x * y * y * y;
      return v <= 0 && y < 0.85;
    },
  },
  {
    name: "Star",
    mask(c, r, cols, rows) {
      const cx = (cols - 1) / 2;
      const cy = (rows - 1) / 2;
      const angle = Math.atan2(r - cy, c - cx);
      const dist = Math.hypot(c - cx, r - cy);
      const outerR = Math.min(cx, cy) * 0.95;
      const innerR = outerR * 0.45;
      const points = 5;
      const starR = innerR + (outerR - innerR) *
        (0.5 + 0.5 * Math.cos(points * (angle - Math.PI / 2)));
      return dist <= starR + 0.6;
    },
  },
  {
    name: "Circle",
    mask(c, r, cols, rows) {
      const cx = (cols - 1) / 2;
      const cy = (rows - 1) / 2;
      const rx = cols / 2 - 0.5;
      const ry = rows / 2 - 0.5;
      return (c - cx) ** 2 / (rx ** 2) + (r - cy) ** 2 / (ry ** 2) <= 1;
    },
  },
  {
    name: "Arrow Right",
    mask(c, r, cols, rows) {
      const cy = (rows - 1) / 2;
      const mid = Math.floor(cols * 0.55);
      if (c >= mid) return Math.abs(r - cy) <= (cols - 1 - c) * (cy / (cols - 1 - mid || 1));
      const tailH = Math.max(1, Math.floor(rows / 3));
      return r >= Math.floor(cy - tailH / 2) && r <= Math.floor(cy + tailH / 2);
    },
  },
  {
    name: "House",
    mask(c, r, cols, rows) {
      const cx = (cols - 1) / 2;
      const roofH = Math.floor(rows * 0.38);
      if (r < roofH) return Math.abs(c - cx) <= (roofH - r - 1) * (cx / (roofH - 1) || 1) + 0.5;
      return true; // rectangle base
    },
  },
  {
    name: "Cross",
    mask(c, r, cols, rows) {
      const cx = Math.floor((cols - 1) / 2);
      const cy = Math.floor((rows - 1) / 2);
      const arm = Math.max(1, Math.floor(Math.min(cols, rows) / 5));
      return Math.abs(c - cx) <= arm || Math.abs(r - cy) <= arm;
    },
  },
  {
    name: "Triangle",
    mask(c, r, cols, rows) {
      const cx = (cols - 1) / 2;
      return Math.abs(c - cx) <= (rows - 1 - r) * (cx / (rows - 1) || 1) + 0.5;
    },
  },
  {
    name: "Hexagon",
    mask(c, r, cols, rows) {
      const cx = (cols - 1) / 2;
      const cy = (rows - 1) / 2;
      const dx = Math.abs(c - cx) / (cols / 2);
      const dy = Math.abs(r - cy) / (rows / 2);
      return dx + dy * 0.6 <= 1;
    },
  },
];

// ── Level → shape assignment ───────────────────────────────────────────────
// Cycle through shapes as levels increase; later levels repeat at larger grids.
function shapeForLevel(levelId) {
  return SHAPES[(levelId - 1) % SHAPES.length];
}

function gridSizeForLevel(levelId) {
  if (levelId <= 5)   return 7;
  if (levelId <= 15)  return 9;
  if (levelId <= 35)  return 11;
  if (levelId <= 70)  return 13;
  if (levelId <= 120) return 15;
  return 17;
}

export class LevelGenerator {
  generateLevel(levelId) {
    const gridSize = gridSizeForLevel(levelId);
    const shape    = shapeForLevel(levelId);

    // Build mask
    const mask = [];
    for (let r = 0; r < gridSize; r++) {
      mask.push([]);
      for (let c = 0; c < gridSize; c++) {
        mask[r].push(shape.mask(c, r, gridSize, gridSize));
      }
    }

    // Count shape cells
    const shapeCells = [];
    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        if (mask[r][c]) shapeCells.push({ x: c, y: r });
      }
    }

    // Arrow density increases with level (50% → 80%)
    const density = Math.min(0.80, 0.50 + (levelId - 1) * 0.003);
    const arrowCount = Math.max(3, Math.round(shapeCells.length * density));

    const arrows = this._placeArrows(arrowCount, shapeCells, levelId, gridSize);
    const optimalMoves = Math.max(1, Math.floor(arrows.length * 0.6));

    return {
      id: levelId,
      name: `${shape.name} ${levelId}`,
      difficulty: this._tier(levelId),
      shapeName: shape.name,
      grid: { cols: gridSize, rows: gridSize },
      mask,
      optimalMoves,
      arrows,
    };
  }

  _tier(id) {
    if (id <= 10)  return "Easy";
    if (id <= 30)  return "Medium";
    if (id <= 70)  return "Hard";
    return "Expert";
  }

  _placeArrows(count, shapeCells, levelId, gridSize) {
    const directions = ["U", "D", "L", "R"];
    const rng = this._seededRandom(levelId * 7 + 13);

    // Shuffle shapeCells
    const cells = [...shapeCells];
    for (let i = cells.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [cells[i], cells[j]] = [cells[j], cells[i]];
    }

    const chosen = cells.slice(0, Math.min(count, cells.length));

    return chosen.map((cell, i) => {
      // Bias direction away from center for more solvable puzzles
      const cx = (gridSize - 1) / 2;
      const cy = (gridSize - 1) / 2;
      const dx = cell.x - cx;
      const dy = cell.y - cy;
      let dir;
      if (rng() < 0.35) {
        // Point outward
        dir = Math.abs(dx) > Math.abs(dy)
          ? (dx > 0 ? "R" : "L")
          : (dy > 0 ? "D" : "U");
      } else {
        dir = directions[Math.floor(rng() * 4)];
      }

      return {
        id: `${levelId}_${i}`,
        x: cell.x,
        y: cell.y,
        direction: dir,
        status: "idle",
        visualX: cell.x,
        visualY: cell.y,
      };
    });
  }

  _seededRandom(seed) {
    let s = seed;
    return () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };
  }
}

export class LevelManager {
  constructor() {
    this.generator = new LevelGenerator();
    this.cache = new Map();
    this.saveManager = null;
  }

  setSaveManager(sm) { this.saveManager = sm; }

  getLevel(levelId) {
    const id = Number(levelId);
    if (this.cache.has(id)) return structuredClone(this.cache.get(id));
    const generated = this.generator.generateLevel(id);
    this.cache.set(id, generated);
    return structuredClone(generated);
  }

  getAllLevels() {
    const max = (() => {
      if (this.saveManager?.data?.unlockedLevels) {
        return Math.min(200, Math.max(...this.saveManager.data.unlockedLevels, 1) + 10);
      }
      return 200;
    })();
    return Array.from({ length: max }, (_, i) => this.getLevel(i + 1));
  }

  getNextLevelId(levelId) {
    const next = Number(levelId) + 1;
    return next <= 200 ? next : null;
  }

  hasLevel(levelId) {
    return levelId >= 1 && levelId <= 200;
  }
}
