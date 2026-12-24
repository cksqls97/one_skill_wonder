// 일시 정지 메뉴 (Esc, HTML 오버레이). 2026-12-16 다시 만듦: 게임 화면 위에 맞춰 뜨는 메뉴 → 옵션(탭) · 조작법 · 확인 화면.
// 화면(씬)은 openMenu로 열고, 열려 있는 동안(menuOpen)은 자기 입력을 받지 않고 전투를 멈춥니다.
// 키보드: ↑↓ 고르기, ←→ 값 바꾸기, Enter 확인, Q/E 탭, Esc 뒤로(첫 화면이면 닫기). 마우스도 같음.
import { isMuted, toggleMute } from './audio';
import { isMusicOff, refreshMusic, toggleMusic } from './music';
import { DAMAGE_FORMATS, formatDamage, visualsConfig as V, type DamageFormat } from './scenes/visuals';
import { getBattleView, getFxOpacity, getMusicVolume, getNotation, getSfxVolume, setBattleView, setFxOpacity, setMusicVolume, setNotation, setSfxVolume } from './settings';

/** 확인 화면 한 줄의 색 */
export type MenuTone = 'text' | 'dim' | 'gold' | 'soul' | 'warn';

/** 확인 화면 (로그아웃할까요? …): 열 때마다 내용을 새로 만듦 */
export interface MenuConfirm {
  title: string;
  sub?: string;
  lines: { text: string; tone?: MenuTone }[];
  /** 확정 버튼 글자 (Enter) */
  yes: string;
}

/** 첫 화면의 항목 (로그아웃, 로그아웃 화면으로 …). key가 있으면 첫 화면에서 그 키로도 실행 */
export interface MenuAction {
  label: string;
  key?: string;
  hint?: string;
  /** 되돌릴 수 없는 항목 (붉게) */
  danger?: boolean;
  /** 있으면 바로 실행하지 않고 확인 화면을 거침 */
  confirm?: () => MenuConfirm;
  run: () => void;
}

/** 옵션 줄: 값 버튼들 가운데 active인 것이 강조됨 */
export interface MenuRow {
  label: string;
  hint?: string;
  values: { label: string; sample?: string; active: () => boolean; pick: () => void }[];
}

/** 옵션 줄: 0~1 막대 */
export interface MenuSlider {
  label: string;
  hint?: string;
  slider: { get: () => number; set: (v: number) => void };
}

/** 조작법 묶음: [키, 설명] */
export interface MenuControls {
  title: string;
  keys: [string, string][];
}

export interface MenuSpec {
  /** 첫 화면 제목 (일시 정지, 훈련장 …) */
  title: string;
  /** 제목 위 작은 영문 표지 */
  tag?: string;
  /** 제목 아래 한 줄 (다이브 · 스킬 · 깊이 …) */
  subtitle?: string;
  actions?: MenuAction[];
  /** 화면 전용 옵션 탭 (제목, 줄) */
  extra?: { title: string; rows: (MenuRow | MenuSlider)[] };
  controls?: MenuControls[];
  /** 첫 화면에서 옵션을 여는 키 */
  optionsKey?: string;
  onClose?: () => void;
}

type Page = { kind: 'main' } | { kind: 'options' } | { kind: 'controls' } | { kind: 'confirm'; action: MenuAction; body: MenuConfirm };
type Row = MenuRow | MenuSlider;

const NOTATION_LABEL: Record<DamageFormat, string> = { standard: 'Standard', scientific: 'Scientific', engineering: 'Engineering' };
/** 표기 보기용 숫자 */
const NOTATION_SAMPLE = 12345678901234;
/** 닫은 직후 이 시간(ms) 동안은 열린 것으로 침: 닫은 Esc가 화면의 Esc 처리로 이어지지 않게 */
const CLOSE_GRACE_MS = 120;
/** 게임 화면의 논리 높이 (메뉴 크기는 캔버스 높이 ÷ 이 값에 비례) */
const VIEW_HEIGHT = V.view.height;
/** 메뉴 크기 배율 하한 (작은 창에서도 글자가 읽히게) */
const MIN_UNIT = 1.6;
/** 막대 한 칸 */
const SLIDER_STEP = 0.1;

