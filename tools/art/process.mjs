// 원본 픽셀 아트(assets/raw)를 게임용 스프라이트 시트로 바꾸는 후처리.
// 사용: node tools/art/process.mjs [번호들...]   (번호를 주지 않으면 전부)
// 1) 크로마키(#00FF00) 배경 제거  2) 프레임 분리  3) 도트 크기로 축소(칸마다 가장 많은 색)
// 4) 정리(팔레트 맞춤, 평평한 면의 잡색·외딴 점 제거, sprites.json의 cleanup)
// 5) 프레임 칸에 배치(캐릭터는 발 위치, 이펙트는 시트 공통 기준)  6) 시트 PNG + manifest.json 저장
// 7) 색 바꾼 시트(sprites.json recolors): 처리된 시트의 색상(hue)만 바꿔 새 시트로 (세팅별 변형 이펙트)
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createImage, decodePng, encodePng } from './png.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const jobs = JSON.parse(readFileSync(path.join(here, 'asset_jobs.json'), 'utf8'));
const cfg = JSON.parse(readFileSync(path.join(here, 'sprites.json'), 'utf8'));
const outDir = path.join(root, cfg.output);
const rawDir = path.join(root, 'assets/raw');

/**
 * 크로마키 녹색인가 (압축 노이즈 허용). 팔레트에는 순수 녹색이 없음.
 * 밝은 녹색 + 배경과 섞인 탁한 녹색(반투명 잔상, 외곽선 경계)도 배경으로 봄.
 * 민트(#00ffd5 계열)는 파랑이 녹색의 70% 이상이라 남음.
 */
function isKey(r, g, b) {
  if (g > 150 && r < 140 && b < 140 && g - Math.max(r, b) > 70) return true;
  return g > 60 && g > r + 40 && b < g * 0.62;
}

/** 배경을 투명하게. 남은 녹색 기(배경 번짐)는 팔레트의 유일한 녹색 계열인 민트 쪽으로 보정 */
function removeKey(img) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (isKey(d[i], d[i + 1], d[i + 2])) d[i + 3] = 0;
    else if (d[i + 1] > d[i + 2] && d[i + 1] > d[i] + 40) d[i + 2] = Math.max(d[i + 2], Math.round(d[i + 1] * 0.84));
  }
  return img;
}

const alphaAt = (img, x, y) => img.data[(y * img.width + x) * 4 + 3];

/** 열마다 불투명 픽셀 수 */
function columnCounts(img, y0 = 0, y1 = img.height) {
  const counts = new Array(img.width).fill(0);
  for (let x = 0; x < img.width; x++) for (let y = y0; y < y1; y++) if (alphaAt(img, x, y) > 0) counts[x]++;
  return counts;
}

