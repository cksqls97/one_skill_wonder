// 원 스킬 원더 (2026-12-05): 원본 이펙트를 참고해 같은 컨셉으로 새로 그리는 그리기 엔진.
// 이펙트마다의 설계(층 목록 layers: 무엇을 어디에 언제)는 tools/art/pixelfx.json에 데이터로 적음 — 원본 프레임을 보고 재어 맞춘 값.
// 색은 원본 시트에서 뽑은 팔레트(ref, _ref.js refPalette): 0 테두리 · 1~3 어두운 색 · 4 주색 · 5 보조색 · 6 가장 밝음.
// 좌표는 칸 가운데가 (0, 0)인 원본 프레임 픽셀, 시간은 초(duration 0.42 안, 반복판은 한 바퀴 0.42).
// 층 종류 (t = [시작, …] 초):
//  swing   휘두르는 초승달 { c, R, sy, rot, a:[a0,a1], W, bias, t:[t0,sweep,hold,trail], echo:[[dR, W], …] }
//  grow    커지는 초승달 { c0, c1, R:[R0,R1], ang, span, W, bias, t:[t0, 커짐, 식음] }
//  arc     가만히 있는 초승달(반복 투사체 등) { c, R, sy, ang, span, W, bias, t:[t0, dur] }
//  blade   칼날 렌즈 { p:[x0,y0,x1,y1], W, t:[t0, 그어짐, 머묾, 사라짐], turn: 그어질 때 돌아 들어오는 각도 }
//  star    뾰족한 별 { c, R, n, t:[t0, 커짐, 사라짐] }
//  rays    방사 틱 { c, r:[r0,r1], n, len, t:[t0, dur] }
//  ring    고리(바닥이면 sy 작게) { c, R:[R0,R1], sy, W, t:[t0, dur], gaps }
//  swirl   도는 칼날 소용돌이 { c, R, R1(끝 반지름), n, sy, W, span, bias, t:[t0, dur], spin(바퀴/초), phase(각도 밀기: 잔상) }
//  lines   속도선 { box:[x0,x1,y0,y1], n, len:[a,b], dir, v, W, t:[t0, dur] }
//  sparks  튀는 불꽃 { c, n, ang, spread, v:[a,b], life:[a,b], t }
//  leaves  흩어지는 조각 { c, r:[a,b], n, len:[a,b], W, ang:[a,b](방향 범위), v, t:[t0, dur] }
//  sparkle 십자 반짝임 { c, size, t:[t0, dur] }
//  pillar  빛기둥 { c, h, W, t:[t0, 커짐, 사라짐] }
//  glow    빛 { c, r, k, t:[t0, dur] }
//  orb     빛 구슬 { c, R, t:[t0, dur], pulse }
//  poly    채운 다각형(물체) { pts:[[x,y],…], col, rim, t:[t0, dur], bob }
//  bolt    번개 { p:[x0,y0,x1,y1], seg, jag, W, forks, t:[t0, dur] }
//  spiral  나선 꼬리 { c, R, turns, W, sy, t:[t0, dur] }
//  fire    불꽃 입자 { c, n, w, h, t:[t0, dur] }
//  smoke   연기 { c, n, r, t }
//  rain    쏟아지는 칼날 { box:[x0,x1,y0,y1], n, ang | angs:[a,b], len:[a,b], W, fall, stagger, t:[t0, dur] }
// 모든 층: pal(다른 팔레트: [[...hex 7]] 또는 이펙트 이름), dim(한 단계 어둡게, 잔상), dx/dy(위치 이동)
import { Particles, P, Rng, sparkle, clamp, ease, smooth, TAU } from "../../core/index.js";
import { hex, luma } from "../../core/color.js";
import { refPalette } from "./_ref.js";
import { crescent, swing, blade, leaf, speedLine } from "./_slash.js";

export const meta = {
  name: "OSW compose",
  desc: "Redraws a One Skill Wonder effect from a measured score of layers: swings, blades, stars, rings, swirls, speed lines, sparks, shards, beams and bolts in the original palette.",
  tags: ["melee", "impact", "one-shot", "osw"],
  size: [256, 256],
  origin: [128, 128],
  duration: 0.42,
  loop: false,
  fps: 30,
  bg: "dark",
  options: {
    ref: "fx_basic_slash",
    layers: [{ type: "swing", c: [-14, 0], R: 56, sy: 0.86, a: [2.3, -2.2], W: 18, t: [0, 0.07, 0.05, 0.16] }],
    seed: 3,
  },
};