let root: HTMLDivElement | null = null;
let current: MenuSpec | null = null;
let page: Page = { kind: 'main' };
let focus = 0;
let tab = 0;
/** 첫 화면으로 돌아왔을 때 되돌릴 선택 */
let mainFocus = 0;
let dragging: MenuSlider | null = null;
let closedAt = -Infinity;
let panelToggle: (() => void) | null = null;
let panelShown: (() => boolean) | null = null;

/** 디버그 패널 열기/닫기 연결 (main.ts) */
export function bindDebugPanel(toggle: () => void, shown: () => boolean): void {
  panelToggle = toggle;
  panelShown = shown;
}

/** 메뉴가 열려 있음 (닫은 직후 잠깐 포함): 화면은 이 동안 입력을 받지 않음 */
export function menuOpen(): boolean {
  return current !== null || performance.now() - closedAt < CLOSE_GRACE_MS;
}

export function closeMenu(): void {
  if (!current) return;
  const spec = current;
  current = null;
  dragging = null;
  closedAt = performance.now();
  root?.remove();
  root = null;
  window.removeEventListener('resize', place);
  spec.onClose?.();
}

const onOff = (label: string, get: () => boolean, set: (v: boolean) => void, hint?: string): MenuRow => ({
  label,
  ...(hint ? { hint } : {}),
  values: [
    { label: '켜짐', active: get, pick: () => set(true) },
    { label: '꺼짐', active: () => !get(), pick: () => set(false) },
  ],
});

/** 옵션 탭들: 화면 전용 탭(있으면 맨 앞) + 화면 · 소리 */
function tabs(spec: MenuSpec): { title: string; rows: Row[] }[] {
  const display: Row[] = [
    {
      label: '숫자 표기',
      hint: '피해 · 데이터 · 코어 숫자',
      values: DAMAGE_FORMATS.map((f) => ({ label: NOTATION_LABEL[f], sample: formatDamage(NOTATION_SAMPLE, f), active: () => getNotation() === f, pick: () => setNotation(f) })),
    },
    {
      label: '전투 화면',
      hint: '3D가 느리면 예전 화면으로',
      values: [
        { label: '3D', active: () => getBattleView() === '3d', pick: () => setBattleView('3d') },
        { label: '예전 화면', active: () => getBattleView() === '2d', pick: () => setBattleView('2d') },
      ],
    },
    {
      label: '이펙트 투명도',
      hint: '스킬 이펙트가 눈에 부담되면 낮춤',
      values: V.fxOpacity.levels.map((lv) => ({ label: `${Math.round(lv * 100)}%`, active: () => getFxOpacity() === lv, pick: () => setFxOpacity(lv) })),
    },
  ];
  if (panelToggle && panelShown) {
    const toggle = panelToggle;
    const shown = panelShown;
    display.push({
      label: '디버그 패널',
      hint: '화면 오른쪽 개발 도구',
      values: [
        { label: '보임', active: () => shown(), pick: () => { if (!shown()) toggle(); } },
        { label: '숨김', active: () => !shown(), pick: () => { if (shown()) toggle(); } },
      ],
    });
  }
  const sound: Row[] = [
    onOff('전체 소리', () => !isMuted(), (v) => { if (isMuted() === v) { toggleMute(); refreshMusic(); } }, '효과음과 배경 음악'),
    { label: '효과음 음량', slider: { get: getSfxVolume, set: setSfxVolume } },
    onOff('배경 음악', () => !isMusicOff(), (v) => { if (isMusicOff() === v) toggleMusic(); }),
    { label: '배경 음악 음량', slider: { get: getMusicVolume, set: (v) => { setMusicVolume(v); refreshMusic(); } } },
  ];
  return [...(spec.extra ? [spec.extra] : []), { title: '화면', rows: display }, { title: '소리', rows: sound }];
}

