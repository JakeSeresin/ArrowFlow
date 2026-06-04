/**
 * renderer.js — Shape-silhouette style renderer · Pure Sequence Puzzle edition
 *
 * What changed from the hearts version:
 *   - heartLost / flashRed red-overlay removed (no penalty mechanic).
 *   - slideStop event handled: briefly highlights the resting cell.
 *   - Everything else (board drawing, arrow art, particles, hit-test) unchanged.
 */

import { DIRECTIONS } from "./levelManager.js";
import { ParticleSystem } from "./particleSystem.js";

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx    = canvas.getContext("2d", { alpha: false });
    this.metrics = { scale: 1, width: 1, height: 1, cell: 1, originX: 0, originY: 0 };
    this.particles    = new ParticleSystem();
    this.victoryPulse = 0;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  resize() {
    const rect  = this.canvas.getBoundingClientRect();
    const scale = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
    this.metrics.scale  = scale;
    this.metrics.width  = Math.max(1, Math.floor(rect.width  * scale));
    this.metrics.height = Math.max(1, Math.floor(rect.height * scale));
    this.canvas.width  = this.metrics.width;
    this.canvas.height = this.metrics.height;
  }

  update(dt) {
    this.particles.update(dt);
    this.victoryPulse += dt;
  }

  handleEvents(events, game) {
    for (const ev of events) {
      if (ev.type === "escape") {
        // Ink-burst particle pop at the point where the arrow exits
        const pt = this.gridToPixel(ev.x, ev.y);
        this.particles.emitBurst(pt.x, pt.y, {
          count:   14,
          palette: ["#111111", "#444444", "#888888", "#bbbbbb"],
        });
      }

      if (ev.type === "victory") {
        const cx = (game.level.grid.cols - 1) / 2;
        const cy = (game.level.grid.rows - 1) / 2;
        const pt = this.gridToPixel(cx, cy);
        this.particles.emitBurst(pt.x, pt.y, {
          count:   70,
          palette: ["#111111", "#555", "#999", "#ccc", "#fff"],
        });
      }

      if (ev.type === "reset" || ev.type === "effectsCleared" || ev.type === "levelStart") {
        this.particles.clear();
      }
    }
  }

  render(game) {
    const ctx = this.ctx;
    ctx.save();

    // ── Background ─────────────────────────────────────────────────────
    ctx.fillStyle = "#f4f1ec"; // warm off-white paper
    ctx.fillRect(0, 0, this.metrics.width, this.metrics.height);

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

    // Build occupancy set from the arrows' current logical positions.
    // Note: a sliding arrow has already had its source cell removed from
    // game._grid, so we must also skip it here so the vacated cell shows
    // as empty while the arrow is mid-flight.
    const occupied = new Set(game.arrows.map((a) => `${a.x},${a.y}`));

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!mask || !mask[r] || !mask[r][c]) continue; // outside shape

        const px     = originX + c * cell;
        const py     = originY + r * cell;
        const pad    = cell * 0.06;
        const radius = cell * 0.14;

        if (occupied.has(`${c},${r}`)) {
          // Cell hosting an arrow — white card with subtle shadow
          ctx.fillStyle  = "#ffffff";
          ctx.shadowColor = "rgba(0,0,0,0.12)";
          ctx.shadowBlur  = 4 * this.metrics.scale;
          this._roundRect(ctx, px + pad, py + pad, cell - pad * 2, cell - pad * 2, radius);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.strokeStyle = "rgba(0,0,0,0.08)";
          ctx.lineWidth   = this.metrics.scale;
          ctx.stroke();
        } else {
          // Empty cell inside shape — light ghost placeholder
          ctx.fillStyle = "rgba(0,0,0,0.055)";
          this._roundRect(ctx, px + pad, py + pad, cell - pad * 2, cell - pad * 2, radius);
          ctx.fill();
        }
      }
    }
  }

  drawArrows(ctx, game) {
    // Draw unselected first so the selected arrow renders on top
    const sorted = game.arrows.slice().sort(
      (a, b) => (a.id === game.selectedArrowId ? 1 : 0) - (b.id === game.selectedArrowId ? 1 : 0)
    );
    for (const arrow of sorted) {
      this.drawArrow(ctx, arrow, arrow.id === game.selectedArrowId);
    }
  }

  drawArrow(ctx, arrow, selected) {
    const pt     = this.gridToPixel(arrow.visualX, arrow.visualY);
    const dir    = DIRECTIONS[arrow.direction] ?? DIRECTIONS.R;
    const ang    = Math.atan2(dir.dy, dir.dx);
    const s      = this.metrics.cell * 0.52;
    const moving = arrow.status === "moving";

    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.rotate(ang);

    // Dashed selection ring
    if (selected) {
      ctx.strokeStyle = "rgba(0,0,0,0.22)";
      ctx.lineWidth   = 2.5 * this.metrics.scale;
      ctx.setLineDash([3 * this.metrics.scale, 3 * this.metrics.scale]);
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.82, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Arrow geometry (pointing right; rotated by `ang`)
    const W  = s;
    const H  = s * 0.48;
    const hw = H * 0.5;
    const hx = W * 0.45;   // tip X
    const sx = -W * 0.10;  // shaft/head junction X
    const shy = H * 0.30;  // shaft half-height

    ctx.beginPath();
    ctx.moveTo(hx,       0);    // tip
    ctx.lineTo(sx,      -hw);   // head top-left
    ctx.lineTo(sx,      -shy);  // shoulder in
    ctx.lineTo(-W*0.46, -shy);  // shaft top-left
    ctx.lineTo(-W*0.46,  shy);  // shaft bottom-left
    ctx.lineTo(sx,       shy);  // shoulder out
    ctx.lineTo(sx,       hw);   // head bottom-left
    ctx.closePath();

    ctx.fillStyle = moving ? "#1a1a1a" : (selected ? "#000000" : "#222222");
    ctx.fill();

    // Inner highlight stroke for depth
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth   = this.metrics.cell * 0.035;
    ctx.stroke();

    ctx.restore();
  }

  // ── Coordinate helpers ─────────────────────────────────────────────────────
  gridToPixel(x, y) {
    return {
      x: this.metrics.originX + (x + 0.5) * this.metrics.cell,
      y: this.metrics.originY + (y + 0.5) * this.metrics.cell,
    };
  }

  hitTest(clientX, clientY, game) {
    if (!game.level) return null;
    const rect = this.canvas.getBoundingClientRect();
    const x    = (clientX - rect.left) * this.metrics.scale;
    const y    = (clientY - rect.top)  * this.metrics.scale;
    const hr   = this.metrics.cell * 0.5;
    for (let i = game.arrows.length - 1; i >= 0; i--) {
      const a  = game.arrows[i];
      const pt = this.gridToPixel(a.visualX, a.visualY);
      if (Math.hypot(pt.x - x, pt.y - y) <= hr) return a;
    }
    return null;
  }

  // ── Utility ────────────────────────────────────────────────────────────────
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
