// Esc 메뉴와 옵션 창 (HTML 오버레이, 2026-12-16). 자주 쓰지 않는 단축키(숫자 표기·이펙트 투명도·소리·디버그 패널·훈련장 토글)를 모두 여기로 모음.
// 화면(씬)은 openMenu로 열고, 열려 있는 동안(menuOpen)은 자기 입력을 받지 않고 전투를 멈춥니다.
import { isMuted, toggleMute } from './audio';
import { isMusicOff, refreshMusic, toggleMusic } from './music';
import { DAMAGE_FORMATS, formatDamage, visualsConfig as V, type DamageFormat } from './scenes/visuals';
import { getFxOpacity, getNotation, setFxOpacity, setNotation } from './settings';

/** 메뉴 맨 위 버튼 (계속하기, 로그아웃 화면으로 …). key가 있으면 그 키로도 실행 */
export interface MenuAction {
  label: string;
  key?: string;
  run: () => void;
}

/** 화면이 덧붙이는 옵션 줄 (훈련장 토글 등): 값 버튼들 가운데 active인 것이 강조됨 */
export interface MenuRow {
  label: string;
  hint?: string;
  values: { label: string; active: () => boolean; pick: () => void }[];
}

export interface MenuSpec {
  title: string;
  actions?: MenuAction[];
  /** 화면 전용 옵션 묶음 (제목, 줄) */
  extra?: { title: string; rows: MenuRow[] };
  /** 디버그 패널 열기/닫기 (main.ts가 넘김) */
  onClose?: () => void;
}

const NOTATION_LABEL: Record<DamageFormat, string> = { standard: 'Standard', scientific: 'Scientific', engineering: 'Engineering' };
/** 표기 보기용 숫자 */
const NOTATION_SAMPLE = 12345678901234;
/** 닫은 직후 이 시간(ms) 동안은 열린 것으로 침: 닫은 Esc가 화면의 Esc 처리로 이어지지 않게 */
const CLOSE_GRACE_MS = 120;

let root: HTMLDivElement | null = null;
let current: MenuSpec | null = null;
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
  closedAt = performance.now();
  root?.remove();
  root = null;
  spec.onClose?.();
}

function builtinRows(): { title: string; rows: MenuRow[] }[] {
  const out: { title: string; rows: MenuRow[] }[] = [
    {
      title: '숫자 표기',
      rows: [
        {
          label: '표기',
          values: DAMAGE_FORMATS.map((f) => ({ label: `${NOTATION_LABEL[f]} · ${formatDamage(NOTATION_SAMPLE, f)}`, active: () => getNotation() === f, pick: () => setNotation(f) })),
        },
      ],
    },
    {
      title: '소리',
      rows: [
        {
          label: '전체 소리',
          hint: '효과음과 배경 음악',
          values: [
            { label: '켜짐', active: () => !isMuted(), pick: () => { if (isMuted()) { toggleMute(); refreshMusic(); } } },
            { label: '꺼짐', active: () => isMuted(), pick: () => { if (!isMuted()) { toggleMute(); refreshMusic(); } } },
          ],
        },
        {
          label: '배경 음악',
          values: [
            { label: '켜짐', active: () => !isMusicOff(), pick: () => { if (isMusicOff()) toggleMusic(); } },
            { label: '꺼짐', active: () => isMusicOff(), pick: () => { if (!isMusicOff()) toggleMusic(); } },
          ],
        },
      ],
    },
    {
      title: '화면',
      rows: [
        {
          label: '이펙트 투명도',
          hint: '스킬 이펙트가 눈에 부담되면 낮춤',
          values: V.fxOpacity.levels.map((lv) => ({ label: `${Math.round(lv * 100)}%`, active: () => getFxOpacity() === lv, pick: () => setFxOpacity(lv) })),
        },
      ],
    },
  ];
  if (panelToggle && panelShown) {
    const toggle = panelToggle;
    const shown = panelShown;
    out[2]!.rows.push({
      label: '디버그 패널',
      values: [
        { label: '보임', active: () => shown(), pick: () => { if (!shown()) toggle(); } },
        { label: '숨김', active: () => !shown(), pick: () => { if (shown()) toggle(); } },
      ],
    });
  }
  return out;
}

