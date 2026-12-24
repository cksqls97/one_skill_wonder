// 모델링 도구: 도형을 뼈마다 하나로 합치고(정점 색 + 발광), 외곽선을 따로 만듦
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const ramp = new T.DataTexture(new Uint8Array([70, 70, 150, 215, 255]), 5, 1, T.RedFormat);
ramp.minFilter = ramp.magFilter = T.NearestFilter;
ramp.needsUpdate = true;

/** 흩어짐: 몸을 작은 칸으로 나눠 칸마다 다른 때에 사라짐 (d 0~1) */
const DIS = `float cell(vec3 p){ p=floor(p*.62+.01); return fract(sin(dot(p,vec3(12.99,78.23,37.72)))*43758.55); }`;
export function toonMat() {
  const m = new T.MeshToonMaterial({ vertexColors: true, gradientMap: ramp });
  m.userData.flash = { value: 0 };
  m.userData.dis = { value: 0 };
  m.onBeforeCompile = (s) => {
    s.uniforms.uFlash = m.userData.flash;
    s.uniforms.uDis = m.userData.dis;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow; varying float vGlow; varying vec3 vN2, vP;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGlow = glow; vP = position; vN2 = normalize(normalMatrix * objectNormal);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow; varying vec3 vN2, vP; uniform float uFlash, uDis; ' + DIS)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += vColor.rgb * vGlow;
        float rim = smoothstep(.62, .72, 1. - abs(normalize(vN2).z)) * max(0., vN2.y * .6 + .4);
        totalEmissiveRadiance += vec3(.30, .46, .72) * rim * (1. - step(.01, vGlow));
        totalEmissiveRadiance += vec3(uFlash);
        if (uDis > 0.) { float q = cell(vP) - uDis * 1.05; if (q < 0.) discard; totalEmissiveRadiance += vec3(.12, .75, .62) * (1. - smoothstep(0., .22, q)); }`,
      );
  };
  return m;
}
export const outlineMat = new T.ShaderMaterial({
  side: T.BackSide,
  uniforms: { w: { value: 1 }, c: { value: new T.Color('#05060f') }, d: { value: 0 } },
  vertexShader: 'attribute vec3 on; uniform float w; varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position + on * w, 1.); }',
  fragmentShader: DIS + 'uniform vec3 c; uniform float d; varying vec3 vP; void main(){ if (d > 0. && cell(vP) < d * 1.05) discard; gl_FragColor = vec4(c, 1.); }',
});

/** 위쪽을 좁히거나 넓힌 상자 */
export function tb(w, h, d, tw = 1, td = tw) {
  const g = new T.BoxGeometry(w, h, d);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * tw, p.getY(i), p.getZ(i) * td);
  g.computeVertexNormals();
  return g;
}
export const cyl = (rt, rb, h, n = 8) => new T.CylinderGeometry(rt, rb, h, n);
export const sph = (r, a = 10, b = 7) => new T.SphereGeometry(r, a, b);
export const cone = (r, h, n = 5) => new T.ConeGeometry(r, h, n);
export const torus = (r, t, n = 14, arc = Math.PI * 2) => new T.TorusGeometry(r, t, 6, n, arc);

const E = new T.Euler(), Q = new T.Quaternion(), M = new T.Matrix4(), V = new T.Vector3(), SC = new T.Vector3();
export class Bone extends T.Group {
  constructor(parent, x = 0, y = 0, z = 0) {
    super();
    this.position.set(x, y, z);
    this.parts = [];
    parent?.add(this);
  }
  /** 도형 하나 붙이기: 색, 자리, 회전, 발광, 크기 */
  a(geo, color, p = [0, 0, 0], r = [0, 0, 0], glow = 0, s = [1, 1, 1]) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(M.compose(V.set(...p), Q.setFromEuler(E.set(...r)), SC.set(...s)));
    const n = g.attributes.position.count, c = new T.Color(color), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.setAttribute('color', new T.BufferAttribute(col, 3));
    g.setAttribute('glow', new T.BufferAttribute(new Float32Array(n).fill(glow), 1));
    this.parts.push(g);
    return this;
  }
  bake(mat, cache, key) {
    if (this.parts.length) {
      let g = cache?.[key];
      if (!g) {
        g = mergeGeometries(this.parts);
        const p = g.attributes.position, nn = g.attributes.normal, map = new Map(), on = new Float32Array(p.count * 3), ks = [];
        for (let i = 0; i < p.count; i++) {
          const k = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v * 20)).join();
          ks.push(k);
          if (!map.has(k)) map.set(k, new T.Vector3());
          const o = map.get(k);
          o.x += nn.getX(i); o.y += nn.getY(i); o.z += nn.getZ(i);
        }
        for (const o of map.values()) o.normalize();
        ks.forEach((k, i) => { const o = map.get(k); on.set([o.x, o.y, o.z], i * 3); });
        g.setAttribute('on', new T.BufferAttribute(on, 3));
        if (cache) cache[key] = g;
      }
      const m = new T.Mesh(g, mat);
      m.castShadow = m.receiveShadow = true;
      this.add(m, new T.Mesh(g, outlineMat));
      this.parts = [];
    }
    let i = 0;
    for (const c of [...this.children]) if (c instanceof Bone) c.bake(mat, cache, key + '/' + i++);
    return this;
  }
}

const vec = (a) => new T.Vector3(...a);
/**
 * 단면을 이어 뽑은 곡면. P = 중심선 점들, W = 점마다 [옆 반폭, 앞 두께, 뒤 두께(없으면 앞과 같음)]
 * n 단면 각 수, sm 점 사이 나눔 수, flat 면마다 각지게, side 옆 방향, front(up) 앞 방향
 */
export function sweep(P, W, { n = 8, sm = 4, flat = false, side = [1, 0, 0], front, up } = {}) {
  const C = new T.CatmullRomCurve3(P.map(vec), false, 'centripetal'), D = new T.CatmullRomCurve3(W.map(([a, b, c = b]) => vec([a, b, c])), false, 'centripetal');
  const k = (P.length - 1) * sm, S0 = vec(side), F0 = vec(front ?? up ?? [0, 0, 1]), pos = [], ix = [], S = new T.Vector3(), F = new T.Vector3();
  const at = (cv, A, u) => { if (sm > 1 && P.length > 2) return cv.getPoint(u); const x = u * (A.length - 1), i = Math.min(A.length - 2, Math.floor(x)); return cv.points[i].clone().lerp(cv.points[i + 1], x - i); };
  let flip = false;
  for (let i = 0; i <= k; i++) {
    const u = i / k, c = at(C, P, u), w = at(D, W, u), t = at(C, P, Math.min(1, u + 0.01)).sub(at(C, P, Math.max(0, u - 0.01))).normalize();
    S.copy(S0).addScaledVector(t, -S0.dot(t));
    if (S.lengthSq() < 1e-4) S.crossVectors(t, F0);
    S.normalize();
    F.crossVectors(S, t);
    flip = F.dot(F0) < 0;
    if (flip) F.negate();
    for (let j = 0; j < n; j++) { const a = (j / n) * Math.PI * 2, x = Math.cos(a) * Math.max(0.03, w.x), y = Math.sin(a), z = y * Math.max(0.03, y > 0 ? w.y : w.z); pos.push(c.x + S.x * x + F.x * z, c.y + S.y * x + F.y * z, c.z + S.z * x + F.z * z); }
    if (i < k) for (let j = 0; j < n; j++) { const a = i * n + j, b = i * n + ((j + 1) % n), d = a + n, e = b + n; flip ? ix.push(a, b, d, b, e, d) : ix.push(a, d, b, b, d, e); }
  }
  for (const [row, up2] of [[0, false], [k, true]]) { const c = at(C, P, row / k), m = pos.length / 3; pos.push(c.x, c.y, c.z); for (let j = 0; j < n; j++) { const a = row * n + j, b = row * n + ((j + 1) % n); up2 !== flip ? ix.push(m, b, a) : ix.push(m, a, b); } }
  let g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setIndex(ix);
  if (flat) g = g.toNonIndexed();
  g.computeVertexNormals();
  return g;
}

/** 목도리: 마디마다 앞 마디의 방향을 조금 늦게 따라감 (튕기지 않아 떨림이 없음) */
export class Scarf {
  constructor(scene, color, { n = 11, len = 3.6, w = 2 } = {}) {
    Object.assign(this, { n, len, w, ph: 0 });
    this.d = Array.from({ length: n }, () => new T.Vector3(0, -1, -0.4).normalize());
    this.p = Array.from({ length: n }, () => new T.Vector3());
    const g = new T.BufferGeometry(), ix = [];
    this.pos = new Float32Array(n * 6);
    g.setAttribute('position', new T.BufferAttribute(this.pos, 3));
    for (let i = 0; i < n - 1; i++) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(ix);
    this.m = new T.Mesh(g, new T.MeshToonMaterial({ color, emissive: color, emissiveIntensity: 0.55, side: T.DoubleSide, gradientMap: ramp }));
    this.m.frustumCulled = false;
    this.m.castShadow = true;
    scene.add(this.m);
  }
  /** a 매인 자리, back 뒤 방향(수평), v 속도 세기 0~1 */
  update(dt, a, back, v) {
    const { p, d, n, len } = this, D = new T.Vector3(back.x, -1.15 + v * 0.95, back.z).normalize(), S = new T.Vector3();
    this.ph += dt * (1.8 + v * 3.4);
    p[0].copy(a);
    for (let i = n - 1; i >= 0; i--) d[i].lerp(i ? d[i - 1] : D, 1 - Math.exp(-(i ? 26 : 12) * dt)).normalize();
    for (let i = 1; i < n; i++) {
      const e = d[i], l = Math.hypot(e.x, e.z) || 1, w = Math.sin(this.ph - i * 0.55) * 0.16 * (0.3 + v) * Math.min(1, i / 3);
      p[i].copy(p[i - 1]).addScaledVector(e, len);
      p[i].x += (-e.z / l) * w * len; p[i].z += (e.x / l) * w * len; p[i].y += w * len * 0.7;
      if (p[i].y < 2.5) p[i].y = 2.5;
    }
    for (let i = 0; i < n; i++) {
      S.subVectors(p[Math.min(n - 1, i + 1)], p[Math.max(0, i - 1)]);
      const l = Math.hypot(S.x, S.z) || 1, w = this.w * (i === n - 1 ? 0.05 : 0.75 + 0.5 * (i / n)), h = 0.65 * w, sx = (-S.z / l) * w * 0.75, sz = (S.x / l) * w * 0.75;
      this.pos.set([p[i].x + sx, p[i].y + h, p[i].z + sz, p[i].x - sx, p[i].y - h, p[i].z - sz], i * 6);
    }
    this.m.geometry.attributes.position.needsUpdate = true;
    this.m.geometry.computeVertexNormals();
  }
}
