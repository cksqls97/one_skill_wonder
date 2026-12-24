// 모델링 도구: 도형을 뼈마다 하나로 합치고(정점 색 + 발광), 외곽선을 따로 만듦
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const ramp = new T.DataTexture(new Uint8Array([70, 70, 150, 215, 255]), 5, 1, T.RedFormat);
ramp.minFilter = ramp.magFilter = T.NearestFilter;
ramp.needsUpdate = true;

export function toonMat() {
  const m = new T.MeshToonMaterial({ vertexColors: true, gradientMap: ramp });
  m.userData.flash = { value: 0 };
  m.onBeforeCompile = (s) => {
    s.uniforms.uFlash = m.userData.flash;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow; varying float vGlow; varying vec3 vN2;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGlow = glow; vN2 = normalize(normalMatrix * objectNormal);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow; varying vec3 vN2; uniform float uFlash;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += vColor.rgb * vGlow;
        float rim = smoothstep(.62, .72, 1. - abs(normalize(vN2).z)) * max(0., vN2.y * .6 + .4);
        totalEmissiveRadiance += vec3(.16, .30, .48) * rim * (1. - step(.01, vGlow));
        totalEmissiveRadiance += vec3(uFlash);`,
      );
  };
  return m;
}
export const outlineMat = new T.ShaderMaterial({
  side: T.BackSide,
  uniforms: { w: { value: 1 }, c: { value: new T.Color('#05060f') } },
  vertexShader: 'attribute vec3 on; uniform float w; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position + on * w, 1.); }',
  fragmentShader: 'uniform vec3 c; void main(){ gl_FragColor = vec4(c, 1.); }',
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
