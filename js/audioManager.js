export class AudioManager {
  constructor(saveManager) {
    this.saveManager = saveManager;
    this.enabled = Boolean(saveManager.getSetting("soundEnabled"));
    this.sounds = new Map();
    this.audioContext = null;
  }

  load() {
    const entries = [
      ["tap", "./assets/audio/tap.wav"],
      ["clear", "./assets/audio/clear.wav"],
      ["blocked", "./assets/audio/blocked.wav"],
      ["victory", "./assets/audio/victory.wav"],
    ];

    for (const [key, url] of entries) {
      const audio = new Audio(url);
      audio.preload = "auto";
      this.sounds.set(key, audio);
    }
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.saveManager.setSetting("soundEnabled", this.enabled);
  }

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  play(name) {
    if (!this.enabled) {
      return;
    }

    const audio = this.sounds.get(name);
    if (!audio) {
      this.playFallback(name);
      return;
    }

    try {
      const instance = audio.cloneNode();
      instance.volume = name === "victory" ? 0.45 : 0.28;
      void instance.play();
    } catch {
      this.playFallback(name);
    }
  }

  playFallback(name) {
    try {
      this.audioContext ??= new AudioContext();
      const osc = this.audioContext.createOscillator();
      const gain = this.audioContext.createGain();
      const now = this.audioContext.currentTime;
      const frequency = { tap: 420, clear: 720, blocked: 140, victory: 880 }[name] ?? 360;
      osc.frequency.setValueAtTime(frequency, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(gain).connect(this.audioContext.destination);
      osc.start(now);
      osc.stop(now + 0.18);
    } catch {
      // Audio is optional feedback and should not affect input responsiveness.
    }
  }
}
