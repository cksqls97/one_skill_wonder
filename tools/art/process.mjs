// 원본 픽셀 아트(assets/raw)를 게임용 스프라이트 시트로 바꾸는 후처리.
// 사용: node tools/art/process.mjs [번호들...]   (번호를 주지 않으면 전부)
// 1) 크로마키(#00FF00) 배경 제거  2) 프레임 분리  3) 도트 크기로 축소(칸마다 가장 많은 색)
// 4) 프레임 칸에 배치(캐릭터는 발 위치, 이펙트는 시트 공통 기준)  5) 시트 PNG + manifest.json 저장
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

/** src를 dst의 (dx, dy)에 복사 (벗어나는 부분은 자름) */
function blit(src, dst, dx, dy) {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const tx = x + dx;
      const ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= dst.width || ty >= dst.height) continue;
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

/** 프레임 칸을 가로로 이어 붙인 시트 */
function packStrip(frames, fw, fh) {
  const sheet = createImage(fw * frames.length, fh);
  frames.forEach((f, i) => blit(f.img, sheet, i * fw + f.dx, f.dy));
  return sheet;
}

function characterGroup(job) {
  if (job.template === 'player_anim') return 'player';
  for (const g of ['melee', 'ranged', 'boss']) if (job.name.includes(`_${g}_`)) return g;
  throw new Error(`캐릭터 그룹을 알 수 없음: ${job.name}`);
}

/** 적 시트의 프레임 수와 애니메이션 구간 */
function enemyLayout(job) {
  if (job.name.includes('idle_walk')) return { frames: 6, anims: { idle: [0, 1], walk: [2, 5] } };
  if (job.name.includes('_boss_')) return { frames: 4, anims: { attack: [0, 3] } };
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
  const target = cfg.heightOverrides[job.id] ?? g.height;
  const refHeight = median(boxes.map((b) => b.y1 - b.y0));
  const scale = target / refHeight;
  const frames = boxes.map((b) => {
    const small = downscale(img, b, scale);
    // 발(아래 20%)의 가로 중심을 칸 가운데에, 내용 아래를 기준선에 맞춤
    const dx = Math.round(g.frame / 2 - feetCenter(small));
    const dy = g.frame - g.baseline - small.height;
    return { img: small, dx, dy };
  });
  return {
    sheet: packStrip(frames, g.frame, g.frame),
    meta: {
      kind: 'character',
      frameWidth: g.frame,
      frameHeight: g.frame,
      frames: layout.frames,
      anims: layout.anims,
      originY: (g.frame - g.baseline) / g.frame,
      sourceScale: Number(scale.toFixed(4)),
    },
  };
}

function processEffect(job) {
  const frames = Number(job.vars.frames);
  const size = Number(job.vars.size);
  const img = loadRaw(job);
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
    const small = downscale(img, b, scale);
    const cx = (i + 0.5) * cellW;
    const dx = Math.round(size / 2 + (b.x0 - cx - ucx) * scale);
    const dy = Math.round(size / 2 + (b.y0 - ucy) * scale);
    return { img: small, dx, dy };
  });
  return {
    sheet: packStrip(out, size, size),
    meta: { kind: 'effect', frameWidth: size, frameHeight: size, frames, sourceScale: Number(scale.toFixed(4)) },
  };
}

function processIcon(job) {
  const size = cfg.icon.size;
  const img = loadRaw(job);
  // 아이콘은 테두리 안 정사각형: 열/행의 5% 이상이 불투명한 영역만
  const b = bbox(img, 0, img.width, Math.round(img.height * 0.05));
  const scale = size / Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const small = downscale(img, b, scale);
  const sheet = createImage(size, size);
  blit(small, sheet, Math.round((size - small.width) / 2), Math.round((size - small.height) / 2));
  return { sheet, meta: { kind: 'icon', frameWidth: size, frameHeight: size, frames: 1 } };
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
      const small = downscale(img, box, scale);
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
    const small = downscale(img, blobs[i], scale);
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
    const { sheet, meta } = processEffect(job);
    save(job.name, sheet, meta, job.id);
  } else if (job.template === 'icon') {
    const { sheet, meta } = processIcon(job);
    save(job.name, sheet, meta, job.id);
  }
}
if (want(cfg.tiles.id)) {
  const t = processTiles();
  save(t.key, t.sheet, t.meta, cfg.tiles.id);
}
if (want(cfg.ui.id)) for (const p of processUi()) save(p.key, p.sheet, p.meta, cfg.ui.id);

const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(manifestPath, JSON.stringify(sorted, null, 2) + '\n');
console.log(`manifest: ${Object.keys(sorted).length}개`);