/** 첫 화면 항목: 계속하기 · 옵션 · 조작법 · 화면이 넘긴 항목 */
function mainItems(spec: MenuSpec): MenuAction[] {
  return [
    { label: '계속하기', key: 'Escape', run: () => {} },
    { label: '옵션', key: spec.optionsKey ?? 'O', hint: '화면 · 소리', run: () => go({ kind: 'options' }) },
    ...(spec.controls?.length ? [{ label: '조작법', hint: '키 안내', run: () => go({ kind: 'controls' }) }] : []),
    ...(spec.actions ?? []),
  ];
}

// 크기는 모두 게임 화면 단위(캔버스 높이 ÷ 360)로 적고 nU → calc(var(--u) * n)로 바꿈
const CSS = `
#osw-menu{position:fixed;z-index:50;display:flex;align-items:center;justify-content:center;overflow:hidden;font-family:'Segoe UI','Malgun Gothic',sans-serif;color:#e8ecf4;user-select:none;
  background:radial-gradient(ellipse at center,rgba(8,10,22,.62) 0%,rgba(4,5,12,.9) 100%);backdrop-filter:blur(3px) saturate(.7);animation:osw-fade .14s ease-out}
#osw-menu::before{content:'';position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(0deg,rgba(255,255,255,.025) 0,rgba(255,255,255,.025) 1px,transparent 1px,transparent 3px)}
@keyframes osw-fade{from{opacity:0}to{opacity:1}}
@keyframes osw-in{from{opacity:0;transform:translateY(6U)}to{opacity:1;transform:none}}
#osw-menu .panel{position:relative;animation:osw-in .16s ease-out;filter:drop-shadow(0 0 18U rgba(94,240,208,.16))}
#osw-menu .frame{background:#5ef0d0;padding:1px;clip-path:polygon(0 0,calc(100% - 12U) 0,100% 12U,100% 100%,12U 100%,0 calc(100% - 12U))}
#osw-menu .body{background:linear-gradient(180deg,#101628 0%,#0a0d1a 100%);clip-path:polygon(0 0,calc(100% - 12U) 0,100% 12U,100% 100%,12U 100%,0 calc(100% - 12U));padding:14U 18U 10U}
#osw-menu .panel.main{width:230U}
#osw-menu .panel.options{width:380U}
#osw-menu .panel.controls{width:400U}
#osw-menu .panel.confirm{width:300U}
#osw-menu .tag{font-size:6.5U;letter-spacing:.32em;color:#5ef0d0;opacity:.85}
#osw-menu .title{font-size:17U;font-weight:700;letter-spacing:.08em;line-height:1.25;color:#fff;text-shadow:0 0 10U rgba(94,240,208,.45)}
#osw-menu .sub{font-size:8U;color:#8a93aa;margin-top:1U;min-height:10U}
#osw-menu .rule{height:1px;margin:8U 0 8U;background:linear-gradient(90deg,#5ef0d0 0,#5ef0d0 26U,#2a3350 26U,#2a3350 100%)}
#osw-menu .items{display:flex;flex-direction:column;gap:3U}
#osw-menu .item{position:relative;display:flex;align-items:baseline;gap:6U;padding:6U 8U 6U 14U;font-size:11U;color:#c5cce0;cursor:pointer;border-left:2U solid transparent;transition:background .08s,padding .08s}
#osw-menu .item .hint{font-size:7.5U;color:#6b7592;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#osw-menu .item .label{white-space:nowrap}
#osw-menu .item:not(:has(.hint)) .label{flex:1}
#osw-menu .key{font-size:7U;color:#8a93aa;border:1px solid #2a3350;border-radius:2U;padding:.5U 4U;background:#0c1020;white-space:nowrap}
#osw-menu .item.focus{color:#fff;background:linear-gradient(90deg,rgba(94,240,208,.2),rgba(94,240,208,0) 85%);border-left-color:#5ef0d0;padding-left:18U}
#osw-menu .item.focus .key{color:#5ef0d0;border-color:#5ef0d0}
#osw-menu .item.danger{color:#ff8a96}
#osw-menu .item.danger.focus{color:#fff;background:linear-gradient(90deg,rgba(255,91,110,.26),rgba(255,91,110,0) 85%);border-left-color:#ff5b6e}
#osw-menu .item.danger.focus .key{color:#ff5b6e;border-color:#ff5b6e}
#osw-menu .foot{margin-top:9U;padding-top:6U;border-top:1px solid #1d2440;display:flex;gap:10U;font-size:7U;color:#6b7592;flex-wrap:wrap}
#osw-menu .foot b{font-weight:normal;color:#aab3cc}
#osw-menu .tabs{display:flex;gap:2U;margin-bottom:8U;border-bottom:1px solid #2a3350}
#osw-menu .tabbtn{font-size:9.5U;padding:4U 12U;color:#8a93aa;cursor:pointer;border-bottom:2U solid transparent;margin-bottom:-1px}
#osw-menu .tabbtn:hover{color:#e8ecf4}
#osw-menu .tabbtn.on{color:#5ef0d0;border-bottom-color:#5ef0d0;background:linear-gradient(180deg,rgba(94,240,208,0),rgba(94,240,208,.12))}
#osw-menu .tabkey{margin-left:auto;align-self:center;font-size:7U;color:#6b7592}
#osw-menu .pane{display:none;min-height:104U}
#osw-menu .pane.on{display:block}
#osw-menu .row{display:flex;align-items:center;gap:8U;padding:5U 8U;border-left:2U solid transparent}
#osw-menu .row.focus{background:linear-gradient(90deg,rgba(94,240,208,.13),rgba(94,240,208,0) 90%);border-left-color:#5ef0d0}
#osw-menu .row .name{flex:0 0 112U;font-size:9.5U;color:#e8ecf4}
#osw-menu .row .name small{display:block;font-size:6.8U;color:#6b7592;margin-top:1U}
#osw-menu .vals{display:flex;flex:1;gap:3U}
#osw-menu .vals button{flex:1;font:inherit;font-size:8.5U;color:#aab3cc;background:#0c1020;border:1px solid #2a3350;padding:4U 4U;cursor:pointer;line-height:1.2;transition:border-color .08s}
#osw-menu .vals button small{display:block;font-size:6.8U;color:#6b7592;margin-top:1U}
#osw-menu .vals button:hover{border-color:#5ef0d0;color:#fff}
#osw-menu .vals button.on{background:rgba(94,240,208,.16);border-color:#5ef0d0;color:#5ef0d0;box-shadow:inset 0 -2U 0 #5ef0d0}
#osw-menu .vals button.on small{color:#9fe9da}
#osw-menu .slider{display:flex;flex:1;align-items:center;gap:8U}
#osw-menu .track{position:relative;flex:1;height:14U;cursor:pointer;display:flex;gap:2U;align-items:center}
#osw-menu .track i{flex:1;height:6U;background:#1a2138;transform:skewX(-18deg);pointer-events:none}
#osw-menu .track i.on{background:#5ef0d0;box-shadow:0 0 5U rgba(94,240,208,.5)}
#osw-menu .slider .num{flex:0 0 26U;text-align:right;font-size:9U;color:#5ef0d0;font-variant-numeric:tabular-nums}
#osw-menu .cols{display:grid;grid-template-columns:1fr 1fr;gap:4U 18U}
#osw-menu .group h4{margin:0 0 3U;font-size:7.5U;font-weight:normal;letter-spacing:.14em;color:#5ef0d0}
#osw-menu .group{margin-bottom:6U}
#osw-menu .bind{display:flex;align-items:center;gap:6U;padding:2U 0;font-size:8.5U;color:#c5cce0}
#osw-menu .bind .key{flex:0 0 auto;min-width:34U;text-align:center;color:#e8ecf4}
#osw-menu .lines{display:flex;flex-direction:column;gap:4U;margin-bottom:10U}
#osw-menu .line{font-size:9U;line-height:1.35}
#osw-menu .line.dim{color:#8a93aa}
#osw-menu .line.gold{color:#ffd23f}
#osw-menu .line.soul{color:#c69cff;font-size:12U;font-weight:700}
#osw-menu .line.warn{color:#ff8a96}
#osw-menu .btns{display:flex;gap:6U}
#osw-menu .btns .item{flex:1;justify-content:center;border:1px solid #2a3350;border-left-width:1px;padding:6U 8U}
#osw-menu .btns .item.focus{padding-left:8U;border-color:#5ef0d0;background:rgba(94,240,208,.16)}
#osw-menu .btns .item.danger.focus{border-color:#ff5b6e;background:rgba(255,91,110,.2)}
#osw-menu .btns .item .label{flex:0 0 auto}
`.replace(/(\d*\.?\d+)U\b/g, 'calc(var(--u)*$1)');

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const keyName = (k: string): string => (k === 'Escape' ? 'Esc' : k);