/** 범위 안 불투명 영역의 경계 (노이즈: 열/행에 minCount개 미만이면 무시) */
function bbox(img, x0, x1, minCount = 2) {
  let left = Infinity;
  let right = -1;
  let top = Infinity;
  let bottom = -1;
  for (let x = x0; x < x1; x++) {
    let n = 0;
    for (let y = 0; y < img.height; y++) if (alphaAt(img, x, y) > 0) n++;
    if (n >= minCount) {
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  for (let y = 0; y < img.height; y++) {
    let n = 0;
    for (let x = x0; x < x1; x++) if (alphaAt(img, x, y) > 0) n++;
    if (n >= minCount) {
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0 || bottom < 0) return null;
  return { x0: left, x1: right + 1, y0: top, y1: bottom + 1 };
}

/**
 * 가로로 놓인 프레임 나누기: 빈 열이 가장 넓은 (frames - 1)곳을 경계로 씀.
 * 프레임 안의 작은 틈(떨어진 조각)보다 프레임 사이 간격이 넓다는 가정. 틈이 모자라면 균등 분할.
 */
function splitFrames(img, frames, { preferEqualCells = false } = {}) {
  const counts = columnCounts(img);
  const filled = counts.map((c) => c >= 2);
  const first = filled.indexOf(true);
  const last = filled.lastIndexOf(true);
  const gaps = [];
  for (let x = first; x <= last; x++) {
    if (!filled[x]) {
      const start = x;
      while (x <= last && !filled[x]) x++;
      gaps.push({ start, end: x, width: x - start });
    }
  }
  let cuts;
  if (gaps.length >= frames - 1) {
    cuts = gaps
      .sort((a, b) => b.width - a.width)
      .slice(0, frames - 1)
      .map((g) => Math.round((g.start + g.end) / 2))
      .sort((a, b) => a - b);
  } else {
    cuts = Array.from({ length: frames - 1 }, (_, i) => Math.round(first + ((last - first) * (i + 1)) / frames));
  }
  // 이펙트는 원본이 같은 폭의 칸에 그려져 있음: 틈으로 찾은 경계가 칸 경계에서 많이 벗어나면
  // (흩어진 조각 사이 틈을 경계로 잘못 고른 것) 균등 칸으로 나눔
  if (preferEqualCells) {
    const cellW = img.width / frames;
    const off = cuts.some((c, i) => Math.abs(c - (i + 1) * cellW) > cellW * 0.25);
    if (off) cuts = Array.from({ length: frames - 1 }, (_, i) => Math.round((i + 1) * cellW));
  }
  const edges = [0, ...cuts, img.width];
  return edges.slice(0, -1).map((x0, i) => ({ x0, x1: edges[i + 1] }));
}

/**
 * 축소: 출력 1칸 = 원본 1/scale 칸. 칸 안 불투명 비율이 낮으면 투명, 아니면 가장 많이 나온 색(5비트 묶음)의 평균.
 * 픽셀 아트의 경계가 흐려지지 않게 평균 대신 다수결을 씀.
 */
function downscale(img, box, scale) {
  const w = Math.max(1, Math.round((box.x1 - box.x0) * scale));
  const h = Math.max(1, Math.round((box.y1 - box.y0) * scale));
  const out = createImage(w, h);
  const step = 1 / scale;
  for (let oy = 0; oy < h; oy++) {
    for (let ox = 0; ox < w; ox++) {
      const sx0 = Math.floor(box.x0 + ox * step);
      const sx1 = Math.max(sx0 + 1, Math.floor(box.x0 + (ox + 1) * step));
      const sy0 = Math.floor(box.y0 + oy * step);
      const sy1 = Math.max(sy0 + 1, Math.floor(box.y0 + (oy + 1) * step));
      const buckets = new Map();
      let total = 0;
      let opaque = 0;
      for (let y = sy0; y < Math.min(sy1, img.height); y++) {
        for (let x = sx0; x < Math.min(sx1, img.width); x++) {
          total++;
          const o = (y * img.width + x) * 4;
          if (img.data[o + 3] === 0) continue;
          opaque++;
          const k = ((img.data[o] >> 3) << 10) | ((img.data[o + 1] >> 3) << 5) | (img.data[o + 2] >> 3);
          const b = buckets.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
          b.n++;
          b.r += img.data[o];
          b.g += img.data[o + 1];
          b.b += img.data[o + 2];
          buckets.set(k, b);
        }
      }
      if (total === 0 || opaque / total < 0.45) continue;
      let best = null;
      for (const b of buckets.values()) if (!best || b.n > best.n) best = b;
      const o = (oy * w + ox) * 4;
      out.data[o] = Math.round(best.r / best.n);
      out.data[o + 1] = Math.round(best.g / best.n);
      out.data[o + 2] = Math.round(best.b / best.n);
      out.data[o + 3] = 255;
    }
  }
  return out;
}

const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const PALETTE = (cfg.cleanup?.palette ?? []).map(hexRgb);
/** 종류별 그림 밀도 (sprites.json density). 크기 설정은 게임 좌표 기준이라 처리할 때 곱함 */
const densityOf = (kind) => cfg.density?.[kind] ?? 1;
const dense = (kind, n) => Math.round(n * densityOf(kind));
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/**
 * 축소 뒤 정리. 원본이 격자를 정확히 지키지 않아 축소하면 생기는 지저분함을 줄임.
 * - palette: 팔레트에서 가까운 색(paletteMaxDistance 안)으로 맞춤 (축소 평균으로 생긴 중간색 제거)
 * - speckle: 상하좌우 네 칸이 모두 같은 색인데 혼자 비슷한(speckleDistance 안) 다른 색인 점을 그 색으로
 *   (대각선에 같은 색이 있으면 의도한 체커보드 디더링으로 보고 그대로 둠)
 * - isolated: 주변 여덟 칸이 모두 투명한 외딴 점 제거 (이펙트는 불꽃 점이 의도일 수 있어 종류별로 끔)
 */
function cleanup(img, kind) {
  const c = cfg.cleanup;
  const rules = c?.kinds?.[kind];
  if (!rules) return img;
  const { width: w, height: h, data: d } = img;
  const at = (x, y) => (y * w + x) * 4;
  const opaque = (x, y) => x >= 0 && y >= 0 && x < w && y < h && d[at(x, y) + 3] > 0;
  const rgb = (x, y) => [d[at(x, y)], d[at(x, y) + 1], d[at(x, y) + 2]];
  if (rules.palette && PALETTE.length) {
    const max2 = c.paletteMaxDistance ** 2;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      const px = [d[i], d[i + 1], d[i + 2]];
      let best = null;
      let bd = Infinity;
      for (const p of PALETTE) {
        const dd = dist2(px, p);
        if (dd < bd) [best, bd] = [p, dd];
      }
      if (bd <= max2) d.set(best, i);
    }
  }
  if (rules.speckle) {
    const max2 = c.speckleDistance ** 2;
    const fixes = [];
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        if (!opaque(x, y)) continue;
        const ns = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
        if (!ns.every(([a, b]) => opaque(a, b))) continue;
        const n0 = rgb(...ns[0]);
        if (!ns.every(([a, b]) => dist2(rgb(a, b), n0) === 0)) continue;
        const self = rgb(x, y);
        // 대각선에 같은 색이 있으면 체커보드 디더링 무늬로 보고 그대로 둠
        const diag = [[x + 1, y + 1], [x - 1, y - 1], [x + 1, y - 1], [x - 1, y + 1]];
        if (diag.some(([a, b]) => opaque(a, b) && dist2(rgb(a, b), self) === 0)) continue;
        const dd = dist2(self, n0);
        if (dd > 0 && dd <= max2) fixes.push([at(x, y), n0]);
      }
    for (const [i, col] of fixes) d.set(col, i);
  }
  if (rules.isolated) {
    const remove = [];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!opaque(x, y)) continue;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && opaque(x + dx, y + dy)) n++;
        if (n === 0) remove.push(at(x, y));
      }
    for (const i of remove) d[i + 3] = 0;
  }
  return img;
}

