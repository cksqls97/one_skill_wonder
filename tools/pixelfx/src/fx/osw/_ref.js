// 원 스킬 원더 (2026-12-05): 원본 이펙트 자료(tools/art/fxref/<이름>/sheet.png, ref.json)를 읽어 프레임 픽셀로.
// pixelfx 이펙트는 보통 그림 없이 코드로만 그리지만, osw/enhance는 원본 그림을 기반으로 강화하므로 이 자료를 읽음(Node 전용).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { luma, rgb } from "../../core/color.js";
import { decodePng } from "../../../../art/png.mjs";

const ART = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "art");
const cache = new Map();

/**
 * 자료 하나: { w, h, n, frames: [Uint32Array(w*h) 색 (0 = 빈 칸)], cov: 프레임마다 칠한 픽셀 수, peak: 가장 많이 칠한 프레임,
 *   cx/cy: 프레임마다 무게중심(칸 가운데 기준), bright: 밝은 색 → 어두운 색 순서의 대표 색 4개 }
 */
export function loadRef(name) {
  if (cache.has(name)) return cache.get(name);
  const dir = join(ART, "fxref", name);
  const info = JSON.parse(readFileSync(join(dir, "ref.json"), "utf8"));
  const img = decodePng(readFileSync(join(dir, "sheet.png")));
  const w = info.frameWidth, h = info.frameHeight, n = info.frames;
  const frames = [], cov = [], cx = [], cy = [];
  const hist = new Map();
  for (let i = 0; i < n; i++) {
    const f = new Uint32Array(w * h);
    let c = 0, sx = 0, sy = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const s = (y * img.width + i * w + x) * 4, a = img.data[s + 3];
        if (a < 8) continue;
        const col = ((a & 255) << 24) | (img.data[s + 2] << 16) | (img.data[s + 1] << 8) | img.data[s];
        f[y * w + x] = col >>> 0;
        c++; sx += x; sy += y;
        const key = col & 0xffffff;
        hist.set(key, (hist.get(key) ?? 0) + 1);
      }
    frames.push(f); cov.push(c); cx.push(c ? sx / c - w / 2 : 0); cy.push(c ? sy / c - h / 2 : 0);
  }
  const peak = cov.indexOf(Math.max(...cov));
  // 대표 색: 많이 쓰인 색 가운데 밝은 순서 (불꽃·섬광 색으로 씀)
  const top = [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k]) => rgb(k & 255, (k >>> 8) & 255, (k >>> 16) & 255));
  top.sort((a, b) => luma(b) - luma(a));
  const bright = [0, 1, 2, 3].map((i) => top[Math.min(top.length - 1, i * 2)]);
  const ref = { w, h, n, frames, cov, peak, cx, cy, bright, info };
  cache.set(name, ref);
  return ref;
}

/**
 * 원본 팔레트: 원본 시트에서 많이 쓴 색으로 7단계 [테두리, 어두움1, 어두움2, 중간, 주색, 보조색, 가장 밝음].
 * 주색·보조색 = 가장 많이 쓴 중간 밝기 색 두 개, 어두움·중간 = 그보다 어두운 색, 테두리 = 가장 어두운 색, 가장 밝음 = 가장 밝은 색.
 */
const palCache = new Map();
export function refPalette(name) {
  if (palCache.has(name)) return palCache.get(name);
  const dir = join(ART, "fxref", name);
  const info = JSON.parse(readFileSync(join(dir, "ref.json"), "utf8"));
  const img = decodePng(readFileSync(join(dir, "sheet.png")));
  const hist = new Map();
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] < 200) continue;
    const k = img.data[i] | (img.data[i + 1] << 8) | (img.data[i + 2] << 16);
    hist.set(k, (hist.get(k) ?? 0) + 1);
  }
  const cols = [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, n]) => ({ c: rgb(k & 255, (k >>> 8) & 255, (k >>> 16) & 255), n }));
  cols.forEach((o) => (o.l = luma(o.c)));
  const byL = [...cols].sort((a, b) => a.l - b.l);
  const dark = byL[0], bright = byL[byL.length - 1];
  const mids = cols.filter((o) => o !== dark && o !== bright && o.l > 0.25);
  const main = mids[0] ?? bright, sub = mids[1] ?? main;
  const lows = byL.filter((o) => o !== dark && o.l <= Math.min(main.l, sub.l) && o !== main && o !== sub);
  const pick = (i, fb) => lows[i]?.c ?? fb;
  const N1 = pick(0, dark.c), N2 = pick(1, N1), Gm = pick(2, N2);
  const pal = [dark.c, N1, N2, Gm, main.c, sub.c, bright.l > 0.8 ? bright.c : rgb(242, 245, 255)];
  palCache.set(name, pal);
  void info;
  return pal;
}
