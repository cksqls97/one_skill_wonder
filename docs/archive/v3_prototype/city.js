import * as T from 'three';
import { Bone, tb, cyl, torus, toonMat } from './kit.js';
import { glowMat, time } from './fx.js';
export const reflect = { uRef: { value: null }, uRes: { value: new T.Vector2(1, 1) }, uT: time };
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function tex(w, h, f, rep) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  f(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  t.anisotropy = 8;
  if (rep) { t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(rep, rep); }
  return t;
}
const flat = (w, h, mat, x, y, z) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), mat); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); return m; };

function street(scene) {
  const S = 1024, pud = [];
  for (let i = 0; i < 9; i++) pud.push([rnd() * S, rnd() * S, 50 + rnd() * 90, 30 + rnd() * 50, rnd() * 3]);
  // 물웅덩이: 울퉁불퉁한 가장자리
  const puddles = (g, fill, grow = 0) => {
    g.fillStyle = fill;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) for (const [x, y, a, b, r] of pud) {
      g.beginPath();
      for (let k = 0; k <= 60; k++) {
        const t = (k / 60) * 6.2832, w = 1 + 0.2 * Math.sin(t * 3 + x) + 0.13 * Math.sin(t * 5 + y) + 0.06 * Math.sin(t * 11 + a), px = Math.cos(t) * (a * w + grow), py = Math.sin(t) * (b * w + grow);
        g.lineTo(x + ox + px * Math.cos(r) - py * Math.sin(r), y + oy + px * Math.sin(r) + py * Math.cos(r));
      }
      g.fill();
    }
  };
  const grid = (g, off) => { for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 256 + off, 0); g.lineTo(i * 256 + off, S); g.moveTo(0, i * 256 + off); g.lineTo(S, i * 256 + off); g.stroke(); } };
  const map = tex(S, S, (g) => {
    g.fillStyle = '#2b3047'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${rnd() > 0.5 ? '120,135,175' : '14,16,30'},${rnd() * 0.13})`; g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 5, 1 + rnd() * 4); }
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) { g.fillStyle = `rgba(${rnd() > 0.5 ? '150,160,210' : '5,6,18'},${rnd() * 0.1})`; g.fillRect(x * 256, y * 256, 256, 256); }
    g.strokeStyle = '#1a1e30'; g.lineWidth = 7; grid(g, 0);
    g.strokeStyle = 'rgba(150,165,215,.2)'; g.lineWidth = 2; grid(g, 5);
    g.strokeStyle = 'rgba(10,12,24,.8)';
    for (let i = 0; i < 24; i++) { g.lineWidth = 1 + rnd() * 2; let x = rnd() * S, y = rnd() * S; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 7; k++) g.lineTo((x += (rnd() - 0.5) * 80), (y += (rnd() - 0.5) * 80)); g.stroke(); }
    puddles(g, 'rgba(10,12,26,.35)', 7);
    puddles(g, 'rgba(8,10,24,.6)');
  }, 5);
  map.colorSpace = T.SRGBColorSpace;
  const roughnessMap = tex(S, S, (g) => { g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, S, S); puddles(g, '#7a7a7a', 7); puddles(g, '#202020'); }, 5);
  const mat = new T.MeshStandardMaterial({ map, roughnessMap, roughness: 1, metalness: 0.15 });
  // 젖은 바닥: 거꾸로 그린 장면(reflect)을 물 고인 곳에 비침
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, reflect);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uRef; uniform vec2 uRes; uniform float uT;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float wet = 1. - smoothstep(.12, .75, roughnessFactor);
        vec2 q = vRoughnessMapUv * 60.; vec2 rip = vec2(sin(q.y * 3. + uT * .7) + sin(q.x * 5. - uT * .9), cos(q.x * 4. + uT * .8)) * .0005;
        vec2 su = gl_FragCoord.xy / uRes + rip, d = vec2(.007, .012); vec3 rf = (texture2D(uRef, su + d).rgb + texture2D(uRef, su - d).rgb + texture2D(uRef, su + vec2(d.x, -d.y)).rgb + texture2D(uRef, su + vec2(-d.x, d.y)).rgb + texture2D(uRef, su).rgb) * .2;
        totalEmissiveRadiance += rf * (.02 + wet * .32);`);
  };
  const ground = flat(2600, 2600, mat, 0, 0, 0);
  ground.receiveShadow = true;
  scene.add(ground);
  return ground;
}

