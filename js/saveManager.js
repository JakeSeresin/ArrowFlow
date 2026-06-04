const STORAGE_KEY = "arrowflow.save.v1";

const DEFAULT_SAVE = Object.freeze({
  unlockedLevels: [1],
  completedLevels: {},
  bestMoves: {},
  bestStars: {},
  settings: {
    soundEnabled: true,
    selectedLevel: 1,
  },
});

export class SaveManager {
  constructor(storage = window.localStorage) {
    this.storage = storage;
    this.data = this.load();
  }

  load() {
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) {
        return structuredClone(DEFAULT_SAVE);
      }
      return this.normalize(JSON.parse(raw));
    } catch {
      return structuredClone(DEFAULT_SAVE);
    }
  }

  normalize(data) {
    return {
      unlockedLevels: Array.isArray(data?.unlockedLevels) ? data.unlockedLevels : [1],
      completedLevels: data?.completedLevels && typeof data.completedLevels === "object" ? data.completedLevels : {},
      bestMoves: data?.bestMoves && typeof data.bestMoves === "object" ? data.bestMoves : {},
      bestStars: data?.bestStars && typeof data.bestStars === "object" ? data.bestStars : {},
      settings: {
        ...DEFAULT_SAVE.settings,
        ...(data?.settings && typeof data.settings === "object" ? data.settings : {}),
      },
    };
  }

  persist() {
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // Progress saving should never break gameplay if storage is unavailable.
    }
  }

  isUnlocked(levelId) {
    return this.data.unlockedLevels.includes(Number(levelId));
  }

  unlockLevel(levelId) {
    const id = Number(levelId);
    if (!this.data.unlockedLevels.includes(id)) {
      this.data.unlockedLevels.push(id);
      this.data.unlockedLevels.sort((a, b) => a - b);
      this.persist();
    }
  }

  completeLevel(levelId, moves, stars, nextLevelId = null) {
    const key = String(levelId);
    this.data.completedLevels[key] = true;
    if (!this.data.bestMoves[key] || moves < this.data.bestMoves[key]) {
      this.data.bestMoves[key] = moves;
    }
    if (!this.data.bestStars[key] || stars > this.data.bestStars[key]) {
      this.data.bestStars[key] = stars;
    }
    if (nextLevelId) {
      this.unlockLevel(nextLevelId);
    }
    this.persist();
  }

  getBestMoves(levelId) {
    return this.data.bestMoves[String(levelId)] ?? null;
  }

  getBestStars(levelId) {
    return this.data.bestStars[String(levelId)] ?? 0;
  }

  getSetting(key) {
    return this.data.settings[key];
  }

  setSetting(key, value) {
    this.data.settings[key] = value;
    this.persist();
  }
}