const palOf = (L, base) => {
  const p0 = L.pal ? (Array.isArray(L.pal) ? L.pal.map(hex) : refPalette(L.pal)) : base;
  // dim: 원본의 어두운 잔상(남색·회청)처럼 한 단계씩 어둡게
  return L.dim ? [p0[0], p0[1], p0[1], p0[2], p0[2], p0[3], p0[3]] : p0;
};
const tt = (L, i, d = 0) => (L.t?.[i] ?? d);

function star(p, x, y, R, n, k, pal) {
  if (R < 1) return;
  p.shade(x - R - 2, y - R - 2, x + R + 2, y + R + 2, (px, py, out) => {
    const dx = px - x, dy = py - y, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    const idx = Math.round((a / TAU) * n + n) % n, f = Math.abs(Math.cos((a * n) / 2));
    const lim = R * (0.3 + 0.7 * Math.pow(f, 5) * (idx % 2 ? 0.65 : 1));
    if (r > lim + 1.2) return;
    out.c = r > lim ? pal[0] : r < lim * (0.7 - 0.4 * k) ? pal[6] : r < lim * 0.92 ? pal[4] : pal[5];
    out.a = 1;
  });
}

function ellipseRing(p, cx, cy, R, sy, W, pal, cool, gaps, rngPhase) {
  if (R < 1 || W < 0.5) return;
  p.shade(cx - R - W - 2, cy - (R + W) * sy - 2, cx + R + W + 2, cy + (R + W) * sy + 2, (x, y, out) => {
    const dx = x - cx, dy = (y - cy) / sy, r = Math.hypot(dx, dy), d = R - r;
    if (d < -1.2 || d > W + 1.2) return;
    if (gaps) { const a = Math.atan2(dy, dx); if (Math.sin(a * gaps + rngPhase) > 0.55) return; }
    if (d < 0 || d > W) { out.c = pal[0]; out.a = 1; return; }
    const q = d / W, hot = 0.5 * (1 - cool);
    out.c = q < hot ? pal[6] : q < hot + 0.3 ? pal[4] : pal[5];
    out.a = 1;
  });
}

function polyFill(p, pts, pal, colIdx, rim) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const inside = (x, y) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
  p.shade(x0 - 2, y0 - 2, x1 + 2, y1 + 2, (x, y, out) => {
    if (inside(x, y)) { out.c = pal[colIdx]; out.a = 1; return; }
    if (rim && (inside(x + 1, y) || inside(x - 1, y) || inside(x, y + 1) || inside(x, y - 1))) { out.c = pal[0]; out.a = 1; }
  });
}

function boltPath(rng, x0, y0, x1, y1, seg, jag) {
  const L = Math.max(1e-3, Math.hypot(x1 - x0, y1 - y0)), pts = [[x0, y0]], nx = -(y1 - y0) / L, ny = (x1 - x0) / L;
  for (let i = 1; i < seg; i++) { const u = i / seg, o = rng.range(-jag, jag); pts.push([x0 + (x1 - x0) * u + nx * o, y0 + (y1 - y0) * u + ny * o]); }
  pts.push([x1, y1]);
  return pts;
}