// 빨강·주황은 적의 위험 표시에만 쓰므로 배경에는 찬 색만
const NEON = ['#8f7bff', '#05d9e8', '#c45cff', '#4aa8ff', '#2effc0'];
const SIGNS = ['원스킬', '24H', '네온국수', '코어정비', '심야약국', '데이터', '무한리필', '전당포'];
/** 뒤쪽 건물 하나: 간판·창·차양·실외기·배관이 튀어나와 있음 */
function building(scene, root, i, x, w) {
  const h = 190 + rnd() * 150, d = 120, z = -212 - d / 2, cx = x + w / 2, f = d / 2;
  const b = new Bone(root, cx, 0, z);
  b.a(tb(w - 4, h, d), ['#2c3150', '#352b4a', '#233a4c', '#3a2f3f'][i % 4], [0, h / 2, 0]).a(tb(w + 2, 8, d + 10), '#4b5378', [0, h, 0]).a(tb(w - 2, 46, 6), '#1b2038', [0, 23, f]);
  b.a(tb(30, 40, 4), '#0d1120', [-w * 0.24, 20, f + 3]).a(tb(34, 2.6, 5), NEON[i % 5], [-w * 0.24, 41, f + 4], [0, 0, 0], 1.6);
  b.a(tb(w * 0.42, 26, 3), i % 2 ? '#ffcf87' : '#8fe6ff', [w * 0.2, 23, f + 3], [0, 0, 0], 0.55);
  for (let k = 0; k < 4; k++) b.a(tb(1.6, 27, 4), '#141930', [w * 0.2 + (k - 1.5) * w * 0.14, 23, f + 4]);
  b.a(tb(w * 0.9, 3, 26), ['#4a3f8f', '#2a7f92', '#6b48a0'][i % 3], [0, 53, f + 12], [0.35, 0, 0]);
  for (let y = 84; y < h - 22; y += 34)
    for (let k = 0; k < 4; k++) {
      const on = rnd() > 0.52, wx = (k - 1.5) * w * 0.22;
      b.a(tb(17, 20, 2), on ? ['#ffd28a', '#9ad9ff', '#c3b0ff'][Math.floor(rnd() * 3)] : '#141a30', [wx, y, f + 1], [0, 0, 0], on ? 0.5 : 0).a(tb(20, 2.4, 6), '#4b5378', [wx, y - 11, f + 2]);
    }
  b.a(tb(22, 16, 14), '#69739b', [w * 0.34, 68, f + 7]).a(torus(5, 1), '#20263f', [w * 0.34, 68, f + 14.6]).a(cyl(2.6, 2.6, h, 6), '#59638c', [-w / 2 + 8, h / 2, f + 4]);
  const c = NEON[(i * 2) % 5], L = [...SIGNS[i % SIGNS.length]];
  const map = tex(64, 256, (g) => {
    g.fillStyle = '#0a0c18'; g.fillRect(0, 0, 64, 256);
    g.strokeStyle = c; g.lineWidth = 5; g.strokeRect(5, 5, 54, 246);
    g.fillStyle = c; g.shadowColor = c; g.shadowBlur = 12; g.textAlign = 'center';
    const fs = Math.min(46, 220 / L.length);
    g.font = `800 ${fs}px "Malgun Gothic","Noto Sans KR",sans-serif`;
    L.forEach((ch, k) => g.fillText(ch, 32, 128 + (k - (L.length - 1) / 2) * fs * 1.08 + fs * 0.36));
  });
  map.colorSpace = T.SRGBColorSpace;
  const sign = new T.Mesh(new T.PlaneGeometry(27, 104), new T.MeshBasicMaterial({ map }));
  sign.material.color.setScalar(1.35);
  sign.position.set(cx - w * 0.42, 92, z + f + 26);
  sign.rotation.y = -0.32;
  scene.add(sign);
  // 젖은 바닥에 번진 간판 빛
  scene.add(flat(90, 190, glowMat(c, 0.3), cx - w * 0.3, 0.4, z + f + 78));
}