/** src를 dst의 (dx, dy)에 복사 (dst 또는 clip 영역을 벗어나는 부분은 자름) */
function blit(src, dst, dx, dy, clip = { x0: 0, x1: dst.width, y0: 0, y1: dst.height }) {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const tx = x + dx;
      const ty = y + dy;
      if (tx < clip.x0 || ty < clip.y0 || tx >= clip.x1 || ty >= clip.y1) continue;
      const s = (y * src.width + x) * 4;
      if (src.data[s + 3] === 0) continue;
      const d = (ty * dst.width + tx) * 4;
      dst.data.set(src.data.subarray(s, s + 4), d);
    }
  }
}

/** 축소된 프레임에서 아래쪽(발) 불투명 픽셀들의 가로 중심 */
function feetCenter(img) {
  const from = Math.floor(img.height * 0.8);
  let sum = 0;
  let n = 0;
  for (let y = from; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3] > 0) {
        sum += x;
        n++;
      }
    }
  }
  return n ? sum / n : img.width / 2;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

function loadRaw(job) {
  const file = readdirSync(rawDir).find((f) => f.startsWith(`${job.id}_`) && f.endsWith('.png'));
  if (!file) throw new Error(`원본 없음: ${job.id}`);
  return removeKey(decodePng(readFileSync(path.join(rawDir, file))));
}

/**
 * 프레임 칸을 가로로 이어 붙인 시트. 각 프레임은 자기 칸 안에서만 그림
 * (칸보다 넓은 내용이 옆 칸으로 번지면 다음 프레임에 조각이 남음: 예전 베기 궤적 끝이 뒤통수 쪽에 보이던 문제)
 */
