import { DIRECTIONS } from "./levelManager.js";
import { ParticleSystem } from "./particleSystem.js";

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.metrics = { scale: 1, width: 1, height: 1, boardSize: 1, cell: 1, originX: 0, originY: 0 };
    this.particles = new ParticleSystem();
    this.shake = 0;
    this.victoryPulse = 0;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const scale = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
    this.metrics.scale = scale;
    this.metrics.width = Math.max(1, Math.floor(rect.width * scale));
    this.metrics.height = Math.max(1, Math.floor(rect.height * scale));
    this.canvas.width = this.metrics.width;
    this.canvas.height = this.metrics.height;
  }

  update(dt) {
    this.particles.update(dt);
    this.shake = Math.max(0, this.shake - dt * 3.8);
    this.victoryPulse += dt;
  }

  handleEvents(events, game) {
    for (const event of events) {
      if (event.type === "collision") {
        this.shake = 1;
      }
      if (event.type === "escape") {
        const point = this.gridToPixel(event.x, event.y);
        this.particles.emitBurst(point.x, point.y, { count: 22 });
      }
      if (event.type === "victory") {
        this.shake = 0.6;
        const center = this.gridToPixel((game.level.grid.cols - 1) / 2, (game.level.grid.rows - 1) / 2);
        this.particles.emitBurst(center.x, center.y, { count: 72, palette: ["#6fffc1", "#2dd7ff", "#ffffff"] });
      }
      if (event.type === "reset" || event.type === "effectsCleared" || event.type === "levelStart") {
        this.particles.clear();
        this.shake = 0;
      }
    }
  }

  render(game) {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = "#07090f";
    ctx.fillRect(0, 0, this.metrics.width, this.metrics.height);

    if (!game.level) {
      ctx.restore();
      return;
    }

    this.computeBoardMetrics(game.level.grid);
    const shakeX = this.shake ? (Math.random() - 0.5) * this.shake * 8 * this.metrics.scale : 0;
    const shakeY = this.shake ? (Math.random() - 0.5) * this.shake * 8 * this.metrics.scale : 0;
    ctx.translate(shakeX, shakeY);

    this.drawBoard(ctx, game);
    this.drawArrows(ctx, game);
    this.particles.render(ctx);
    ctx.restore();
  }

  computeBoardMetrics(grid) {
    const margin = 26 * this.metrics.scale;
    const boardSize = Math.min(this.metrics.width, this.metrics.height) - margin * 2;
    const cell = boardSize / Math.max(grid.cols, grid.rows);
    this.metrics.boardSize = cell * Math.max(grid.cols, grid.rows);
    this.metrics.cell = cell;
    this.metrics.originX = (this.metrics.width - cell * grid.cols) / 2;
    this.metrics.originY = (this.metrics.height - cell * grid.rows) / 2;
  }

  drawBoard(ctx, game) {
    const { cols, rows } = game.level.grid;
    const { originX, originY, cell } = this.metrics;
    const width = cols * cell;
    const height = rows * cell;

    const gradient = ctx.createLinearGradient(originX, originY, originX + width, originY + height);
    gradient.addColorStop(0, "#101724");
    gradient.addColorStop(1, "#0c111a");
    ctx.fillStyle = gradient;
    this.roundRect(ctx, originX, originY, width, height, 14 * this.metrics.scale);
    ctx.fill();

    ctx.strokeStyle = "rgba(45, 215, 255, 0.11)";
    ctx.lineWidth = Math.max(1, this.metrics.scale);
    for (let x = 0; x <= cols; x += 1) {
      const px = originX + x * cell;
      ctx.beginPath();
      ctx.moveTo(px, originY);
      ctx.lineTo(px, originY + height);
      ctx.stroke();
    }
    for (let y = 0; y <= rows; y += 1) {
      const py = originY + y * cell;
      ctx.beginPath();
      ctx.moveTo(originX, py);
      ctx.lineTo(originX + width, py);
      ctx.stroke();
    }

    ctx.strokeStyle = "rgba(111, 255, 193, 0.22)";
    ctx.lineWidth = 2 * this.metrics.scale;
    this.roundRect(ctx, originX, originY, width, height, 14 * this.metrics.scale);
    ctx.stroke();
  }

  drawArrows(ctx, game) {
    const ordered = [...game.arrows].sort((a, b) => (a.status === "cleared") - (b.status === "cleared"));
    for (const arrow of ordered) {
      if (arrow.status === "cleared") {
        continue;
      }
      this.drawArrow(ctx, arrow, arrow.id === game.selectedArrowId);
    }
  }

  drawArrow(ctx, arrow, selected) {
    const point = this.gridToPixel(arrow.visualX, arrow.visualY);
    const size = this.metrics.cell * 0.68;
    const direction = DIRECTIONS[arrow.direction] ?? DIRECTIONS.R;
    const angle = Math.atan2(direction.dy, direction.dx);
    const moving = arrow.status === "moving";

    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.rotate(angle);

    if (selected) {
      ctx.strokeStyle = "rgba(111, 255, 193, 0.9)";
      ctx.lineWidth = 3 * this.metrics.scale;
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.72, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.shadowColor = moving ? "rgba(45, 215, 255, 0.55)" : "rgba(45, 215, 255, 0.32)";
    ctx.shadowBlur = moving ? 18 * this.metrics.scale : 11 * this.metrics.scale;
    ctx.fillStyle = moving ? "#6fffc1" : "#2dd7ff";
    ctx.strokeStyle = "#dffaff";
    ctx.lineWidth = 2 * this.metrics.scale;

    const w = size;
    const h = size * 0.58;
    ctx.beginPath();
    ctx.moveTo(w * 0.48, 0);
    ctx.lineTo(w * 0.05, -h * 0.5);
    ctx.lineTo(w * 0.05, -h * 0.22);
    ctx.lineTo(-w * 0.46, -h * 0.22);
    ctx.lineTo(-w * 0.46, h * 0.22);
    ctx.lineTo(w * 0.05, h * 0.22);
    ctx.lineTo(w * 0.05, h * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(7, 9, 15, 0.28)";
    ctx.beginPath();
    ctx.arc(-w * 0.1, 0, size * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  gridToPixel(x, y) {
    return {
      x: this.metrics.originX + (x + 0.5) * this.metrics.cell,
      y: this.metrics.originY + (y + 0.5) * this.metrics.cell,
    };
  }

  pixelToGrid(clientX, clientY, grid) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (clientX - rect.left) * this.metrics.scale;
    const y = (clientY - rect.top) * this.metrics.scale;
    const gx = Math.floor((x - this.metrics.originX) / this.metrics.cell);
    const gy = Math.floor((y - this.metrics.originY) / this.metrics.cell);
    if (gx < 0 || gy < 0 || gx >= grid.cols || gy >= grid.rows) {
      return null;
    }
    return { x: gx, y: gy };
  }

  hitTest(clientX, clientY, game) {
    if (!game.level) {
      return null;
    }

    const rect = this.canvas.getBoundingClientRect();
    const x = (clientX - rect.left) * this.metrics.scale;
    const y = (clientY - rect.top) * this.metrics.scale;
    const hitRadius = this.metrics.cell * 0.5;

    for (let i = game.arrows.length - 1; i >= 0; i -= 1) {
      const arrow = game.arrows[i];
      if (arrow.status === "cleared") {
        continue;
      }
      const point = this.gridToPixel(arrow.visualX, arrow.visualY);
      if (Math.hypot(point.x - x, point.y - y) <= hitRadius) {
        return arrow;
      }
    }
    return null;
  }

  roundRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }
}
