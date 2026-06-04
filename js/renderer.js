/**
 * renderer.js — Shape-silhouette style renderer
 *
 * Visual design: clean white/light background, black outlined arrows,
 * shape silhouette drawn as light grey background cells, active cells
 * as white cards. Inspired by the puzzle image in the reference screenshot.
 *
 * Key differences from previous version:
 *  - Light theme: white canvas background, dark ink arrows.
 *  - Shape mask: grey cells for cells inside the shape but empty, nothing
 *    outside the shape (board background visible).
 *  - Arrow art: clean outlined triangular arrow, no glow.
 *  - Hearts drawn on canvas HUD.
 *  - Cleared arrows are removed from game.arrows; no status check needed.
 *  - Wiggle (blocked) gives a red flash instead of screen shake.
 */

import { DIRECTIONS } from "./levelManager.js";
import { ParticleSystem } from "./particleSystem.js";

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.metrics = { scale: 1, width: 1, height: 1, cell: 1, originX: 0, originY: 0 };
    this.particles = new ParticleSystem();

    // Flash state for heart-loss
    this.flashRed   = 0;   // 0→1 decay
    this.victoryPulse = 0;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const scale = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
    this.metrics.scale  = scale;
    this.metrics.width  = Math.max(1, Math.floor(rect.width  * scale));
    this.metrics.height = Math.max(1, Math.floor(rect.height * scale));
    this.canvas.width  = this.metrics.width;
    this.canvas.height = this.metrics.height;
  }

  update(dt) {
    this.particles.update(dt);
    this.flashRed     = Math.max(0, this.flashRed - dt * 4);
    this.victoryPulse += dt;
  }

  handleEvents(events, game) {
    for (const ev of events) {
      if (ev.type === "heartLost") {
        this.flashRed = 1;
      }
      if (ev.type === "escape") {
        // Small pop burst — ink-coloured particles
        const pt = this.gridToPixel(ev.x, ev.y);
        this.particles.emitBurst(pt.x, pt.y, {
          count: 12,
          palette: ["#111111", "#444444", "#888888", "#bbbbbb"],
        });
      }
      if (ev.type === "victory") {
        const cx = (game.level.grid.cols - 1) / 2;
        const cy = (game.level.grid.rows - 1) / 2;
        const pt = this.gridToPixel(cx, cy);
        this.particles.emitBurst(pt.x, pt.y, {
          count: 60,
          palette: ["#111111", "#555", "#999", "#ccc", "#fff"],
        });
      }
      if (ev.type === "reset" || ev.type === "effectsCleared" || ev.type === "levelStart") {
        this.particles.clear();
        this.flashRed = 0;
      }
    }
  }

  render(game) {
    const ctx = this.ctx;
    ctx.save();

    // ── Background ───────────────────────────────────────────────────────
    ctx.fillStyle = "#f4f1ec"; // warm off-white, like paper
    ctx.fillRect(0, 0, this.metrics.width, this.metrics.height);

    // Red flash overlay on heart loss
    if (this.flashRed > 0) {
      ctx.fillStyle = `rgba(220,50,50,${this.flashRed * 0.18})`;
      ctx.fillRect(0, 0, this.metrics.width, this.metrics.height);
    }

    if (!game.level) { ctx.restore(); return; }

    this.computeBoardMetrics(game.level.grid);
    this.drawBoard(ctx, game);
    this.drawArrows(ctx, game);
    this.particles.render(ctx);
    ctx.restore();
  }

  computeBoardMetrics(grid) {
    const margin = 18 * this.metrics.scale;
    const avail  = Math.min(this.metrics.width, this.metrics.height) - margin * 2;
    const cell   = avail / Math.max(grid.cols, grid.rows);
    this.metrics.cell    = cell;
    this.metrics.originX = (this.metrics.width  - cell * grid.cols) / 2;
    this.metrics.originY = (this.metrics.height - cell * grid.rows) / 2;
  }

  drawBoard(ctx, game) {
    const { cols, rows } = game.level.grid;
    const { originX, originY, cell } = this.metrics;
    const mask = game.level.mask;

    // Occupied set for quick lookup (arrows still on board)
    const occupied = new Set(game.arrows.map((a) => `${a.x},${a.y}`));

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!mask || !mask[r] || !mask[r][c]) continue; // outside shape

        const px = originX + c * cell;
        const py = originY + r * cell;
        const pad = cell * 0.06;
        const radius = cell * 0.14;

        if (occupied.has(`${c},${r}`)) {
          // Cell with an arrow: white card
          ctx.fillStyle = "#ffffff";
          ctx.shadowColor = "rgba(0,0,0,0.12)";
          ctx.shadowBlur  = 4 * this.metrics.scale;
          this._roundRect(ctx, px + pad, py + pad, cell - pad * 2, cell - pad * 2, radius);
          ctx.fill();
          ctx.shadowBlur = 0;

          // Subtle border
          ctx.strokeStyle = "rgba(0,0,0,0.08)";
          ctx.lineWidth   = this.metrics.scale;
          ctx.stroke();
        } else {
          // Empty cell inside shape: light grey placeholder
          ctx.fillStyle = "rgba(0,0,0,0.055)";
          this._roundRect(ctx, px + pad, py + pad, cell - pad * 2, cell - pad * 2, radius);
          ctx.fill();
        }
      }
    }
  }

  drawArrows(ctx, game) {
    // Draw unselected first, then selected on top
    const unsorted = game.arrows.slice();
    unsorted.sort((a, b) => (a.id === game.selectedArrowId ? 1 : 0) - (b.id === game.selectedArrowId ? 1 : 0));
    for (const arrow of unsorted) {
      this.drawArrow(ctx, arrow, arrow.id === game.selectedArrowId);
    }
  }

  drawArrow(ctx, arrow, selected) {
    const pt  = this.gridToPixel(arrow.visualX, arrow.visualY);
    const dir = DIRECTIONS[arrow.direction] ?? DIRECTIONS.R;
    const ang = Math.atan2(dir.dy, dir.dx);
    const s   = this.metrics.cell * 0.52; // arrow size
    const moving = arrow.status === "moving";

    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.rotate(ang);

    // Selection highlight ring
    if (selected) {
      ctx.strokeStyle = "rgba(0,0,0,0.22)";
      ctx.lineWidth   = 2.5 * this.metrics.scale;
      ctx.setLineDash([3 * this.metrics.scale, 3 * this.metrics.scale]);
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.82, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Arrow body: thick black outline, white fill (clean ink look)
    const lw  = this.metrics.cell * 0.07;
    const W   = s;          // total width (pointing right)
    const H   = s * 0.48;   // body height
    const hw  = H * 0.5;

    // Head (triangle tip)
    const hx  = W * 0.45;   // tip x
    const sx  = -W * 0.10;  // where shaft meets head
    const shy = H * 0.30;   // shaft half-height

    ctx.beginPath();
    ctx.moveTo(hx, 0);                // tip
    ctx.lineTo(sx, -hw);             // head top-left
    ctx.lineTo(sx, -shy);            // shoulder in
    ctx.lineTo(-W * 0.46, -shy);     // shaft left top
    ctx.lineTo(-W * 0.46, shy);      // shaft left bottom
    ctx.lineTo(sx, shy);             // shoulder out
    ctx.lineTo(sx, hw);              // head bottom-left
    ctx.closePath();

    // Fill
    if (moving) {
      ctx.fillStyle = "#1a1a1a";
    } else {
      ctx.fillStyle = selected ? "#000000" : "#222222";
    }
    ctx.fill();

    // Outline (slightly lighter for depth)
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth   = lw * 0.5;
    ctx.stroke();

    ctx.restore();
  }

  // ── coordinate helpers ─────────────────────────────────────────────────────
  gridToPixel(x, y) {
    return {
      x: this.metrics.originX + (x + 0.5) * this.metrics.cell,
      y: this.metrics.originY + (y + 0.5) * this.metrics.cell,
    };
  }

  hitTest(clientX, clientY, game) {
    if (!game.level) return null;
    const rect = this.canvas.getBoundingClientRect();
    const x = (clientX - rect.left) * this.metrics.scale;
    const y = (clientY - rect.top)  * this.metrics.scale;
    const hr = this.metrics.cell * 0.5;
    for (let i = game.arrows.length - 1; i >= 0; i--) {
      const a  = game.arrows[i];
      const pt = this.gridToPixel(a.visualX, a.visualY);
      if (Math.hypot(pt.x - x, pt.y - y) <= hr) return a;
    }
    return null;
  }

  // ── utility ────────────────────────────────────────────────────────────────
  _roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y,     x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x,     y + h, rr);
    ctx.arcTo(x,     y + h, x,     y,     rr);
    ctx.arcTo(x,     y,     x + w, y,     rr);
    ctx.closePath();
  }
}