function packStrip(frames, fw, fh, name = '') {
  const sheet = createImage(fw * frames.length, fh);
  frames.forEach((f, i) => {
    const cut = f.dx < 0 || f.dy < 0 || f.dx + f.img.width > fw || f.dy + f.img.height > fh;
    if (cut) console.warn(`  경고: ${name} 프레임 ${i} 내용(${f.img.width}x${f.img.height})이 칸(${fw}x${fh})을 넘어 잘림`);
    blit(f.img, sheet, i * fw + f.dx, f.dy, { x0: i * fw, x1: (i + 1) * fw, y0: 0, y1: fh });
  });
  return sheet;
}

function characterGroup(job) {
  if (job.template === 'player_anim') return 'player';
  // 단계별 적 (2026-12-04): 작업에 그룹(boss·mob)을 적음
  if (job.group) return job.group;
  for (const g of ['melee', 'ranged', 'boss']) if (job.name.includes(`_${g}_`)) return g;
  throw new Error(`캐릭터 그룹을 알 수 없음: ${job.name}`);
}

/** 적 시트의 프레임 수와 애니메이션 구간 */
function enemyLayout(job) {
  if (job.name.includes('idle_walk')) return { frames: 6, anims: { idle: [0, 1], walk: [2, 5] } };
  if (characterGroup(job) === 'boss') return { frames: 4, anims: { attack: [0, 3] } };
  return { frames: 3, anims: { attack: [0, 2] } };
}

function processCharacter(job) {
  const group = characterGroup(job);
  const g = cfg.characters[group];
  const layout =
    job.template === 'player_anim'
      ? { frames: jobs.motions[job.motion].frames, anims: { [job.motion]: [0, jobs.motions[job.motion].frames - 1] } }
      : enemyLayout(job);
  const img = loadRaw(job);
  const cells = splitFrames(img, layout.frames);
  const boxes = cells.map((c) => bbox(img, c.x0, c.x1));
  const frameSize = dense('character', g.frame);
  // 칸 너비: 옆으로 긴 적(네발 로봇·긴 총)은 frameWidth로 가로만 넓힘 (세로·기준선은 그대로라 체력바·조준 위치 같음)
  const frameW = dense('character', g.frameWidth ?? g.frame);
  const baseline = dense('character', g.baseline);
  const target = dense('character', cfg.heightOverrides[job.id] ?? g.height);
  const refHeight = median(boxes.map((b) => b.y1 - b.y0));
  const scale = target / refHeight;
  const frames = boxes.map((b) => {
    const small = cleanup(downscale(img, b, scale), 'character');
    // 발(아래 20%)의 가로 중심을 칸 가운데에, 내용 아래를 기준선에 맞춤
    // 발을 가운데에 두면 칸 밖으로 밀리는 프레임(앞으로 뻗는 공격)은 칸 안으로 당김 (내용이 칸보다 좁을 때만)
    const centered = Math.round(frameW / 2 - feetCenter(small));
    const dx = small.width <= frameW ? Math.min(Math.max(centered, 0), frameW - small.width) : centered;
    const dy = frameSize - baseline - small.height;
    return { img: small, dx, dy };
  });
  return {
    sheet: packStrip(frames, frameW, frameSize, job.name),
    meta: {
      kind: 'character',
      frameWidth: frameW,
      frameHeight: frameSize,
      frames: layout.frames,
      anims: layout.anims,
      originY: (frameSize - baseline) / frameSize,
      density: densityOf('character'),
      sourceScale: Number(scale.toFixed(4)),
    },
  };
}

/**
 * 같은 높이의 줄 rows개로 그린 그림을 왼쪽 줄부터 옆으로 이어 한 줄 그림으로.
 * 줄 내용의 위·가운데·아래가 모두 첫 줄과 칸 높이의 ROW_ALIGN_TOLERANCE 넘게 다르면(생성 그림이 줄을 위아래 절반의
 * 같은 자리에 두지 않은 경우: 적 레이저 1301) 가운데를 첫 줄에 맞춰 옮김. 하나라도 맞으면(바닥에 붙어 자라는 이펙트 등) 그대로
 */