/** 게임 화면(캔버스) 위에 맞춰 놓음 */
function place(): void {
  if (!root) return;
  const r = document.querySelector('#game canvas')?.getBoundingClientRect();
  const box = r && r.width > 0 ? r : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  root.style.left = `${box.left}px`;
  root.style.top = `${box.top}px`;
  root.style.width = `${box.width}px`;
  root.style.height = `${box.height}px`;
  root.style.setProperty('--u', `${Math.max(MIN_UNIT, box.height / VIEW_HEIGHT)}px`);
}

function go(next: Page): void {
  if (page.kind === 'main') mainFocus = focus;
  page = next;
  // 확인 화면은 확정 버튼(둘째)에서 시작
  focus = next.kind === 'main' ? mainFocus : next.kind === 'confirm' ? 1 : 0;
  render();
}

/** 뒤로: 첫 화면이면 닫음 */
function back(): void {
  if (page.kind === 'main') closeMenu();
  else go({ kind: 'main' });
}

function activate(a: MenuAction): void {
  if (a.confirm) return go({ kind: 'confirm', action: a, body: a.confirm() });
  if (a.label === '옵션' || a.label === '조작법') return a.run();
  closeMenu();
  a.run();
}

function head(spec: { tag?: string; title: string; subtitle?: string }): HTMLElement[] {
  return [el('div', 'tag', spec.tag ?? 'SYSTEM'), el('div', 'title', spec.title), el('div', 'sub', spec.subtitle ?? ''), el('div', 'rule')];
}

