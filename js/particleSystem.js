export class ParticleSystem {
  constructor(maxParticles = 180) {
    this.pool = Array.from({ length: maxParticles }, () => this.createParticle());
    this.active = [];
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  }

  createParticle() {
    return {
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 0,
      size: 0,
      color: "#6fffc1",
    };
  }

  acquire() {
    return this.pool.pop() ?? null;
  }

  release(particle) {
    particle.active = false;
    this.pool.push(particle);
  }

  emitBurst(x, y, options = {}) {
    if (this.reducedMotion) {
      return;
    }

    const count = Math.min(options.count ?? 18, this.pool.length);
    const palette = options.palette ?? ["#2dd7ff", "#6fffc1", "#8d63ff"];

    for (let i = 0; i < count; i += 1) {
      const particle = this.acquire();
      if (!particle) {
        return;
      }
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.35;
      const speed = 80 + Math.random() * 150;
      particle.active = true;
      particle.x = x;
      particle.y = y;
      particle.vx = Math.cos(angle) * speed;
      particle.vy = Math.sin(angle) * speed;
      particle.life = 0;
      particle.maxLife = 0.42 + Math.random() * 0.28;
      particle.size = 2 + Math.random() * 4;
      particle.color = palette[i % palette.length];
      this.active.push(particle);
    }
  }

  clear() {
    while (this.active.length) {
      this.release(this.active.pop());
    }
  }

  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i -= 1) {
      const particle = this.active[i];
      particle.life += dt;
      if (particle.life >= particle.maxLife) {
        this.active.splice(i, 1);
        this.release(particle);
        continue;
      }
      particle.vx *= 0.985;
      particle.vy = particle.vy * 0.985 + 95 * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
    }
  }

  render(ctx) {
    for (const particle of this.active) {
      const alpha = 1 - particle.life / particle.maxLife;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size * alpha, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