const ROW_ALIGN_TOLERANCE = 0.1;
function rowsToStrip(img, rows) {
  if (rows <= 1) return img;
  const h = Math.floor(img.height / rows);
  // 줄마다 내용의 세로 범위 (칸 안 좌표)
  const spans = Array.from({ length: rows }, (_, r) => {
    let y0 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      const row = (r * h + y) * img.width * 4;
      let n = 0;
      for (let x = 0; x < img.width; x++) if (img.data[row + x * 4 + 3] > 0) n++;
      if (n >= 2) { if (y0 < 0) y0 = y; y1 = y; }
    }
    return y0 < 0 ? [h / 2, h / 2] : [y0, y1];
  });
  const out = createImage(img.width * rows, h);
  for (let r = 0; r < rows; r++) {
    const [a0, a1] = spans[0], [b0, b1] = spans[r];
    const off = Math.min(Math.abs(b0 - a0), Math.abs(b1 - a1), Math.abs((b0 + b1 - a0 - a1) / 2));
    const shift = off > h * ROW_ALIGN_TOLERANCE ? Math.round((a0 + a1 - b0 - b1) / 2) : 0;
    for (let y = 0; y < h; y++) {
      const sy = y - shift;
      if (sy < 0 || sy >= h) continue;
      out.data.set(img.data.subarray((r * h + sy) * img.width * 4, ((r * h + sy) * img.width + img.width) * 4), (y * out.width + r * img.width) * 4);
    }
  }
  return out;
}

function processEffect(job) {
  const frames = Number(job.vars.frames);
  const size = dense('effect', Number(job.vars.size));
  // 여러 줄로 그린 원본(vars.rows, 2026-12-06 고프레임 다시 그리기: 프레임 2배를 2줄로)은 줄을 옆으로 이어 한 줄로 봄
  const img = rowsToStrip(loadRaw(job), Number(job.vars.rows ?? 1));
  const cells = splitFrames(img, frames, { preferEqualCells: true });
  const boxes = cells.map((c) => bbox(img, c.x0, c.x1));
  // 원본이 대체로 같은 폭의 칸에 그려졌으므로, 칸 중심 기준 좌표로 시트 공통 영역을 구함 (프레임 사이 위치 변화 유지)
  const cellW = img.width / frames;
  const local = boxes.map((b, i) => {
    const cx = (i + 0.5) * cellW;
    return { x0: b.x0 - cx, x1: b.x1 - cx, y0: b.y0, y1: b.y1 };
  });
  const ux0 = Math.min(...local.map((b) => b.x0));
  const ux1 = Math.max(...local.map((b) => b.x1));
  const uy0 = Math.min(...local.map((b) => b.y0));
  const uy1 = Math.max(...local.map((b) => b.y1));
  const scale = (size * cfg.effects.fill) / Math.max(ux1 - ux0, uy1 - uy0);
  const ucx = (ux0 + ux1) / 2;
  const ucy = (uy0 + uy1) / 2;
  const out = boxes.map((b, i) => {
    const small = cleanup(downscale(img, b, scale), 'effect');
    const cx = (i + 0.5) * cellW;
    const dx = Math.round(size / 2 + (b.x0 - cx - ucx) * scale);
    const dy = Math.round(size / 2 + (b.y0 - ucy) * scale);
    return { img: small, dx, dy };
  });
  const meta = { kind: 'effect', frameWidth: size, frameHeight: size, frames, density: densityOf('effect'), sourceScale: Number(scale.toFixed(4)) };
  // 고프레임으로 다시 그린 원본(줄 rows개 = 프레임 rows배)은 반복 이펙트의 한 바퀴 시간이 예전과 같도록 초당 프레임도 rows배
  const rows = Number(job.vars.rows ?? 1);
  if (rows > 1) meta.fps = FX_FPS * rows;
  return { sheet: packStrip(out, size, size, job.name), meta };
}