function foot(hints: [string, string][]): HTMLElement {
  const f = el('div', 'foot');
  for (const [k, t] of hints) {
    const s = el('span');
    s.append(el('b', undefined, k), ` ${t}`);
    f.appendChild(s);
  }
  return f;
}

function item(a: MenuAction, i: number, onPick: () => void): HTMLElement {
  const d = el('div', `item${a.danger ? ' danger' : ''}${i === focus ? ' focus' : ''}`);
  d.dataset.menuAction = a.label;
  d.appendChild(el('span', 'label', a.label));
  if (a.hint) d.appendChild(el('span', 'hint', a.hint));
  if (a.key) d.appendChild(el('span', 'key', keyName(a.key)));
  d.addEventListener('mouseenter', () => {
    if (focus === i) return;
    focus = i;
    render();
  });
  d.addEventListener('click', onPick);
  return d;
}

function sliderValue(s: MenuSlider): number {
  return Math.round(Math.max(0, Math.min(1, s.slider.get())) / SLIDER_STEP);
}

function setSlider(s: MenuSlider, cells: number): void {
  const total = Math.round(1 / SLIDER_STEP);
  s.slider.set(Math.max(0, Math.min(total, cells)) / total);
}

function rowEl(r: Row, i: number, active: boolean): HTMLElement {
  const row = el('div', `row${active && i === focus ? ' focus' : ''}`);
  const name = el('div', 'name', r.label);
  if (r.hint) name.appendChild(el('small', undefined, r.hint));
  row.appendChild(name);
  row.addEventListener('mouseenter', () => {
    if (!active || focus === i || dragging) return;
    focus = i;
    render();
  });
  if ('slider' in r) {
    const wrap = el('div', 'slider');
    const track = el('div', 'track');
    track.dataset.menuSlider = r.label;
    const total = Math.round(1 / SLIDER_STEP);
    const v = sliderValue(r);
    for (let c = 0; c < total; c++) track.appendChild(el('i', c < v ? 'on' : ''));
    track.addEventListener('pointerdown', (e) => {
      dragging = r;
      focus = i;
      dragTo(e.clientX);
    });
    wrap.append(track, el('span', 'num', `${v * 10}%`));
    row.appendChild(wrap);
    return row;
  }
  const vals = el('div', 'vals');
  for (const v of r.values) {
    const b = el('button', v.active() ? 'on' : '', v.label);
    b.type = 'button';
    b.tabIndex = -1;
    b.dataset.menuValue = `${r.label}:${v.label}`;
    if (v.sample) b.appendChild(el('small', undefined, v.sample));
    b.addEventListener('click', () => {
      focus = i;
      v.pick();
      render();
    });
    vals.appendChild(b);
  }
  row.appendChild(vals);
  return row;
}

