// 이펙트 갤러리 (디버그 페이지 fx.html): 게임 이펙트 시트를 한 화면에서 원본(pixelfx 이전)·현재·세팅 색으로 나란히 재생.
// 블룸·더하기 합성은 data/visuals.json render 설정을 캔버스로 흉내 낸 근사이고, 판정·게임 코드와는 무관합니다.
import visualsJson from '../../data/visuals.json';

interface SheetMeta {
  file: string;
  kind: string;
  frameWidth: number;
  frameHeight: number;
  frames: number;
  fps?: number;
  source?: string;
}
interface RefMeta {
  frames: number;
  frameWidth: number;
  frameHeight: number;
}
interface FxDef {
  sheet: string;
  mode?: string;
  alpha?: number;
}
interface VisualsLike {
  fxFps: number;
  fx: Record<string, FxDef>;
  variants: Record<string, Record<string, Record<string, { sheet: string }>>>;
  render: { bloom: { threshold: number; blurRadius: number; amount: number } };
}
const V = visualsJson as unknown as VisualsLike;

const refMetas = import.meta.glob('/tools/art/fxref/*/ref.json', { eager: true, import: 'default' }) as Record<string, RefMeta>;
const refUrls = import.meta.glob('/tools/art/fxref/*/sheet.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const refOf = (name: string): { meta: RefMeta; url: string } | undefined => {
  const meta = refMetas[`/tools/art/fxref/${name}/ref.json`];
  const url = refUrls[`/tools/art/fxref/${name}/sheet.png`];
  return meta && url ? { meta, url } : undefined;
};

/** 화면 묶음: 이름에 든 낱말로 스킬을 가름 (궁극기·적 공격이 먼저) */
const GROUPS: [string, string, RegExp][] = [
  ['basic', '기본 베기', /basic/],
  ['wave', '검기 날리기', /wave/],
  ['whirl', '회오리 베기', /whirl|cyclone/],
  ['iaido', '발도 일섬', /iaido/],
  ['barrage', '천공 연격', /barrage/],
  ['dash', '섬광 돌진', /dash/],
  ['orbit', '부유검', /orbit/],
  ['ult', '궁극기', /^fx_ult|^ult_/],
  ['enemy', '적 공격', /enemy/],
  ['etc', '공통', /./],
];
const groupOf = (name: string): string => {
  if (/^fx_ult|^ult_/.test(name)) return 'ult';
  if (/enemy/.test(name)) return 'enemy';
  return GROUPS.find(([, , re]) => re.test(name))![0];
};
const DIR_KO: Record<string, string> = { a: 'a 세팅 색', b: 'b 세팅 색' };

// 게임과 같은 재생 규칙 (DungeonScene.placeFx): once는 수명 동안 프레임을 고르게, 0.7부터 사라짐
const FADE_FROM = 0.7;
const ONCE_PAUSE = 0.35;
const TILE_SHEET = 'tiles_street';

interface Settings {
  size: number;
  speed: number;
  dur: number;
  bloom: boolean;
  blend: 'add' | 'normal';
  bg: 'floor' | 'black' | 'gray';
  original: boolean;
  recolor: boolean;
  strip: boolean;
  search: string;
}
const SETTINGS_KEY = 'projectone.fxgallery';
const NOTES_KEY = 'projectone.fxgallery.notes';
const defaults: Settings = { size: 192, speed: 1, dur: 0.42, bloom: true, blend: 'add', bg: 'floor', original: true, recolor: true, strip: false, search: '' };
const S: Settings = { ...defaults, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>) };
const notes: Record<string, string> = JSON.parse(localStorage.getItem(NOTES_KEY) ?? '{}') as Record<string, string>;
const save = (): void => localStorage.setItem(SETTINGS_KEY, JSON.stringify(S));

interface Sheet {
  img: HTMLImageElement;
  frames: number;
  fw: number;
  fh: number;
  /** 반복 이펙트의 초당 프레임 (없으면 once) */
  loopFps?: number;
  bloom?: HTMLCanvasElement;
}
interface Cell {
  canvas: HTMLCanvasElement;
  strip: HTMLCanvasElement;
  sheet: Sheet;
}
interface Row {
  el: HTMLElement;
  name: string;
  cells: Cell[];
  visible: boolean;
}

const loadImage = (url: string): Promise<HTMLImageElement> =>
  new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error(url));
    img.src = url;
  });