/**
 * pixelfx 이펙트 (tools/art/pixelfx.json, 2026-12-05): 원본 이펙트 그림을 기반으로 pixelfx가 강화한 시트.
 * 자료(tools/art/fxref/<이름>: 원본 그림을 처리한 게임 시트와 프레임 이미지)를 osw/enhance가 픽셀 그대로 그리고 그 위에
 * 사이 프레임·하얀 심·불꽃·잔상·빛을 더함. 재작성(spec.ref, 예: osw/basic-swing)은 원본을 참고해 같은 컨셉으로 새로 그린 이펙트. 칸 크기·위치는 원본과 같고(크기 조정 없음), 프레임은 원본의 tween배(기본 2).
 * 반복 이펙트는 원본 한 바퀴 시간(원본 프레임 수 ÷ visuals.json fxFps 14)을 지키도록 manifest fps를 적음.
 */
const pfx = JSON.parse(readFileSync(path.join(here, 'pixelfx.json'), 'utf8'));
const FX_FPS = 14;
let fxlib = null;
async function processPixelfx(job, spec) {
  fxlib ??= await import(pathToFileURL(path.join(root, pfx.dir, 'tools', 'lib', 'fxlib.mjs')).href);
  const fx = await fxlib.loadEffect(spec.id);
  // 강화(osw/enhance)는 options.ref, 재작성(원본을 참고해 새로 그린 이펙트)은 spec.ref로 원본 자료를 가리킴: 칸 크기·밀도는 원본과 같게
  const refName = spec.ref ?? spec.options.ref;
  const ref = JSON.parse(readFileSync(path.join(here, 'fxref', refName, 'ref.json'), 'utf8'));
  const loop = !!fx.meta.loop;
  const n = spec.frames ?? ref.frames * (spec.tween ?? pfx.tween);
  // 한 번짜리는 [0, duration)을, 반복은 한 바퀴를 n장으로
  const r = fxlib.renderFrames(fx, { fps: n / fx.meta.duration, options: spec.options ?? {}, bg: 'none', actor: false, ...(spec.seed !== undefined ? { seed: spec.seed } : {}) });
  const [ox, oy] = fx.meta.origin;
  const w = ref.frameWidth, h = ref.frameHeight, x0 = ox - w / 2, y0 = oy - h / 2;
  const sheet = createImage(w * n, h);
  r.frames.slice(0, n).forEach((f, i) => {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const si = ((y0 + y) * r.w + x0 + x) * 4;
        if (f.clear[si + 3] === 0) continue;
        const di = (y * w * n + i * w + x) * 4;
        for (let k = 0; k < 4; k++) sheet.data[di + k] = f.clear[si + k];
      }
  });
  const meta = { kind: 'effect', frameWidth: w, frameHeight: h, frames: n, density: ref.density, sourceScale: 1, source: `pixelfx:${spec.id}:${refName}` };
  if (loop) meta.fps = Number((n / (ref.frames / FX_FPS)).toFixed(3));
  return { sheet, meta };
}

function processIcon(job) {
  const size = cfg.icon.size;
  const img = loadRaw(job);
  // 아이콘은 테두리 안 정사각형: 열/행의 5% 이상이 불투명한 영역만
  const b = bbox(img, 0, img.width, Math.round(img.height * 0.05));
  const scale = size / Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const small = cleanup(downscale(img, b, scale), 'icon');
  const sheet = createImage(size, size);
  blit(small, sheet, Math.round((size - small.width) / 2), Math.round((size - small.height) / 2));
  return { sheet, meta: { kind: 'icon', frameWidth: size, frameHeight: size, frames: 1 } };
}

/** 환경 소품·건물 벽: 한 장. 내용 높이를 vars.height(도트)에 맞추고, 아래 가운데를 기준점으로 */
function processProp(job) {
  const img = loadRaw(job);
  const b = bbox(img, 0, img.width);
  const scale = dense('prop', Number(job.vars.height)) / (b.y1 - b.y0);
  const sheet = cleanup(downscale(img, b, scale), 'prop');
  return { sheet, meta: { kind: 'prop', frameWidth: sheet.width, frameHeight: sheet.height, frames: 1, originY: 1, density: densityOf('prop'), sourceScale: Number(scale.toFixed(4)) } };
}

