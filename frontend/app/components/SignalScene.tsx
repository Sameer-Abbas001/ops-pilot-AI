"use client";

import { useEffect, useRef } from "react";

type Point = readonly [number, number, number];
type ScreenPoint = { x: number; y: number; depth: number };
type Project = (point: Point) => ScreenPoint;

const turn = Math.PI * 2;
const sides = 24;
const bands = 12;

const sphere: Point[][] = Array.from({ length: bands + 1 }, (_, band) => {
  const pitch = (band / bands - 0.5) * Math.PI;
  return Array.from({ length: sides + 1 }, (_, side) => {
    const angle = (side / sides) * turn;
    return [103 * Math.cos(pitch) * Math.cos(angle), 103 * Math.sin(pitch), 103 * Math.cos(pitch) * Math.sin(angle)];
  });
});

function trace(ctx: CanvasRenderingContext2D, points: ScreenPoint[], close = false) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  if (close) ctx.closePath();
}

function slab(ctx: CanvasRenderingContext2D, project: Project, size: number, height: number, thickness: number, light: boolean) {
  const cut = 13;
  const outline = (y: number): Point[] => [
    [-size + cut, y, -size], [size - cut, y, -size], [size, y, -size + cut], [size, y, size - cut],
    [size - cut, y, size], [-size + cut, y, size], [-size, y, size - cut], [-size, y, -size + cut],
  ];
  const top = outline(height).map(project);
  const bottom = outline(height - thickness).map(project);
  const faces = top.map((point, index) => {
    const next = (index + 1) % top.length;
    return [point, top[next], bottom[next], bottom[index]];
  }).sort((a, b) => (a[0].depth + a[1].depth) - (b[0].depth + b[1].depth));

  faces.forEach((face, index) => {
    trace(ctx, face, true);
    ctx.fillStyle = light ? (index % 2 ? "#a7c4cd" : "#86a5b4") : (index % 2 ? "#163339" : "#0c202a");
    ctx.fill();
    ctx.strokeStyle = light ? "#8bb1bb" : "rgba(132,238,211,.24)";
    ctx.stroke();
  });

  const surface = ctx.createLinearGradient(top[0].x, top[0].y, top[4].x, top[4].y);
  surface.addColorStop(0, light ? "#f5fffd" : "#2e565a");
  surface.addColorStop(1, light ? "#b5d0db" : "#101e2b");
  trace(ctx, top, true);
  ctx.fillStyle = surface;
  ctx.fill();
  ctx.strokeStyle = light ? "#3b9c95" : "rgba(134,251,217,.55)";
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, point: ScreenPoint, color: string, radius: number) {
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, turn);
  ctx.fillStyle = color;
  ctx.fill();
}

function ring(project: Project, radius: number, center: number, tilt: number, angle: number, steps: number) {
  return Array.from({ length: steps + 1 }, (_, step) => {
    const rotation = angle + (step / steps) * turn;
    return project([Math.cos(rotation) * radius, center + Math.sin(rotation) * radius * tilt, Math.sin(rotation) * radius]);
  });
}