/** 막대를 끄는 중: 마우스 x에 맞춰 값 */
function dragTo(x: number): void {
  if (!dragging || !root) return;
  const track = [...root.querySelectorAll<HTMLElement>('.track')].find((t) => t.dataset.menuSlider === dragging!.label);
  if (!track) return;
  const r = track.getBoundingClientRect();
  const total = Math.round(1 / SLIDER_STEP);
  const before = sliderValue(dragging);
  setSlider(dragging, Math.round(((x - r.left) / r.width) * total));
  if (sliderValue(dragging) !== before) render();
}

function render(): void {
  if (!current || !root) return;
  const spec = current;
  root.dataset.menuPage = page.kind;
  const panel = el('div', `panel ${page.kind}`);
  const frame = el('div', 'frame');
  const body = el('div', 'body');
  frame.appendChild(body);
  panel.appendChild(frame);
  if (page.kind === 'main') {
    const items = mainItems(spec);
    focus = Math.min(focus, items.length - 1);
    const list = el('div', 'items');
    items.forEach((a, i) => list.appendChild(item(a, i, () => activate(a))));
    body.append(...head(spec), list, foot([['↑↓', '고르기'], ['Enter', '확인'], ['Esc', '닫기']]));
  } else if (page.kind === 'options') {
    const all = tabs(spec);
    tab = Math.min(tab, all.length - 1);
    focus = Math.min(focus, all[tab]!.rows.length - 1);
    const bar = el('div', 'tabs');
    all.forEach((t, i) => {
      const b = el('div', `tabbtn${i === tab ? ' on' : ''}`, t.title);
      b.dataset.menuTab = t.title;
      b.addEventListener('click', () => {
        tab = i;
        focus = 0;
        render();
      });
      bar.appendChild(b);
    });
    bar.appendChild(el('span', 'tabkey', 'Q ◂ ▸ E'));
    body.append(...head({ tag: 'SETTINGS', title: '옵션', subtitle: '이 브라우저에 저장됩니다' }), bar);
    // 모든 탭을 그려 두고 고른 탭만 보임
    all.forEach((t, ti) => {
      const pane = el('div', `pane${ti === tab ? ' on' : ''}`);
      t.rows.forEach((r, i) => pane.appendChild(rowEl(r, i, ti === tab)));
      body.appendChild(pane);
    });
    body.appendChild(foot([['↑↓', '항목'], ['←→', '값'], ['Q/E', '탭'], ['Esc', '뒤로']]));
  } else if (page.kind === 'controls') {
    const cols = el('div', 'cols');
    const groups = spec.controls ?? [];
    // 두 단: 줄 수가 비슷하게 나눔
    const total = groups.reduce((n, g) => n + g.keys.length + 1, 0);
    const left = el('div');
    const right = el('div');
    let used = 0;
    for (const g of groups) {
      const box = el('div', 'group');
      box.appendChild(el('h4', undefined, g.title));
      for (const [k, t] of g.keys) {
        const b = el('div', 'bind');
        b.append(el('span', 'key', k), el('span', undefined, t));
        box.appendChild(b);
      }
      (used < total / 2 ? left : right).appendChild(box);
      used += g.keys.length + 1;
    }
    cols.append(left, right);
    body.append(...head({ tag: 'CONTROLS', title: '조작법', subtitle: spec.title }), cols, foot([['Esc', '뒤로']]));
  } else {
    const { action, body: c } = page;
    const lines = el('div', 'lines');
    for (const l of c.lines) lines.appendChild(el('div', `line ${l.tone ?? 'text'}`, l.text));
    const btns = el('div', 'btns');
    const choices: MenuAction[] = [
      { label: '취소', key: 'Escape', run: () => go({ kind: 'main' }) },
      { label: c.yes, key: 'Enter', danger: !!action.danger, run: () => { closeMenu(); action.run(); } },
    ];
    choices.forEach((a, i) => btns.appendChild(item(a, i, a.run)));
    btns.dataset.menuConfirm = c.yes;
    body.append(...head({ tag: 'CONFIRM', title: c.title, ...(c.sub ? { subtitle: c.sub } : {}) }), lines, btns);
  }
  const old = root.querySelector('.panel');
  if (old) {
    // 같은 화면을 다시 그릴 때는 들어오는 움직임을 되풀이하지 않음
    if (old.classList.contains(page.kind)) panel.style.animation = 'none';
    old.replaceWith(panel);
  } else root.appendChild(panel);
}