function processTiles() {
  const t = cfg.tiles;
  const img = decodePng(readFileSync(path.join(rawDir, readdirSync(rawDir).find((f) => f.startsWith(`${t.id}_`)))));
  const cw = img.width / t.columns;
  const ch = img.height / t.rows;
  const sheet = createImage(t.size * t.columns, t.size * t.rows);
  for (let r = 0; r < t.rows; r++) {
    for (let c = 0; c < t.columns; c++) {
      // 칸 사이 검은 구분선을 피해 안쪽만 사용
      const ix = cw * t.inset;
      const iy = ch * t.inset;
      const box = { x0: Math.round(c * cw + ix), x1: Math.round((c + 1) * cw - ix), y0: Math.round(r * ch + iy), y1: Math.round((r + 1) * ch - iy) };
      const scale = t.size / (box.x1 - box.x0);
      const small = cleanup(downscale(img, box, scale), 'tiles');
      blit(small, sheet, c * t.size, r * t.size);
    }
  }
  return { key: t.key, sheet, meta: { kind: 'tiles', frameWidth: t.size, frameHeight: t.size, frames: t.columns * t.rows, columns: t.columns } };
}

/** UI 시트: 떨어진 덩어리마다 하나의 이미지 */
function processUi() {
  const u = cfg.ui;
  const img = removeKey(decodePng(readFileSync(path.join(rawDir, readdirSync(rawDir).find((f) => f.startsWith(`${u.id}_`))))));
  // 연결된 불투명 영역(4방향) 찾기
  const seen = new Uint8Array(img.width * img.height);
  const blobs = [];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = y * img.width + x;
      if (seen[i] || alphaAt(img, x, y) === 0) continue;
      const stack = [i];
      seen[i] = 1;
      let b = { x0: x, x1: x + 1, y0: y, y1: y + 1, n: 0 };
      while (stack.length) {
        const j = stack.pop();
        const jx = j % img.width;
        const jy = (j - jx) / img.width;
        b.n++;
        b = { ...b, x0: Math.min(b.x0, jx), x1: Math.max(b.x1, jx + 1), y0: Math.min(b.y0, jy), y1: Math.max(b.y1, jy + 1) };
        for (const [nx, ny] of [[jx + 1, jy], [jx - 1, jy], [jx, jy + 1], [jx, jy - 1]]) {
          if (nx < 0 || ny < 0 || nx >= img.width || ny >= img.height) continue;
          const k = ny * img.width + nx;
          if (!seen[k] && alphaAt(img, nx, ny) > 0) {
            seen[k] = 1;
            stack.push(k);
          }
        }
      }
      if (b.n > 500) blobs.push(b);
    }
  }
  // 위→아래(행 묶음), 왼→오 순서
  blobs.sort((a, b) => (Math.abs(a.y0 - b.y0) < 60 ? a.x0 - b.x0 : a.y0 - b.y0));
  if (blobs.length !== u.parts.length) throw new Error(`UI 덩어리 ${blobs.length}개, 설정의 부품 ${u.parts.length}개`);
  const ref = blobs[u.parts.indexOf(u.reference.part)];
  const scale = u.reference.width / (ref.x1 - ref.x0);
  return u.parts.map((name, i) => {
    const small = cleanup(downscale(img, blobs[i], scale), 'ui');
    return { key: `ui_${name}`, sheet: small, meta: { kind: 'ui', frameWidth: small.width, frameHeight: small.height, frames: 1 } };
  });
}

