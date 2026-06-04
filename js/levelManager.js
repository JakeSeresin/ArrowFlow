export const DIRECTIONS = Object.freeze({
  U: Object.freeze({ dx: 0, dy: -1, label: "Up" }),
  D: Object.freeze({ dx: 0, dy: 1, label: "Down" }),
  L: Object.freeze({ dx: -1, dy: 0, label: "Left" }),
  R: Object.freeze({ dx: 1, dy: 0, label: "Right" }),
});

export class LevelGenerator {
  constructor() {
    this.seed = 42;
  }

  generateLevel(levelId) {
    let tier, arrowCount, gridSize, complexity;

    if (levelId <= 15) {
      tier = "Early";
      arrowCount = Math.floor(3 + ((levelId - 1) * (6 - 3)) / 14);
      gridSize = levelId <= 8 ? 4 : 5;
      complexity = "low";
    } else if (levelId <= 50) {
      tier = "Intermediate";
      arrowCount = Math.floor(8 + ((levelId - 16) * (15 - 8)) / 34);
      gridSize = 6;
      complexity = "medium";
    } else if (levelId <= 100) {
      tier = "Hard";
      arrowCount = Math.floor(20 + ((levelId - 51) * (40 - 20)) / 49);
      gridSize = 8;
      complexity = "high";
    } else {
      tier = "Master";
      arrowCount = Math.floor(50 + Math.min(100, (levelId - 101) * 0.5));
      gridSize = Math.min(12, 8 + Math.floor((levelId - 100) / 25));
      complexity = "nightmare";
    }

    const maxArrows = Math.floor(gridSize * gridSize * 0.75);
    arrowCount = Math.min(arrowCount, maxArrows);

    const arrows = this.generateValidArrows(arrowCount, gridSize, levelId, complexity);
    const optimalMoves = this.calculateOptimalMoves(arrowCount, complexity);

    return {
      id: levelId,
      name: this.generateLevelName(tier, levelId),
      difficulty: tier,
      grid: { cols: gridSize, rows: gridSize },
      optimalMoves: optimalMoves,
      arrows: arrows,
    };
  }

  generateValidArrows(count, gridSize, levelId, complexity) {
    const arrows = [];
    const usedPositions = new Set();
    const directions = ["U", "D", "L", "R"];
    const rng = this.seededRandom(levelId);

    for (let i = 0; i < count; i++) {
      let attempts = 0;
      let placed = false;

      while (!placed && attempts < 50) {
        const x = Math.floor(rng() * gridSize);
        const y = Math.floor(rng() * gridSize);
        const posKey = `${x},${y}`;

        if (!usedPositions.has(posKey)) {
          let direction = directions[Math.floor(rng() * directions.length)];

          if (complexity === "high" || complexity === "nightmare") {
            const distToEdge = Math.min(x, y, gridSize - 1 - x, gridSize - 1 - y);
            if (distToEdge < 1 && rng() < 0.6) {
              if (x === 0) direction = "R";
              if (x === gridSize - 1) direction = "L";
              if (y === 0) direction = "D";
              if (y === gridSize - 1) direction = "U";
            }
          }

          arrows.push({
            id: `${levelId}_${i}_${Date.now()}_${Math.random()}`,
            x: x,
            y: y,
            direction: direction,
            status: "idle",
            originalX: x,
            originalY: y,
            visualX: x,
            visualY: y,
          });

          usedPositions.add(posKey);
          placed = true;
        }
        attempts++;
      }

      if (!placed) {
        for (let y = 0; y < gridSize && !placed; y++) {
          for (let x = 0; x < gridSize && !placed; x++) {
            const fallbackKey = `${x},${y}`;
            if (!usedPositions.has(fallbackKey)) {
              arrows.push({
                id: `${levelId}_${i}_fallback`,
                x: x,
                y: y,
                direction: "R",
                status: "idle",
                originalX: x,
                originalY: y,
                visualX: x,
                visualY: y,
              });
              usedPositions.add(fallbackKey);
              placed = true;
            }
          }
        }
      }
    }

    if (complexity === "nightmare") {
      arrows.forEach((arrow, idx) => {
        arrow.isBottleneck = idx === Math.floor(arrows.length * 0.3);
      });
    }

    return arrows;
  }

  calculateOptimalMoves(arrowCount, complexity) {
    switch (complexity) {
      case "low":
        return Math.max(1, Math.floor(arrowCount * 0.7));
      case "medium":
        return Math.max(2, Math.floor(arrowCount * 0.65));
      case "high":
        return Math.max(3, Math.floor(arrowCount * 0.55));
      case "nightmare":
        return Math.max(5, Math.floor(arrowCount * 0.45));
      default:
        return arrowCount;
    }
  }

  generateLevelName(tier, levelId) {
    const earlyNames = ["Flow", "Stream", "Ripple", "Pulse", "Spark", "Glow", "Shine"];
    const midNames = ["Current", "Crossroads", "Spiral", "Echo", "Prism", "Phantom"];
    const hardNames = ["Labyrinth", "Chaos", "Vortex", "Abyss", "Fracture", "Oblivion"];
    const masterNames = ["Zenith", "Infinity", "Ethereal", "Transcend", "Apotheosis"];

    let namePool;
    if (levelId <= 15) namePool = earlyNames;
    else if (levelId <= 50) namePool = midNames;
    else if (levelId <= 100) namePool = hardNames;
    else namePool = masterNames;

    const name = namePool[(levelId - 1) % namePool.length];
    return `${name} ${levelId}`;
  }

  seededRandom(seed) {
    let state = seed;
    return function () {
      state = (state * 9301 + 49297) % 233280;
      return state / 233280;
    };
  }
}

export class LevelManager {
  constructor() {
    this.generator = new LevelGenerator();
    this.cache = new Map();
    this.saveManager = null;
  }

  setSaveManager(saveManager) {
    this.saveManager = saveManager;
  }

  getLevel(levelId) {
    const id = Number(levelId);
    if (this.cache.has(id)) {
      return structuredClone(this.cache.get(id));
    }

    const generated = this.generator.generateLevel(id);
    this.cache.set(id, generated);
    return structuredClone(generated);
  }

  getAllLevels() {
    // If we have save manager, only generate up to max unlocked + 10
    if (this.saveManager && this.saveManager.data?.unlockedLevels) {
      const maxUnlocked = Math.max(...this.saveManager.data.unlockedLevels, 1);
      const maxToGenerate = Math.min(200, maxUnlocked + 10);
      const levels = [];
      for (let i = 1; i <= maxToGenerate; i++) {
        levels.push(this.getLevel(i));
      }
      return levels;
    }
    // Fallback: generate all 200 levels
    const levels = [];
    for (let i = 1; i <= 200; i++) {
      levels.push(this.getLevel(i));
    }
    return levels;
  }

  getNextLevelId(levelId) {
    const next = Number(levelId) + 1;
    return next <= 200 ? next : null;
  }

  hasLevel(levelId) {
    return levelId >= 1 && levelId <= 200;
  }
}