/** 메뉴를 엶 (이미 열려 있으면 바꿈) */
export function openMenu(spec: MenuSpec): void {
  if (current) closeMenu();
  if (!document.getElementById('osw-menu-style')) {
    const st = document.createElement('style');
    st.id = 'osw-menu-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  current = spec;
  page = { kind: 'main' };
  focus = 0;
  mainFocus = 0;
  tab = 0;
  root = document.createElement('div');
  root.id = 'osw-menu';
  // 바깥(어두운 곳)을 누르면 뒤로
  root.addEventListener('mousedown', (e) => {
    if (e.target === root) back();
  });
  document.body.appendChild(root);
  place();
  window.addEventListener('resize', place);
  render();
}

function keyDown(e: KeyboardEvent): void {
  const spec = current!;
  const k = e.key;
  if (k === 'Escape') return back();
  if (page.kind === 'main') {
    const items = mainItems(spec);
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      focus = (focus + (k === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
      return render();
    }
    if (k === 'Enter' || k === ' ') return activate(items[focus]!);
    const a = items.find((x) => x.key && x.key !== 'Enter' && x.key.toUpperCase() === k.toUpperCase());
    if (a) activate(a);
    return;
  }
  if (page.kind === 'options') {
    const all = tabs(spec);
    const rows = all[tab]!.rows;
    const up = k.toUpperCase();
    if (up === 'Q' || up === 'E' || k === 'Tab') {
      tab = (tab + (up === 'Q' || (k === 'Tab' && e.shiftKey) ? -1 : 1) + all.length) % all.length;
      focus = 0;
      return render();
    }
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      focus = (focus + (k === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length;
      return render();
    }
    const r = rows[focus];
    if (!r) return;
    const dir = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0;
    if ('slider' in r) {
      if (dir) setSlider(r, sliderValue(r) + dir);
    } else {
      const at = r.values.findIndex((v) => v.active());
      // 값 줄은 ←→로 옆 값, 고른 값이 없는 줄(초기화 같은 버튼)은 Enter로 누름
      if (at >= 0 && dir) r.values[Math.max(0, Math.min(r.values.length - 1, at + dir))]!.pick();
      else if (at < 0 && k === 'Enter') r.values[0]!.pick();
      else return;
    }
    return render();
  }
  if (page.kind === 'confirm') {
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
      focus = focus === 0 ? 1 : 0;
      return render();
    }
    // Enter = 고른 쪽 (처음에는 확정)
    if (k === 'Enter') {
      const { action } = page;
      if (focus === 0) return go({ kind: 'main' });
      closeMenu();
      action.run();
    }
  }
}

// 열려 있는 동안 키는 메뉴가 먼저 받음 (게임으로 넘기지 않음)
window.addEventListener(
  'keydown',
  (e) => {
    if (!current) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const hold = e.key.startsWith('Arrow');
    if (e.repeat && !hold) return;
    keyDown(e);
  },
  true,
);
window.addEventListener('keyup', (e) => { if (current) e.stopImmediatePropagation(); }, true);
window.addEventListener('pointermove', (e) => { if (dragging) dragTo(e.clientX); });
window.addEventListener('pointerup', () => { dragging = null; });
