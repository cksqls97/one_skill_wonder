// 거리 (V3): 경기장 북쪽 가장자리에 늘어선 건물, 젖은 바닥, 경기장 테두리 빛, 비. 판정에는 영향이 없음.
// 경기장 안에는 물건을 두지 않음(부딪히지 않는 물건이 캐릭터와 겹쳐 보임). 빨강·주황은 위험 표시에만 쓰므로 배경은 찬 색만
import * as T from 'three';
import { bakeStatic, Bone, box, cyl, torus } from './kit';
import { glow } from './fx';

/** 바닥 비침에 그릴 것(건물·네온)이 들어가는 층 */
export const TOWN_LAYER = 2;
/** 바닥이 쓰는 비침 그림과 화면 크기 */
export interface Reflection {
  uRef: { value: T.Texture | null };
  uRes: { value: T.Vector2 };
  uT: { value: number };
}

const NEON = ['#8f7bff', '#05d9e8', '#c45cff', '#4aa8ff', '#2effc0'];
const SIGNS = ['원스킬', '24H', '네온국수', '코어정비', '심야약국', '데이터', '무한리필', '전당포'];
/** 건물 앞면이 경기장 북쪽 끝에서 떨어진 거리 (차양이 경기장 안으로 넘어오지 않게) */
const SETBACK = 34;
const DEPTH = 120;
const ASPHALT_SIZE = 1024;
/** 바닥 무늬 한 장이 덮는 거리 */
const ASPHALT_SPAN = 400;

/** 시드 고정 난수 (거리 모양이 매번 같게) */
function seeded(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = 0): T.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new T.CanvasTexture(c);
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(repeat, repeat);
  }
  return t;
}