/** 블룸 근사: 밝기 threshold 이상인 픽셀만 남겨 흐리게 (시트 좌표, 한 번만 계산) */
function bloomOf(sh: Sheet): HTMLCanvasElement {
  if (sh.bloom) return sh.bloom;
  const w = sh.img.width, h = sh.img.height;
  const src = document.createElement('canvas');
  src.width = w;
  src.height = h;
  const c = src.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(sh.img, 0, 0);
  const d = c.getImageData(0, 0, w, h);
  const th = V.render.bloom.threshold;
  for (let i = 0; i < d.data.length; i += 4) {
    const lum = (0.299 * d.data[i]! + 0.587 * d.data[i + 1]! + 0.114 * d.data[i + 2]!) / 255;
    if (lum < th) d.data[i + 3] = 0;
  }
  c.putImageData(d, 0, 0);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const o = out.getContext('2d')!;
  // 게임은 화면 픽셀 기준 blurRadius × 여러 번 흐림. 시트 1px ≈ 화면 1.25px이라 시트 기준으로 약간 크게
  o.filter = `blur(${V.render.bloom.blurRadius * 1.25}px)`;
  o.drawImage(src, 0, 0);
  sh.bloom = out;
  return out;
}

let tile: HTMLImageElement | undefined;

function paintBg(c: CanvasRenderingContext2D, w: number, h: number): void {
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
  c.fillStyle = S.bg === 'gray' ? '#5a5f6b' : S.bg === 'black' ? '#000' : '#0e1119';
  c.fillRect(0, 0, w, h);
  if (S.bg === 'floor' && tile) {
    // 이펙트 시트 128px = 게임 64px, 바닥 타일 32px = 게임 32px → 화면에서 타일 한 칸 = 칸 크기 / 2
    const t = S.size / 2;
    c.imageSmoothingEnabled = false;
    for (let y = 0; y < h; y += t) for (let x = 0; x < w; x += t) c.drawImage(tile, 0, 0, 32, 32, x, y, t, t);
    c.fillStyle = 'rgba(8,10,18,0.35)';
    c.fillRect(0, 0, w, h);
  }
}

function drawFrame(c: CanvasRenderingContext2D, sh: Sheet, frame: number, x: number, y: number, w: number, alpha: number): void {
  const h = (w * sh.fh) / sh.fw;
  const oy = y + (w - h) / 2;
  c.imageSmoothingEnabled = false;
  c.globalCompositeOperation = S.blend === 'add' ? 'lighter' : 'source-over';
  c.globalAlpha = alpha;
  c.drawImage(sh.img, frame * sh.fw, 0, sh.fw, sh.fh, x, oy, w, h);
  if (S.bloom) {
    c.imageSmoothingEnabled = true;
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = alpha * V.render.bloom.amount;
    c.drawImage(bloomOf(sh), frame * sh.fw, 0, sh.fw, sh.fh, x, oy, w, h);
  }
}

function drawCell(cell: Cell, t: number): void {
  const { canvas, sheet: sh } = cell;
  const c = canvas.getContext('2d')!;
  paintBg(c, canvas.width, canvas.height);
  let frame: number, alpha = 0.95;
  if (sh.loopFps) frame = Math.floor(t * sh.loopFps) % sh.frames;
  else {
    const u = (t % (S.dur + ONCE_PAUSE)) / S.dur;
    if (u >= 1) return;
    frame = Math.min(sh.frames - 1, Math.floor(u * sh.frames));
    if (u > FADE_FROM) alpha *= 1 - (u - FADE_FROM) / (1 - FADE_FROM);
  }
  drawFrame(c, sh, frame, 0, 0, canvas.width, alpha);
}

function drawStrip(cell: Cell): void {
  const { strip, sheet: sh } = cell;
  const cw = Math.round(S.size * 0.5 * devicePixelRatio);
  strip.width = cw * sh.frames;
  strip.height = cw;
  strip.style.width = `${strip.width / devicePixelRatio}px`;
  strip.style.height = `${cw / devicePixelRatio}px`;
  const c = strip.getContext('2d')!;
  paintBg(c, strip.width, strip.height);
  for (let i = 0; i < sh.frames; i++) drawFrame(c, sh, i, i * cw, 0, cw, 0.95);
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
  c.fillStyle = 'rgba(255,255,255,0.15)';
  for (let i = 1; i < sh.frames; i++) c.fillRect(i * cw, 0, 1, cw);
}