const CSS = `
#osw-menu{position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;background:rgba(5,6,12,.72);font-family:sans-serif;color:#dfe6f5}
#osw-menu .box{min-width:420px;max-width:560px;max-height:88vh;overflow:auto;background:#0e1220;border:1px solid #2b3550;border-top:2px solid #35e0c8;padding:16px 20px 14px;box-shadow:0 0 40px rgba(0,0,0,.6)}
#osw-menu h2{margin:0 0 12px;font-size:17px;color:#35e0c8;letter-spacing:.04em}
#osw-menu h3{margin:14px 0 6px;font-size:12px;color:#8a96b4;font-weight:normal;border-bottom:1px solid #1f2740;padding-bottom:3px}
#osw-menu .actions{display:flex;flex-direction:column;gap:6px}
#osw-menu button{font:inherit;font-size:13px;color:#dfe6f5;background:#151b2e;border:1px solid #2b3550;padding:6px 10px;cursor:pointer}
#osw-menu button:hover{border-color:#35e0c8}
#osw-menu .actions button{font-size:14px;padding:8px 12px;text-align:left}
#osw-menu .actions button:first-child{border-color:#35e0c8;color:#35e0c8}
#osw-menu .row{display:flex;align-items:center;gap:8px;margin:5px 0}
#osw-menu .row .name{flex:0 0 108px;font-size:13px}
#osw-menu .row .name small{display:block;color:#6f7a96;font-size:10.5px}
#osw-menu .row .vals{display:flex;flex-wrap:wrap;gap:5px}
#osw-menu button.on{background:#123a38;border-color:#35e0c8;color:#7ff5e3}
#osw-menu .foot{margin-top:12px;font-size:11px;color:#6f7a96}
`;

function render(): void {
  if (!current || !root) return;
  const spec = current;
  const box = root.querySelector('.box') as HTMLDivElement;
  box.replaceChildren();
  const h = document.createElement('h2');
  h.textContent = spec.title;
  box.appendChild(h);
  if (spec.actions?.length) {
    const wrap = document.createElement('div');
    wrap.className = 'actions';
    for (const a of spec.actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.menuAction = a.label;
      b.textContent = a.key ? `${a.label}  [${a.key === 'Escape' ? 'Esc' : a.key}]` : a.label;
      b.addEventListener('click', () => {
        closeMenu();
        a.run();
      });
      wrap.appendChild(b);
    }
    box.appendChild(wrap);
  }
  const groups = [...(spec.extra ? [spec.extra] : []), ...builtinRows()];
  for (const g of groups) {
    const t = document.createElement('h3');
    t.textContent = g.title;
    box.appendChild(t);
    for (const r of g.rows) {
      const row = document.createElement('div');
      row.className = 'row';
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = r.label;
      if (r.hint) {
        const s = document.createElement('small');
        s.textContent = r.hint;
        name.appendChild(s);
      }
      const vals = document.createElement('div');
      vals.className = 'vals';
      for (const v of r.values) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = v.label;
        b.dataset.menuValue = `${r.label}:${v.label}`;
        if (v.active()) b.className = 'on';
        b.addEventListener('click', () => {
          v.pick();
          render();
        });
        vals.appendChild(b);
      }
      row.append(name, vals);
      box.appendChild(row);
    }
  }
  const foot = document.createElement('div');
  foot.className = 'foot';
  foot.textContent = '[Esc] 닫기 · 옵션은 이 브라우저에 저장됩니다';
  box.appendChild(foot);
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
  root = document.createElement('div');
  root.id = 'osw-menu';
  const box = document.createElement('div');
  box.className = 'box';
  root.appendChild(box);
  // 바깥(어두운 곳)을 누르면 닫힘
  root.addEventListener('mousedown', (e) => {
    if (e.target === root) closeMenu();
  });
  document.body.appendChild(root);
  render();
}

// 열려 있는 동안 키는 메뉴가 먼저 받음 (게임으로 넘기지 않음)
window.addEventListener(
  'keydown',
  (e) => {
    if (!current) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.repeat) return;
    if (e.key === 'Escape') return closeMenu();
    const a = current.actions?.find((x) => x.key && x.key.toUpperCase() === e.key.toUpperCase());
    if (a) {
      closeMenu();
      a.run();
    }
  },
  true,
);
window.addEventListener('keyup', (e) => { if (current) e.stopImmediatePropagation(); }, true);