/** 젖은 아스팔트: 물 고인 곳에 거꾸로 그린 건물 빛(reflection)이 번짐 */
function ground(size: number, reflection: Reflection, rnd: () => number): T.Mesh {
  const S = ASPHALT_SIZE;
  const repeat = size / ASPHALT_SPAN;
  const pools = Array.from({ length: 9 }, () => [rnd() * S, rnd() * S, 50 + rnd() * 90, 30 + rnd() * 50, rnd() * 3] as const);
  const puddles = (g: CanvasRenderingContext2D, fill: string, grow = 0) => {
    g.fillStyle = fill;
    for (const ox of [-S, 0, S])
      for (const oy of [-S, 0, S])
        for (const [x, y, a, b, r] of pools) {
          g.beginPath();
          for (let k = 0; k <= 60; k++) {
            const t = (k / 60) * Math.PI * 2;
            const w = 1 + 0.2 * Math.sin(t * 3 + x) + 0.13 * Math.sin(t * 5 + y) + 0.06 * Math.sin(t * 11 + a);
            const px = Math.cos(t) * (a * w + grow);
            const py = Math.sin(t) * (b * w + grow);
            g.lineTo(x + ox + px * Math.cos(r) - py * Math.sin(r), y + oy + px * Math.sin(r) + py * Math.cos(r));
          }
          g.fill();
        }
  };
  const slabs = (g: CanvasRenderingContext2D, off: number) => {
    for (let i = 0; i <= 4; i++) {
      g.beginPath();
      g.moveTo(i * 256 + off, 0);
      g.lineTo(i * 256 + off, S);
      g.moveTo(0, i * 256 + off);
      g.lineTo(S, i * 256 + off);
      g.stroke();
    }
  };
  const map = canvasTexture(
    S,
    S,
    (g) => {
      g.fillStyle = '#2b3047';
      g.fillRect(0, 0, S, S);
      for (let i = 0; i < 9000; i++) {
        g.fillStyle = `rgba(${rnd() > 0.5 ? '120,135,175' : '14,16,30'},${rnd() * 0.13})`;
        g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 5, 1 + rnd() * 4);
      }
      for (let x = 0; x < 4; x++)
        for (let y = 0; y < 4; y++) {
          g.fillStyle = `rgba(${rnd() > 0.5 ? '150,160,210' : '5,6,18'},${rnd() * 0.1})`;
          g.fillRect(x * 256, y * 256, 256, 256);
        }
      g.strokeStyle = '#1a1e30';
      g.lineWidth = 7;
      slabs(g, 0);
      g.strokeStyle = 'rgba(150,165,215,.2)';
      g.lineWidth = 2;
      slabs(g, 5);
      g.strokeStyle = 'rgba(10,12,24,.8)';
      for (let i = 0; i < 24; i++) {
        g.lineWidth = 1 + rnd() * 2;
        let x = rnd() * S;
        let y = rnd() * S;
        g.beginPath();
        g.moveTo(x, y);
        for (let k = 0; k < 7; k++) g.lineTo((x += (rnd() - 0.5) * 80), (y += (rnd() - 0.5) * 80));
        g.stroke();
      }
      puddles(g, 'rgba(38,52,104,.06)', 7);
      puddles(g, 'rgba(32,46,100,.12)');
    },
    repeat,
  );
  map.colorSpace = T.SRGBColorSpace;
  // 젖은 정도 (밝을수록 젖음)
  const wet = canvasTexture(
    S / 2,
    S / 2,
    (g) => {
      g.scale(0.5, 0.5);
      g.fillStyle = '#000';
      g.fillRect(0, 0, S, S);
      puddles(g, '#686868', 7);
      puddles(g, '#fff');
    },
    repeat,
  );
  const mat = new T.MeshLambertMaterial({ map });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, reflection, { uWet: { value: wet } });
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uRef, uWet; uniform vec2 uRes; uniform float uT;').replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      float wet = texture2D(uWet, vMapUv).r;
      vec2 q = vMapUv * 60.;
      vec2 su = gl_FragCoord.xy / uRes + vec2(sin(q.y * 3. + uT * .7) + sin(q.x * 5. - uT * .9), cos(q.x * 4. + uT * .8)) * .0005;
      totalEmissiveRadiance += texture2D(uRef, su).rgb * (.02 + wet * .32) + vec3(.004, .008, .018) * wet;`,
    );
  };
  const m = new T.Mesh(new T.PlaneGeometry(size, size).rotateX(-Math.PI / 2), mat);
  m.receiveShadow = true;
  return m;
}

/** 건물 하나: 간판·창·차양·실외기·배관이 튀어나와 있음 */
function building(scene: T.Scene, town: Bone, rnd: () => number, i: number, x: number, w: number): void {
  const h = 190 + rnd() * 150;
  const front = -SETBACK;
  const f = DEPTH / 2;
  const cx = x + w / 2;
  const b = new Bone(town, cx, 0, front - f);
  const c = NEON[(i * 2) % NEON.length]!;
  b.put(box(w - 4, h, DEPTH), ['#2c3150', '#352b4a', '#233a4c', '#3a2f3f'][i % 4]!, [0, h / 2, 0])
    .put(box(w + 2, 8, DEPTH + 10), '#4b5378', [0, h, 0])
    .put(box(w - 2, 46, 6), '#1b2038', [0, 23, f])
    .put(box(30, 40, 4), '#0d1120', [-w * 0.24, 20, f + 3])
    .put(box(34, 2.6, 5), NEON[i % NEON.length]!, [-w * 0.24, 41, f + 4], [0, 0, 0], 1.6)
    .put(box(w * 0.42, 26, 3), i % 2 ? '#ffcf87' : '#8fe6ff', [w * 0.2, 23, f + 3], [0, 0, 0], 0.55)
    .put(box(w * 0.9, 3, 26), ['#4a3f8f', '#2a7f92', '#6b48a0'][i % 3]!, [0, 53, f + 12], [0.35, 0, 0])
    .put(box(22, 16, 14), '#69739b', [w * 0.34, 68, f + 7])
    .put(torus(5, 1), '#20263f', [w * 0.34, 68, f + 14.6])
    .put(cyl(2.6, 2.6, h, 6), '#59638c', [-w / 2 + 8, h / 2, f + 4]);
  for (let k = 0; k < 4; k++) b.put(box(1.6, 27, 4), '#141930', [w * 0.2 + (k - 1.5) * w * 0.14, 23, f + 4]);
  for (let y = 84; y < h - 22; y += 34)
    for (let k = 0; k < 4; k++) {
      const on = rnd() > 0.52;
      const wx = (k - 1.5) * w * 0.22;
      b.put(box(17, 20, 2), on ? ['#ffd28a', '#9ad9ff', '#c3b0ff'][Math.floor(rnd() * 3)]! : '#141a30', [wx, y, f + 1], [0, 0, 0], on ? 0.5 : 0).put(box(20, 2.4, 6), '#4b5378', [wx, y - 11, f + 2]);
    }
  const letters = [...SIGNS[i % SIGNS.length]!];
  const map = canvasTexture(64, 256, (g) => {
    g.fillStyle = '#0a0c18';
    g.fillRect(0, 0, 64, 256);
    g.strokeStyle = c;
    g.lineWidth = 5;
    g.strokeRect(5, 5, 54, 246);
    g.fillStyle = c;
    g.shadowColor = c;
    g.shadowBlur = 12;
    g.textAlign = 'center';
    const fs = Math.min(46, 220 / letters.length);
    g.font = `800 ${fs}px "Malgun Gothic","Noto Sans KR",sans-serif`;
    letters.forEach((ch, k) => g.fillText(ch, 32, 128 + (k - (letters.length - 1) / 2) * fs * 1.08 + fs * 0.36));
  });
  map.colorSpace = T.SRGBColorSpace;
  const material = new T.MeshBasicMaterial({ map });
  material.color.setScalar(1.35);
  const sign = new T.Mesh(new T.PlaneGeometry(27, 104), material);
  sign.position.set(cx - w * 0.42, 92, front + 26);
  sign.rotation.y = -0.32;
  sign.layers.enable(TOWN_LAYER);
  // 젖은 바닥에 번진 간판 빛
  scene.add(sign, glow(c, 0.3, 90, 190, cx - w * 0.3, 0.4, front + 78));
}

const RAIN = { drops: 160, width: 1000, depth: 900, height: 320, speed: 620, length: 15 };

export class Street {
  private readonly rainPos = new Float32Array(RAIN.drops * 6);
  private readonly drops: [number, number, number][];
  private readonly rain: T.LineSegments;

  /** arenaH는 늘린 뒤의 길이, stretch는 땅의 세로를 늘린 정도 (stage.ts) */
  constructor(scene: T.Scene, arenaW: number, arenaH: number, margin: number, stretch: number, reflection: Reflection) {
    const rnd = seeded(7);
    const size = Math.max(arenaW, arenaH) + margin * 6;
    const floor = ground(size, reflection, rnd);
    floor.position.set(arenaW / 2, 0, arenaH / 2);
    floor.scale.z = stretch;
    scene.add(floor);

    const town = new Bone(null);
    for (let x = -margin - 80, i = 0; x < arenaW + margin + 80; i++) {
      const w = 130 + rnd() * 90;
      building(scene, town, rnd, i, x, w);
      x += w;
    }
    const crate = (x: number, z: number, s: number, color: string, turn: number) => {
      const b = new Bone(town, x, 0, z);
      b.rotation.y = turn;
      b.put(box(s, s, s), color, [0, s / 2, 0])
        .put(box(s + 2, 3, s + 2), '#4b5378', [0, s, 0])
        .put(box(s + 2, 3, s + 2), '#4b5378', [0, 2, 0])
        .put(box(s * 0.5, 3, 1), '#05d9e8', [0, s * 0.6, s / 2 + 0.6], [0, 0, 0], 1.4);
    };
    crate(-40, 40, 34, '#3a4a6e', 0.2);
    crate(-46, 84, 26, '#46507a', -0.2);
    crate(-44, arenaH * 0.66, 32, '#46507a', 0.3);
    crate(arenaW + 42, 110, 34, '#3a4a6e', 0.4);
    crate(arenaW + 44, arenaH * 0.55, 28, '#5a3a6e', 0.1);
    crate(arenaW + 40, arenaH - 60, 32, '#46507a', -0.3);
    // 가로등은 양옆에만 (남쪽에 두면 경기장 안의 위험 표시를 가림)
    for (const [x, z, side] of [[-34, arenaH * 0.32, 1], [-34, arenaH * 0.88, 1], [arenaW + 34, arenaH * 0.32, -1], [arenaW + 34, arenaH * 0.8, -1]] as const) {
      const b = new Bone(town, x, 0, z);
      b.put(cyl(2.4, 3.6, 104, 7), '#4b5378', [0, 52, 0])
        .put(cyl(7, 8, 6, 8), '#2c3150', [0, 3, 0])
        .put(box(34, 3, 4), '#4b5378', [15 * side, 103, 0])
        .put(box(20, 2.6, 6), '#c9f4ff', [22 * side, 100.4, 0], [0, 0, 0], 1.8);
      scene.add(glow('#5fc8ff', 0.26, 210, 210 * stretch, x + 22 * side, 0.5, z));
    }
    // 경기장 테두리: 바닥에 박힌 낮은 빛 띠 (걸어갈 수 있는 끝)
    const line = (w: number, d: number, x: number, z: number) => new Bone(town, x, 0, z).put(box(w, 1.2, d), '#05b9d0', [0, 0.6, 0], [0, 0, 0], 0.5);
    line(arenaW + 4, 1.6, arenaW / 2, -1);
    line(arenaW + 4, 1.6, arenaW / 2, arenaH + 1);
    line(1.6, arenaH + 4, -1, arenaH / 2);
    line(1.6, arenaH + 4, arenaW + 1, arenaH / 2);
    const [body, outline] = bakeStatic(town);
    body!.layers.enable(TOWN_LAYER);
    scene.add(body!, outline!);

    this.drops = Array.from({ length: RAIN.drops }, () => [(Math.random() - 0.5) * RAIN.width, Math.random() * RAIN.height, (Math.random() - 0.5) * RAIN.depth]);
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(this.rainPos, 3));
    this.rain = new T.LineSegments(g, new T.LineBasicMaterial({ color: '#9cc8ff', transparent: true, opacity: 0.13 }));
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 9;
    scene.add(this.rain);
  }

  /** 비: 화면 가운데(cx, cz)를 따라다님 */
  update(dt: number, cx: number, cz: number): void {
    this.drops.forEach((d, k) => {
      d[1] -= dt * RAIN.speed;
      if (d[1] < 0) d[1] += RAIN.height;
      this.rainPos.set([cx + d[0], d[1], cz + d[2], cx + d[0] + 2, d[1] + RAIN.length, cz + d[2]], k * 6);
    });
    this.rain.geometry.attributes.position!.needsUpdate = true;
  }
}