const css = `
body { margin: 0; background: #0b0d13; color: #d8dde8; font: 13px system-ui, sans-serif; }
header { position: sticky; top: 0; z-index: 2; background: #141823ee; border-bottom: 1px solid #2a3040; padding: 8px 14px; }
header h1 { font-size: 16px; margin: 0 12px 0 0; display: inline; }
header .bar { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; margin-top: 6px; }
header label { white-space: nowrap; }
header select, header input, header button { background: #1d2230; color: #d8dde8; border: 1px solid #3a4256; border-radius: 4px; padding: 2px 6px; font: inherit; }
header button { cursor: pointer; }
header button.main { background: #2b5cff; border-color: #2b5cff; color: #fff; }
nav a { color: #7fd6ff; margin-right: 10px; text-decoration: none; }
.note { color: #8a93a8; font-size: 12px; margin-top: 4px; }
h2 { margin: 22px 14px 6px; font-size: 15px; color: #ffd36e; }
.row { display: flex; gap: 14px; padding: 10px 14px; border-top: 1px solid #1c2130; align-items: flex-start; }
.info { width: 230px; flex: none; }
.info .name { font-weight: 600; color: #fff; word-break: break-all; cursor: pointer; }
.info .name:hover { color: #7fd6ff; }
.info .sub { color: #8a93a8; font-size: 11px; margin: 2px 0 6px; word-break: break-all; }
.info textarea { width: 100%; box-sizing: border-box; height: 54px; background: #11141c; color: #e8ecf5; border: 1px solid #2e3548; border-radius: 4px; font: 12px system-ui; resize: vertical; }
.info textarea.has { border-color: #ffb547; }
.cells { display: flex; flex-wrap: wrap; gap: 10px; }
.cell { display: flex; flex-direction: column; gap: 3px; }
.cell .lab { font-size: 11px; color: #9aa3b8; }
.cell .lab.cur { color: #7fffd0; }
.cell canvas { display: block; border-radius: 3px; image-rendering: pixelated; }
.hidden { display: none !important; }
`;