export function city(scene) {
  const ground = street(scene);
  const root = new Bone(null);
  scene.add(root);
  for (let x = -760, i = 0; x < 780; i++) { const w = 130 + rnd() * 90; building(scene, root, i, x, w); x += w; }
  const crate = (x, z, s, c, r) => {
    const b = new Bone(root, x, 0, z);
    b.rotation.y = r;
    b.a(tb(s, s, s), c, [0, s / 2, 0]).a(tb(s + 2, 3, s + 2), '#4b5378', [0, s, 0]).a(tb(s + 2, 3, s + 2), '#4b5378', [0, 2, 0]).a(tb(s * 0.5, 3, 1), '#05d9e8', [0, s * 0.6, s / 2 + 0.6], [0, 0, 0], 1.4);
  };
  crate(-330, -150, 34, '#3a4a6e', 0.2); crate(-292, -164, 26, '#46507a', -0.2); crate(350, 120, 34, '#3a4a6e', 0.4); crate(390, 150, 28, '#5a3a6e', 0.1); crate(-400, 210, 32, '#46507a', 0.3);
  const v = new Bone(root, -120, 0, -196);
  v.a(tb(34, 58, 22), '#3a52b0', [0, 29, 0]).a(tb(22, 30, 1), '#bff6ff', [-3, 36, 11.4], [0, 0, 0], 0.9).a(tb(5, 16, 1), '#ffe08a', [12, 34, 11.4], [0, 0, 0], 1).a(tb(24, 7, 1), '#12142a', [-1, 10, 11.4]);
  for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) v.a(cyl(1.7, 1.7, 6, 6), NEON[(r + k) % 5], [-10 + k * 5, 27 + r * 9, 12]);
  for (const [x, z] of [[-250, -90], [280, -100], [-60, 330], [430, 260]]) {
    const b = new Bone(root, x, 0, z);
    b.a(cyl(2.4, 3.6, 104, 7), '#4b5378', [0, 52, 0]).a(cyl(7, 8, 6, 8), '#2c3150', [0, 3, 0]).a(tb(34, 3, 4), '#4b5378', [15, 103, 0]).a(tb(20, 2.6, 6), '#c9f4ff', [22, 100.4, 0], [0, 0, 0], 1.8);
    scene.add(flat(210, 210, glowMat('#5fc8ff', 0.26), x + 22, 0.5, z));
  }
  for (const [x, z] of [[120, 150], [-180, 120], [60, -120]]) new Bone(root, x, 0, z).a(cyl(15, 15, 1, 16), '#59638c', [0, 0.4, 0]).a(torus(11, 1, 18), '#23283f', [0, 1, 0], [Math.PI / 2, 0, 0]);
  root.bake(toonMat());

  const N = 160, pos = new Float32Array(N * 6), drops = Array.from({ length: N }, () => [(Math.random() - 0.5) * 900, Math.random() * 320, (Math.random() - 0.5) * 800]);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  const rain = new T.LineSegments(g, new T.LineBasicMaterial({ color: '#9cc8ff', transparent: true, opacity: 0.13 }));
  rain.frustumCulled = false;
  scene.add(rain);
  return {
    /** 비침을 그릴 때 숨길 것 */
    skip: [ground, rain],
    rain(dt, cx, cz) {
      drops.forEach((r, k) => {
        r[1] -= dt * 620;
        if (r[1] < 0) r[1] += 320;
        pos.set([cx + r[0], r[1], cz + r[2], cx + r[0] + 2, r[1] + 15, cz + r[2]], k * 6);
      });
      g.attributes.position.needsUpdate = true;
    },
  };
}