function drawLayer(p, L, t, base, o, st, loop, D) {
  const pal = palOf(L, base);
  const dx = L.dx ?? 0, dy = L.dy ?? 0;
  const U = (t0) => { let u = t - t0; if (loop) u = ((u % D) + D) % D; return u; };
  const life = (t0, dur) => { const u = U(t0); return u >= 0 && u <= dur ? u / dur : -1; };
  switch (L.type) {
    case "swing": {
      const [t0, sweep, hold, trail] = L.t;
      const s = { cx: L.c[0] + dx, cy: L.c[1] + dy, R: L.R, sy: L.sy ?? 1, rot: L.rot ?? 0, a0: L.a[0], a1: L.a[1], W: L.W, bias: L.bias ?? 1.6, t0, sweep, hold, trail, outline: L.outline };
      const ECHO = [pal[0], pal[1], pal[1], pal[2], pal[2], pal[3], pal[3]];
      (L.echo ?? []).forEach(([dR, w], i) => swing(p, { ...s, R: s.R - dR, W: w, t0: t0 + 0.012 * (i + 1), outline: false }, t, ECHO));
      swing(p, s, t, pal);
      break;
    }
    case "grow": {
      const [t0, t1, t2] = L.t, u = U(t0);
      if (u < 0) break;
      const g = ease.outCubic(clamp(u / (t1 || 0.01))), cool = clamp((u - t1) / (t2 || 0.01));
      if (cool >= 1) break;
      const cx = L.c0[0] + (L.c1[0] - L.c0[0]) * g + dx, cy = L.c0[1] + (L.c1[1] - L.c0[1]) * g + dy;
      const R = L.R[0] + (L.R[1] - L.R[0]) * g, span = L.span;
      crescent(p, { cx, cy, R, sy: L.sy ?? 1, rot: 0 }, L.ang - span / 2, span, L.W * (0.45 + 0.55 * g) * (1 - cool * 0.7), cool, pal, true, L.bias ?? 0.9);
      break;
    }
    case "arc": {
      const k = life(tt(L, 0), tt(L, 1, D));
      if (k < 0) break;
      const fl = loop ? 0.06 * Math.sin(t * 40) : 0;
      crescent(p, { cx: L.c[0] + dx, cy: L.c[1] + dy, R: L.R, sy: L.sy ?? 1, rot: 0 }, L.ang - L.span / 2, L.span, L.W, loop ? 0.1 + fl : k, pal, true, L.bias ?? 0.9);
      break;
    }
    case "blade": {
      const [t0, gin, hold, out] = L.t, u = U(t0);
      if (u < 0 || u > gin + hold + out) break;
      const g = 0.3 + 0.7 * ease.outExpo(clamp(u / (gin || 0.01))), cool = clamp((u - gin - hold) / (out || 0.01));
      let [x0, y0, x1, y1] = L.p;
      if (L.turn) {
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, a = L.turn * (1 - ease.outExpo(clamp(u / (gin || 0.01)))), c = Math.cos(a), s = Math.sin(a);
        const rot = (x, y) => [mx + (x - mx) * c - (y - my) * s, my + (x - mx) * s + (y - my) * c];
        [x0, y0] = rot(x0, y0); [x1, y1] = rot(x1, y1);
      }
      blade(p, x0 + dx, y0 + dy, x1 + dx, y1 + dy, L.W * (1 - cool * 0.75), pal, cool, g);
      break;
    }
    case "star": {
      const [t0, gin, out] = L.t, u = U(t0);
      if (u < 0 || u > gin + out) break;
      const k = clamp((u - gin) / out), R = L.R * ease.outBack(clamp(u / (gin || 0.01))) * (1 - k * 0.6);
      star(p, L.c[0] + dx, L.c[1] + dy, R, L.n ?? 8, k, pal);
      p.glow(L.c[0] + dx, L.c[1] + dy, L.R * 1.1, pal[4], 0.5 * (1 - k));
      break;
    }
    case "rays": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      const rng = new Rng(st.seed + (L.seed ?? 1)), n = L.n ?? 8;
      for (let i = 0; i < n; i++) {
        // 모여드는 광선(r1 < r0)은 칼날 길이·굵기를 유지한 채 안으로 날아듦 (원본의 비검·검기가 모이는 모양)
        const conv = L.r[1] < L.r[0];
        const a = (i / n) * TAU + (L.rot ?? 0) + rng.range(-0.15, 0.15), r = L.r[0] + (L.r[1] - L.r[0]) * (conv ? ease.inQuad(k) : ease.outQuart(k)), len = (L.len ?? 6) * (conv ? 1 : 1 - k * 0.7);
        const x = L.c[0] + dx + Math.cos(a) * r, y = L.c[1] + dy + Math.sin(a) * r * (L.sy ?? 1);
        if (k < (conv ? 0.92 : 0.55)) blade(p, x, y, x + Math.cos(a) * len, y + Math.sin(a) * len * (L.sy ?? 1), L.W ?? 1.6, pal, 0.2);
        else p.line(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len * (L.sy ?? 1), pal[i % 2 ? 4 : 6], 1 - (k - 0.55) / 0.45);
      }
      break;
    }
    case "ring": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      const R = L.R[0] + (L.R[1] - L.R[0]) * (loop ? 0.5 + 0.5 * Math.sin(k * TAU) * 0 + k * 0 + 1 : ease.outCubic(k)) * (loop ? 1 : 1);
      const RR = loop ? L.R[1] : L.R[0] + (L.R[1] - L.R[0]) * ease.outCubic(k);
      void R;
      ellipseRing(p, L.c[0] + dx, L.c[1] + dy, RR, L.sy ?? 1, L.W * (loop ? 1 : 1 - k * 0.6), pal, loop ? 0.2 : k, L.gaps ?? 0, loop ? t * TAU * (L.spin ?? 1) : 0);
      break;
    }
    case "swirl": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      const n = L.n ?? 3, spin = (L.spin ?? 1) * TAU * (loop ? t : t - L.t[0]), g = loop ? 1 : ease.outCubic(clamp(k / 0.3)), cool = loop ? 0.15 : clamp((k - 0.5) / 0.5);
      for (let i = 0; i < n; i++) {
        const base0 = (i / n) * TAU + spin + (L.phase ?? 0), span = (L.span ?? 0.75) * (TAU / n);
        // R1이 있으면 반지름이 R → R1로 조여 들거나 퍼짐. 칼날은 머리 쪽이 굵은 쉼표 모양(bias)
        const Rr = L.R1 !== undefined ? L.R + (L.R1 - L.R) * ease.inQuad(clamp(k)) : L.R * (0.6 + 0.4 * g);
        crescent(p, { cx: L.c[0] + dx, cy: L.c[1] + dy, R: Rr, sy: L.sy ?? 1, rot: 0 }, base0, (L.dir ?? 1) * span, L.W * (1 - cool * 0.6), cool, pal, true, L.bias ?? 1.7);
      }
      break;
    }
    case "lines": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      const rng = new Rng(st.seed + (L.seed ?? 2)), [x0, x1, y0, y1] = L.box, dir = L.dir ?? 1;
      for (let i = 0; i < (L.n ?? 6); i++) {
        const y = y0 + (y1 - y0) * ((i + rng.range(0.1, 0.9)) / (L.n ?? 6)), x = x0 + (x1 - x0) * rng.range(0, 1) + dir * (L.v ?? 40) * k * (L.t[1]), len = dir * rng.range(L.len[0], L.len[1]) * (1 - k * 0.4);
        const white = rng.chance(0.4), a = 1 - Math.max(0, k - 0.65) / 0.35;
        if (a >= 0.999 && (L.W ?? 0) > 0) blade(p, x + dx, y + dy, x + len + dx, y + dy, L.W, pal, white ? 0 : 0.6);
        else speedLine(p, x + dx, y + dy, len, pal, white, a);
      }
      break;
    }
    case "sparks": {
      if (!st.fired.has(L)) {
        if (t >= L.t || loop) {
          st.fired.add(L);
          const rng = st.rng;
          for (let i = 0; i < (L.n ?? 10); i++) {
            const a = (L.ang ?? 0) + rng.range(-(L.spread ?? Math.PI), L.spread ?? Math.PI), v = rng.range(...(L.v ?? [90, 220]));
            st.ps.spawn(P.SPARK, L.c[0] + dx, L.c[1] + dy, Math.cos(a) * v, Math.sin(a) * v, rng.range(...(L.life ?? [0.1, 0.24])), 0, 1, loop ? (i / (L.n ?? 10)) * D : 0);
          }
        }
      }
      break;
    }
    case "leaves": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      const rng = new Rng(st.seed + (L.seed ?? 3)), [aa, ab] = L.ang ?? [-Math.PI, Math.PI];
      for (let i = 0; i < (L.n ?? 8); i++) {
        const a = rng.range(aa, ab), d = rng.range(L.r[0], L.r[1]) + (L.v ?? 50) * k * L.t[1], len = rng.range(...(L.len ?? [8, 16])), off = rng.range(0, 0.3);
        const kk = clamp((k - off) / (1 - off));
        if (k < off) continue;
        leaf(p, L.c[0] + dx + Math.cos(a) * d, L.c[1] + dy + Math.sin(a) * d * (L.sy ?? 1), a + Math.PI / 2 + (L.twist ?? 0), len * (1 - kk * 0.6), (L.W ?? 4) * (1 - kk * 0.5), pal, kk < 0.6 ? 1 : 1 - (kk - 0.6) / 0.4);
      }
      break;
    }
    case "sparkle": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      sparkle(p, L.c[0] + dx, L.c[1] + dy, L.size * clamp(k / 0.2) * (1 - k), pal[6], pal[4], 0.7);
      break;
    }
    case "pillar": {
      const [t0, gin, out] = L.t, u = t - t0;
      if (!loop && (u < 0 || u > gin + out)) break;
      const g = loop ? 1 : ease.outExpo(clamp(u / (gin || 0.01))), k = loop ? 0 : clamp((u - gin) / out);
      const w = L.W * (1 - k * 0.8) * (loop ? 0.85 + 0.15 * Math.sin(t * TAU * 3) : 1), h = L.h * g, x = L.c[0] + dx, y = L.c[1] + dy;
      p.shade(x - w - 2, y - h - 2, x + w + 2, y + 2, (px, py, outp) => {
        const d = Math.abs(px - x), v = (y - py) / Math.max(h, 1);
        if (v < 0 || v > 1) return;
        const ww = w * (0.55 + 0.45 * (1 - v));
        if (d > ww + 1) return;
        outp.c = d > ww ? pal[0] : d < ww * 0.4 * (1 - k) ? pal[6] : d < ww * 0.75 ? pal[4] : pal[5];
        outp.a = 1;
      });
      p.glowLine(x, y, x, y - h, w * 2, pal[4], 0.35 * (1 - k));
      if (L.base) ellipseRing(p, x, y, L.base * g, 0.32, 3 * (1 - k), pal, k, 0, 0);
      break;
    }
    case "glow": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      p.glow(L.c[0] + dx, L.c[1] + dy, L.r, pal[L.col ?? 4], (L.k ?? 0.5) * (1 - k));
      break;
    }
    case "orb": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      const R = L.R * (loop ? 1 + (L.pulse ?? 0.08) * Math.sin(t * TAU * 4) : ease.outBack(clamp(k / 0.25)) * (1 - Math.max(0, k - 0.6) / 0.4)), x = L.c[0] + dx, y = L.c[1] + dy;
      if (R < 1) break;
      p.shade(x - R - 2, y - R - 2, x + R + 2, y + R + 2, (px, py, out) => {
        const d = Math.hypot(px - x, py - y) / R;
        if (d > 1.12) return;
        out.c = d > 1 ? pal[0] : d < 0.45 ? pal[6] : d < 0.8 ? pal[5] : pal[4];
        out.a = 1;
      });
      p.glow(x, y, R * 2.2, pal[4], 0.4);
      break;
    }
    case "poly": {
      const k = life(tt(L, 0), tt(L, 1, D));
      if (k < 0) break;
      const bob = L.bob ? Math.sin((loop ? t : k * D) * TAU * (L.bob[1] ?? 2)) * L.bob[0] : 0;
      const pts = L.pts.map(([x, y]) => [x + dx, y + dy + bob]);
      polyFill(p, pts, pal, L.col ?? 4, L.rim !== false);
      break;
    }
    case "bolt": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      const flick = Math.floor((loop ? t : t) * 30) % 3, rng = new Rng(st.seed + (L.seed ?? 5) + flick);
      const [x0, y0, x1, y1] = L.p;
      const grow = loop ? 1 : 0.15 + 0.85 * ease.outExpo(clamp(k / 0.25)); // 길이 0이면 경로가 무너져 멈춤
      const ex = x0 + (x1 - x0) * grow, ey = y0 + (y1 - y0) * grow;
      const pts = boltPath(rng, x0 + dx, y0 + dy, ex + dx, ey + dy, L.seg ?? 7, L.jag ?? 8);
      const w = (L.W ?? 2) * (1 - Math.max(0, k - 0.6) / 0.4);
      for (let i = 0; i < pts.length - 1; i++) blade(p, pts[i][0], pts[i][1], pts[i + 1][0] + (pts[i + 1][0] - pts[i][0]) * 0.15, pts[i + 1][1] + (pts[i + 1][1] - pts[i][1]) * 0.15, w * 1.6, pal, k * 0.6);
      for (let f = 0; f < (L.forks ?? 2); f++) {
        const s = pts[1 + Math.floor(rng.next() * (pts.length - 2))], a = Math.atan2(ey - y0, ex - x0) + rng.range(-1.2, 1.2), l = rng.range(8, 18);
        const fp = boltPath(rng, s[0], s[1], s[0] + Math.cos(a) * l, s[1] + Math.sin(a) * l, 3, 3);
        p.polyline(fp, pal[5]);
      }
      p.glowLine(x0 + dx, y0 + dy, ex + dx, ey + dy, 10, pal[4], 0.3 * (1 - k));
      break;
    }
    case "spiral": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      const head = ease.outQuart(clamp(k / 0.5));
      for (let s = 0; s < head; s += 0.012) {
        const a = (L.a0 ?? 0) + s * (L.turns ?? 1.3) * TAU * (L.dir ?? 1), r = L.R * (1 - s * 0.75);
        const x = L.c[0] + dx + Math.cos(a) * r, y = L.c[1] + dy + Math.sin(a) * r * (L.sy ?? 1), w = (L.W ?? 4) * (1 - s) * (1 - k);
        if (w > 0.6) p.disc(x, y, w, pal[s < 0.3 ? 6 : 4], 1);
      }
      break;
    }
    case "fire": {
      const k = life(L.t[0], L.t[1]);
      if (k < 0) break;
      const rng = new Rng(st.seed + (L.seed ?? 7)), n = L.n ?? 7;
      for (let i = 0; i < n; i++) {
        const ph = rng.range(0, 1), per = rng.range(0.25, 0.4), u = ((((loop ? t : t - L.t[0]) / per + ph) % 1) + 1) % 1;
        const x = L.c[0] + dx + rng.range(-L.w, L.w) * (1 - u * 0.5) + Math.sin(u * 6 + i) * 2, y = L.c[1] + dy - u * L.h, r = (L.size ?? 9) * (1 - u) * (0.6 + rng.range(0, 0.5));
        if (r < 0.8) continue;
        p.shade(x - r - 1, y - r * 1.4 - 1, x + r + 1, y + r + 1, (px, py, out) => {
          const ddx = (px - x) / r, ddy = (py - y) / (r * (py < y ? 1.5 : 1)), d = Math.hypot(ddx, ddy);
          if (d > 1.1) return;
          out.c = d > 1 ? pal[0] : d < 0.35 && u < 0.5 ? pal[6] : d < 0.7 ? pal[5] : pal[4];
          out.a = 1;
        });
      }
      p.glow(L.c[0] + dx, L.c[1] + dy - L.h * 0.4, L.h, pal[4], 0.3);
      break;
    }
    case "rain": {
      // 흩어져 쏟아지는 칼날: 상자 안 n개가 차례로(stagger) 그어지며 방향(ang 또는 angs 범위)으로 fall만큼 미끄러지고 식음
      const rng = new Rng(st.seed + (L.seed ?? 9)), [x0, x1, y0, y1] = L.box, n = L.n ?? 8, dur = L.t[1], each = dur * (1 - (L.stagger ?? 0.5));
      for (let i = 0; i < n; i++) {
        const x = rng.range(x0, x1), y = rng.range(y0, y1), a = L.angs ? rng.range(L.angs[0], L.angs[1]) : L.ang ?? 0.8, len = rng.range(...(L.len ?? [14, 26]));
        const s0 = L.t[0] + (dur - each) * (i / Math.max(1, n - 1)) * (L.shuffle ? rng.range(0, 1) * 2 : 1);
        let u = t - s0;
        if (loop) u = ((u % D) + D) % D;
        if (u < 0 || u > each) continue;
        const k = u / each, g = 0.3 + 0.7 * ease.outExpo(clamp(k / 0.25)), f = (L.fall ?? 0) * ease.outQuart(k);
        const cx = x + Math.cos(a) * f + dx, cy = y + Math.sin(a) * f + dy, hx = Math.cos(a) * len * 0.5, hy = Math.sin(a) * len * 0.5;
        blade(p, cx - hx, cy - hy, cx + hx, cy + hy, (L.W ?? 4) * (1 - Math.max(0, k - 0.5) / 0.5 * 0.7), pal, clamp((k - 0.4) / 0.6), g);
      }
      break;
    }
    case "smoke": {
      if (!st.fired.has(L) && (t >= L.t || loop)) {
        st.fired.add(L);
        for (let i = 0; i < (L.n ?? 6); i++) {
          const a = st.rng.range(0, TAU), v = st.rng.range(10, 40);
          st.ps.spawn(P.SMOKE, L.c[0] + dx + Math.cos(a) * (L.r ?? 10), L.c[1] + dy + Math.sin(a) * (L.r ?? 10), Math.cos(a) * v, Math.sin(a) * v - 10, st.rng.range(0.25, 0.45), 0, st.rng.range(0.7, 1.2));
        }
      }
      break;
    }
  }
}

export function makeCreate(loop) {
  return function create(o) {
    const base = refPalette(o.ref);
    const rng = new Rng(o.seed);
    const ps = new Particles({ rng, ground: () => 999, sparks: [base[6], base[5], base[4], base[2]] });
    const st = { seed: o.seed, rng, ps, fired: new Set() };
    let t = 0;
    const D = meta.duration;
    return {
      update(dt) {
        t += dt;
        ps.update(dt);
      },
      draw(p) {
        for (const L of o.layers) drawLayer(p, L, t, base, o, st, loop, D);
        ps.draw(p);
      },
    };
  };
}

export const create = makeCreate(false);
void smooth; void luma;