// ---- 실행 ----
const only = new Set(process.argv.slice(2));
const want = (id) => only.size === 0 || only.has(id);
mkdirSync(outDir, { recursive: true });
const manifestPath = path.join(outDir, 'manifest.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};
const save = (key, sheet, meta, id) => {
  writeFileSync(path.join(outDir, `${key}.png`), encodePng(sheet));
  manifest[key] = { file: `${key}.png`, source: id, ...meta };
  console.log(`${id} → ${key}.png ${sheet.width}x${sheet.height} (${meta.frames}프레임)`);
};

for (const job of jobs.jobs) {
  if (!want(job.id)) continue;
  if (job.template === 'player_anim' || job.template === 'enemy' || job.template === 'enemy_ref') {
    const { sheet, meta } = processCharacter(job);
    save(job.name, sheet, meta, job.id);
  } else if (job.template === 'effect') {
    // pixelfx를 끄면(enabled false, 2026-12-06) 원본 그림이 없는 keep 이펙트만 pixelfx로
    const spec = pfx.enabled === false && !pfx.keep?.includes(job.name) ? undefined : pfx.effects[job.name];
    const { sheet, meta } = spec ? await processPixelfx(job, spec) : processEffect(job);
    save(job.name, sheet, meta, job.id);
  } else if (job.template === 'icon' || job.template === 'item_icon') {
    // item_icon: 장비 부위 아이콘 (밝은 금속색으로 그려 게임에서 세트 색으로 물들임)
    const { sheet, meta } = processIcon(job);
    save(job.name, sheet, meta, job.id);
  } else if (job.template === 'prop' || job.template === 'banner') {
    // banner: 던전 카드 그림 (소품과 같이 높이 기준 축소)
    const { sheet, meta } = processProp(job);
    save(job.name, sheet, meta, job.id);
  }
}
if (want(cfg.tiles.id)) {
  const t = processTiles();
  save(t.key, t.sheet, t.meta, cfg.tiles.id);
}
if (want(cfg.ui.id)) for (const p of processUi()) save(p.key, p.sheet, p.meta, cfg.ui.id);

// 색 바꾼 시트: 채도가 있고 너무 어둡지 않은 픽셀의 색상만 목표 색으로 (흰 중심, 어두운 외곽선·바탕, 밝기·채도는 유지). 매번 다시 만듦
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb(h, s, l) {
  if (s === 0) return [l, l, l].map((v) => Math.round(v * 255));
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255));
}
for (const rc of cfg.recolors ?? []) {
  const src = manifest[rc.from];
  if (!src) throw new Error(`recolors: 원본 시트 ${rc.from} 없음`);
  const img = decodePng(readFileSync(path.join(outDir, src.file)));
  const [th] = rgbToHsl(...hexRgb(rc.color));
  // 2색(color2): 바꿀 픽셀 중 어두운 쪽(recolorSplitShare 비율)은 주색, 밝은 쪽은 보조색.
  // 픽셀 아트는 밝기가 단계로 나뉘어 있으므로 단계 사이에서 끊어 경계가 지저분해지지 않게 함
  const [th2] = rc.color2 ? rgbToHsl(...hexRgb(rc.color2)) : [th];
  const targets = [];
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] === 0) continue;
    const [, s, l] = rgbToHsl(img.data[i], img.data[i + 1], img.data[i + 2]);
    // 채도가 낮거나(흰 중심, 회색) 어두운(외곽선, 아이콘 바탕) 픽셀은 그대로
    if (s < cfg.recolorMinSaturation || l < cfg.recolorMinLightness) continue;
    targets.push([i, s, l]);
  }
  let split = Infinity;
  if (rc.color2 && targets.length) {
    const levels = [...new Set(targets.map((t) => t[2]))].sort((a, b) => a - b);
    const share = cfg.recolorSplitShare ?? 0.5;
    let best = Infinity;
    // 밝기 단계 사이 경계 중 주색 비율이 share에 가장 가까운 곳 (양쪽에 최소 한 단계)
    for (let k = 1; k < levels.length; k++) {
      const below = targets.filter((t) => t[2] < levels[k]).length / targets.length;
      if (Math.abs(below - share) < best) {
        best = Math.abs(below - share);
        split = levels[k];
      }
    }
  }
  for (const [i, s, l] of targets) img.data.set(hslToRgb(l >= split ? th2 : th, s, l), i);
  writeFileSync(path.join(outDir, `${rc.to}.png`), encodePng(img));
  manifest[rc.to] = { ...src, file: `${rc.to}.png`, source: `recolor:${rc.from}` };
}
if ((cfg.recolors ?? []).length) console.log(`색 바꾼 시트: ${cfg.recolors.length}개`);

const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(manifestPath, JSON.stringify(sorted, null, 2) + '\n');
console.log(`manifest: ${Object.keys(sorted).length}개`);