function scene(ctx: CanvasRenderingContext2D, width: number, height: number, time: number, pointer: number[], light: boolean) {
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  const size = Math.min(width / 590, height / 490);
  ctx.translate(width / 2, height * 0.54);
  ctx.scale(size, size);
  const yaw = 0.67 + time * 0.13 + pointer[0] * 0.21;
  const pitch = 0.51 + pointer[1] * 0.1;
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);
  const project: Project = ([x, y, z]) => {
    const across = x * cosYaw - z * sinYaw;
    const away = x * sinYaw + z * cosYaw;
    const depth = y * sinPitch + away * cosPitch;
    const scale = 850 / (850 - depth);
    return { x: across * scale, y: (away * sinPitch - y * cosPitch) * scale, depth };
  };
  const accent = light ? "#168979" : "#72ffce";
  const center = 47 + Math.sin(time * 1.25) * 8;

  const halo = ctx.createRadialGradient(0, -58, 14, 0, -58, 242);
  halo.addColorStop(0, light ? "rgba(48,195,162,.23)" : "rgba(40,221,169,.27)");
  halo.addColorStop(0.63, light ? "rgba(44,140,151,.09)" : "rgba(21,111,120,.13)");
  halo.addColorStop(1, "transparent");
  ctx.fillStyle = halo;
  ctx.fillRect(-250, -315, 500, 510);

  ctx.lineWidth = 0.8;
  for (const radius of [164, 190, 216]) {
    trace(ctx, ring(project, radius, -111, 0, 0, 68));
    ctx.strokeStyle = light ? "rgba(34,114,132,.25)" : "rgba(118,212,213,.19)";
    ctx.setLineDash(radius === 216 ? [2, 7] : []);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  slab(ctx, project, 126, -90, 13, light);
  slab(ctx, project, 108, -70, 11, light);
  slab(ctx, project, 89, -54, 8, light);
  const socket = ring(project, 64, -53, 0, 0, 54);
  trace(ctx, socket);
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = accent;
  ctx.stroke();
  trace(ctx, ring(project, 73, -53, 0, 0, 54));
  ctx.strokeStyle = light ? "rgba(39,131,130,.44)" : "rgba(107,254,211,.32)";
  ctx.stroke();
  for (const point of ring(project, 78, -52, 0, 0.27, 8).slice(0, -1)) {
    dot(ctx, point, accent, 2.4);
  }

  const mesh = sphere.map((band) => band.map(([x, y, z]) => project([x, y + center, z])));
  const core = project([0, center, 0]);
  const shine = ctx.createRadialGradient(core.x - 23, core.y - 31, 10, core.x, core.y, 127);
  shine.addColorStop(0, light ? "rgba(236,255,250,.82)" : "rgba(140,255,213,.41)");
  shine.addColorStop(0.48, light ? "rgba(104,208,175,.28)" : "rgba(29,169,143,.24)");
  shine.addColorStop(1, "transparent");
  ctx.fillStyle = shine;
  ctx.fillRect(core.x - 132, core.y - 132, 264, 264);
  for (let band = 0; band < bands; band++) {
    for (let side = 0; side < sides; side++) {
      const row = mesh[band];
      const cell = [row[side], row[side + 1], mesh[band + 1][side + 1], mesh[band + 1][side]];
      const near = cell[0].depth > core.depth;
      trace(ctx, cell, true);
      if (near) {
        const glow = Math.max(0, Math.sin(band * 0.8 + side * 0.59 + time * 1.12));
        ctx.fillStyle = light ? "rgba(53,174,151," + glow * 0.14 + ")" : "rgba(75,248,189," + glow * 0.13 + ")";
        ctx.fill();
      }
      ctx.strokeStyle = near
        ? (light ? "rgba(29,133,117,.38)" : "rgba(137,255,219,.43)")
        : (light ? "rgba(31,133,117,.11)" : "rgba(110,237,201,.12)");
      ctx.lineWidth = near ? 0.82 : 0.55;
      ctx.stroke();
    }
  }

  for (const [index, tilt] of [0.28, -0.32].entries()) {
    const track = ring(project, 147 + index * 13, center + index * 15 - 12, tilt, time * (index ? -0.58 : 0.46), 72);
    trace(ctx, track);
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = light ? "rgba(30,118,132,.5)" : "rgba(117,247,218,.44)";
    ctx.stroke();
    const signal = track[index ? 42 : 7];
    ctx.shadowColor = accent;
    ctx.shadowBlur = 17;
    dot(ctx, signal, accent, 4.6);
    ctx.shadowBlur = 0;
    dot(ctx, signal, light ? "#d8fff2" : "#edfff8", 1.6);
  }
  ctx.restore();
}

export default function SignalScene() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = 0;
    let height = 0;
    let ratio = 1;
    let visible = true;
    let frame = 0;
    let lastDraw = 0;
    let time = 0;
    const target = [0, 0];
    const pointer = [0, 0];
    const active = () => visible && !document.hidden && !motion.matches;

    function draw() {
      if (!ctx || !width || !height) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      scene(ctx, width, height, time, pointer, document.documentElement.dataset.theme === "light");
    }

    function tick(now: number) {
      frame = 0;
      if (!active()) return;
      if (now - lastDraw >= 1000 / 30) {
        if (lastDraw) time += Math.min(now - lastDraw, 70) / 1000;
        lastDraw = now;
        pointer[0] += (target[0] - pointer[0]) * 0.09;
        pointer[1] += (target[1] - pointer[1]) * 0.09;
        draw();
      }
      frame = requestAnimationFrame(tick);
    }

    function updateAnimation() {
      if (frame) cancelAnimationFrame(frame);
      lastDraw = 0;
      draw();
      frame = active() ? requestAnimationFrame(tick) : 0;
    }

    const resize = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      ratio = Math.min(devicePixelRatio || 1, 1.6);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      draw();
    });
    const view = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      updateAnimation();
    });
    const theme = new MutationObserver(draw);
    const move = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const rect = canvas.getBoundingClientRect();
      target[0] = 2 * (event.clientX - rect.left) / rect.width - 1;
      target[1] = 2 * (event.clientY - rect.top) / rect.height - 1;
    };
    const leave = () => target.fill(0);
    resize.observe(canvas);
    view.observe(canvas);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerleave", leave);
    motion.addEventListener("change", updateAnimation);
    document.addEventListener("visibilitychange", updateAnimation);
    updateAnimation();

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      view.disconnect();
      theme.disconnect();
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      motion.removeEventListener("change", updateAnimation);
      document.removeEventListener("visibilitychange", updateAnimation);
    };
  }, []);

  return (
    <div className="signal-scene" aria-hidden="true">
      <canvas ref={canvasRef} className="signal-canvas" />
    </div>
  );
}