async function main(): Promise<void> {
  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);
  const manifest = (await (await fetch('/assets/sprites/manifest.json')).json()) as Record<string, SheetMeta>;
  tile = await loadImage(`/assets/sprites/${manifest[TILE_SHEET]!.file}`).catch(() => undefined);

  // 시트마다 쓰는 게임 이펙트 키 (fx, 세팅별 variants)
  const usage = new Map<string, Set<string>>();
  const loopSheets = new Set<string>();
  const use = (sheet: string, label: string, loop: boolean): void => {
    if (!usage.has(sheet)) usage.set(sheet, new Set());
    usage.get(sheet)!.add(label);
    if (loop) loopSheets.add(sheet);
  };
  for (const [key, d] of Object.entries(V.fx)) use(d.sheet, key, d.mode === 'loop');
  for (const [skill, dirs] of Object.entries(V.variants))
    for (const [dir, keys] of Object.entries(dirs))
      for (const [key, d] of Object.entries(keys)) use(d.sheet, `${key} (${skill.replace('skill_', '')} ${dir})`, V.fx[key]?.mode === 'loop');

  const effects = Object.entries(manifest).filter(([, m]) => m.kind === 'effect');
  const recolorsOf = new Map<string, string[]>();
  for (const [name, m] of effects) {
    const base = m.source?.startsWith('recolor:') ? m.source.slice('recolor:'.length) : undefined;
    if (base) recolorsOf.set(base, [...(recolorsOf.get(base) ?? []), name]);
  }
  const bases = effects.filter(([, m]) => !m.source?.startsWith('recolor:')).map(([n]) => n);

  const header = document.createElement('header');
  header.innerHTML = `
    <h1>이펙트 갤러리</h1><span class="note" id="count"></span>
    <div class="bar">
      <label>크기 <select id="size"><option value="128">작게</option><option value="192">보통</option><option value="256">크게</option><option value="384">아주 크게</option></select></label>
      <label>속도 <select id="speed"><option value="1">게임 속도</option><option value="0.5">0.5배</option><option value="0.25">0.25배</option><option value="0.1">0.1배</option></select></label>
      <label>1회 재생 시간 <select id="dur"><option value="0.3">0.3초</option><option value="0.42">0.42초</option><option value="0.6">0.6초</option><option value="1">1초</option></select></label>
      <label><input type="checkbox" id="bloom"> 블룸(근사)</label>
      <label>합성 <select id="blend"><option value="add">더하기 (게임)</option><option value="normal">보통</option></select></label>
      <label>배경 <select id="bg"><option value="floor">게임 바닥</option><option value="black">검정</option><option value="gray">회색</option></select></label>
      <label><input type="checkbox" id="original"> 원본(예전 그림)</label>
      <label><input type="checkbox" id="recolor"> 세팅 색</label>
      <label><input type="checkbox" id="strip"> 프레임 펼치기</label>
      <label>찾기 <input id="search" size="14" placeholder="이름·키"></label>
      <button class="main" id="copy">메모 모아 복사</button>
      <button id="clear">메모 지우기</button>
    </div>
    <nav class="bar" id="nav"></nav>
    <div class="note">블룸·합성은 data/visuals.json render 값을 흉내 낸 근사입니다. 실제 게임은 크기가 상황마다 다르고, 이펙트가 많으면 자동으로 옅어집니다. 1회 이펙트의 실제 수명은 상황마다 다릅니다. 이름을 누르면 복사되고, 메모를 적어 "메모 모아 복사"로 한 번에 전달할 수 있습니다.</div>`;
  document.body.appendChild(header);
  const $ = <T extends HTMLElement>(id: string): T => header.querySelector<T>(`#${id}`)!;

  const rows: Row[] = [];
  const observer = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const row = rows.find((r) => r.el === e.target);
      if (row) row.visible = e.isIntersecting;
    }
  }, { rootMargin: '200px' });

  const sheetCache = new Map<string, Promise<Sheet>>();
  const sheetOf = (key: string, url: string, frames: number, fw: number, fh: number, loopFps?: number): Promise<Sheet> => {
    if (!sheetCache.has(key)) sheetCache.set(key, loadImage(url).then((img) => ({ img, frames, fw, fh, loopFps })));
    return sheetCache.get(key)!;
  };

  const nav = $('nav');
  for (const [gid, gname] of GROUPS) {
    const names = bases.filter((n) => groupOf(n) === gid).sort();
    if (names.length === 0) continue;
    nav.insertAdjacentHTML('beforeend', `<a href="#g_${gid}">${gname} (${names.length})</a>`);
    const h2 = document.createElement('h2');
    h2.id = `g_${gid}`;
    h2.textContent = gname;
    document.body.appendChild(h2);

    for (const name of names) {
      const m = manifest[name]!;
      const recolors = recolorsOf.get(name) ?? [];
      const loop = loopSheets.has(name) || recolors.some((r) => loopSheets.has(r)) || m.fps !== undefined;
      const fps = loop ? m.fps ?? V.fxFps : undefined;
      const keys = [name, ...recolors].flatMap((s) => [...(usage.get(s) ?? [])]);
      const el = document.createElement('div');
      el.className = 'row';
      el.dataset.search = `${name} ${recolors.join(' ')} ${keys.join(' ')}`.toLowerCase();
      const ref = refOf(name);
      el.innerHTML = `<div class="info"><div class="name" title="눌러서 이름 복사">${name}</div>
        <div class="sub">${loop ? '반복' : '1회'} · ${m.frames}프레임${m.source?.startsWith('pixelfx') ? ' · pixelfx' : ''}${keys.length ? ` · 쓰는 곳: ${keys.join(', ')}` : ' · (쓰는 곳 없음)'}</div>
        <textarea placeholder="메모 (예: 너무 둥긂, 더 길게)"></textarea></div><div class="cells"></div>`;
      const ta = el.querySelector('textarea')!;
      ta.value = notes[name] ?? '';
      ta.classList.toggle('has', ta.value.trim() !== '');
      ta.addEventListener('input', () => {
        notes[name] = ta.value;
        if (!ta.value.trim()) delete notes[name];
        ta.classList.toggle('has', ta.value.trim() !== '');
        localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
      });
      el.querySelector('.name')!.addEventListener('click', () => void navigator.clipboard.writeText(name));
      const cellsEl = el.querySelector('.cells')!;
      const row: Row = { el, name, cells: [], visible: false };

      const addCell = async (label: string, cls: string, sheet: Promise<Sheet>): Promise<void> => {
        const wrap = document.createElement('div');
        wrap.className = `cell ${cls}`;
        wrap.innerHTML = `<div class="lab ${cls === 'cur' ? 'cur' : ''}">${label}</div>`;
        const canvas = document.createElement('canvas');
        const strip = document.createElement('canvas');
        wrap.append(canvas, strip);
        cellsEl.appendChild(wrap);
        const cell: Cell = { canvas, strip, sheet: await sheet };
        row.cells.push(cell);
        sizeCell(cell);
      };
      if (ref) {
        // 예전 그림의 반복 속도: pixelfx 반복 시트는 예전 한 바퀴 시간에 맞췄으므로 같은 시간에 예전 프레임 수
        const refFps = fps !== undefined ? (ref.meta.frames * fps) / m.frames : undefined;
        void addCell(`원본 (${ref.meta.frames}프레임)`, 'orig', sheetOf(`ref:${name}`, ref.url, ref.meta.frames, ref.meta.frameWidth, ref.meta.frameHeight, refFps));
      }
      void addCell('현재', 'cur', sheetOf(name, `/assets/sprites/${m.file}`, m.frames, m.frameWidth, m.frameHeight, fps));
      for (const r of recolors.sort()) {
        const rm = manifest[r]!;
        const suffix = r.slice(r.indexOf('__') + 2);
        const dir = suffix.slice(-1);
        void addCell(`${suffix.slice(0, -2)} ${DIR_KO[dir] ?? suffix}`, 'recolor', sheetOf(r, `/assets/sprites/${rm.file}`, rm.frames, rm.frameWidth, rm.frameHeight, fps));
      }
      document.body.appendChild(el);
      rows.push(row);
      observer.observe(el);
    }
  }

  function sizeCell(cell: Cell): void {
    const px = Math.round(S.size * devicePixelRatio);
    cell.canvas.width = cell.canvas.height = px;
    cell.canvas.style.width = cell.canvas.style.height = `${S.size}px`;
    cell.strip.classList.toggle('hidden', !S.strip);
    if (S.strip) drawStrip(cell);
  }

  function applyView(): void {
    const q = S.search.trim().toLowerCase();
    let shown = 0;
    for (const row of rows) {
      const hide = q !== '' && !row.el.dataset.search!.includes(q);
      row.el.classList.toggle('hidden', hide);
      if (!hide) shown++;
      row.el.querySelectorAll('.cell.orig').forEach((e) => e.classList.toggle('hidden', !S.original));
      row.el.querySelectorAll('.cell.recolor').forEach((e) => e.classList.toggle('hidden', !S.recolor));
      for (const cell of row.cells) sizeCell(cell);
    }
    $('count').textContent = `이펙트 ${shown}개 · 메모 ${Object.keys(notes).length}개`;
  }

  // 조작 연결
  const bindSelect = (id: keyof Settings, num: boolean): void => {
    const el = $<HTMLSelectElement>(id);
    el.value = String(S[id]);
    el.addEventListener('change', () => {
      (S as unknown as Record<string, unknown>)[id] = num ? Number(el.value) : el.value;
      save();
      applyView();
    });
  };
  bindSelect('size', true);
  bindSelect('speed', true);
  bindSelect('dur', true);
  bindSelect('blend', false);
  bindSelect('bg', false);
  for (const id of ['bloom', 'original', 'recolor', 'strip'] as const) {
    const el = $<HTMLInputElement>(id);
    el.checked = S[id];
    el.addEventListener('change', () => {
      S[id] = el.checked;
      save();
      applyView();
    });
  }
  const search = $<HTMLInputElement>('search');
  search.value = S.search;
  search.addEventListener('input', () => {
    S.search = search.value;
    save();
    applyView();
  });
  $('copy').addEventListener('click', () => {
    const lines = Object.entries(notes)
      .filter(([, v]) => v.trim())
      .map(([k, v]) => `- ${k}: ${v.trim().replace(/\n+/g, ' / ')}`);
    void navigator.clipboard.writeText(lines.length ? `이펙트 피드백\n${lines.join('\n')}` : '');
    $('copy').textContent = `복사됨 (${lines.length}개)`;
    setTimeout(() => ($('copy').textContent = '메모 모아 복사'), 1500);
  });
  $('clear').addEventListener('click', () => {
    if (!confirm('메모를 모두 지울까요?')) return;
    for (const k of Object.keys(notes)) delete notes[k];
    localStorage.setItem(NOTES_KEY, '{}');
    document.querySelectorAll('textarea').forEach((t) => {
      t.value = '';
      t.classList.remove('has');
    });
    applyView();
  });

  // 시트가 모두 실린 뒤 보기 적용 (프레임 펼치기·숨김)
  await Promise.allSettled([...sheetCache.values()]);
  applyView();
  const t0 = performance.now();
  const tick = (): void => {
    const t = ((performance.now() - t0) / 1000) * S.speed;
    for (const row of rows) if (row.visible && !row.el.classList.contains('hidden')) for (const cell of row.cells) if (!cell.canvas.parentElement!.classList.contains('hidden')) drawCell(cell, t);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

void main();
