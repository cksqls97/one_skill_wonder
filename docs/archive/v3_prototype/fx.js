import * as T from 'three';
export const time = { value: 0 };
const NOISE = `float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}`;
const VS = 'varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
const mk = (frag, uniforms, o = {}) =>
  new T.ShaderMaterial({ uniforms: { t: time, ...uniforms }, vertexShader: VS, fragmentShader: `uniform float t; varying vec2 vUv; ${NOISE} ${frag}`, transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, ...o });
const col = (c) => ({ value: new T.Color(c) });

/** 초승달 (u 호를 따라, v 안→밖), 가운데가 솟아 부피가 보임 */
export function crescentGeo(R, thick, spread, lift, seg = 40) {
  const pos = [], uv = [], ix = [];
  for (let i = 0; i <= seg; i++)
    for (let j = 0; j <= 4; j++) {
      const u = i / seg, v = j / 4, a = (u - 0.5) * 2 * spread, w = Math.max(0, Math.sin(Math.PI * u)) ** 0.7, r = R - thick * w * (1 - v);
      pos.push(Math.sin(a) * r, Math.sin(Math.PI * v) * lift * w, Math.cos(a) * r - R * 0.75);
      uv.push(u, v);
    }
  for (let i = 0; i < seg; i++) for (let j = 0; j < 4; j++) { const a = i * 5 + j, b = a + 5; ix.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(ix);
  return g;
}
export const waveMat = (a, b) =>
  mk(`uniform vec3 A,B; uniform float o; void main(){ float e=max(0.,sin(3.14159*vUv.x)); float s=n(vec2(vUv.x*26.,vUv.y*2.5+t*9.));
    float edge=smoothstep(.62,.93,vUv.y); float body=smoothstep(0.,.8,vUv.y)*(.35+.65*s);
    vec3 c=mix(A,B,edge)+vec3(1.)*smoothstep(.8,.97,vUv.y)*.7;
    gl_FragColor=vec4(c*(body+edge*1.1),(body*.75+edge)*pow(e,.45)*o); }`, { A: col(a), B: col(b), o: { value: 1 } });
/** 칼 궤적: 진행 p에 따라 쓸고 지나감 */
export const slashMat = (a, b) =>
  mk(`uniform vec3 A,B; uniform float p,d; void main(){ float u=d>0.?vUv.x:1.-vUv.x; float hd=p*1.6; float tail=smoothstep(hd-.75,hd,u)*step(u,hd);
    float s=n(vec2(u*9.-t*3.,vUv.y*22.)); float e=smoothstep(0.,.9,vUv.y); vec3 c=mix(A,B,e*tail)+vec3(.9)*pow(vUv.y,7.)*tail;
    gl_FragColor=vec4(c,tail*e*(.45+.55*s)*(1.-smoothstep(.55,1.,p))); }`, { A: col(a), B: col(b), p: { value: 0 }, d: { value: 1 } });
/** 바닥 충격 고리 */
export const ringMat = (a) =>
  mk(`uniform vec3 A; uniform float p; void main(){ vec2 q=vUv*2.-1.; float r=length(q); float w=mix(.22,.03,p); float k=smoothstep(p-w,p,r)*(1.-smoothstep(p,p+.02,r));
    float an=atan(q.y,q.x); k*=.55+.45*n(vec2(an*7.,2.)); gl_FragColor=vec4(A*1.3,k*(1.-p)); }`, { A: col(a), p: { value: 0 } });
/** 바닥에 떨어지는 빛 */
export const glowMat = (a, k = 0.5) => mk('uniform vec3 A; uniform float k; void main(){ float r=length(vUv*2.-1.); gl_FragColor=vec4(A,pow(max(0.,1.-r),2.)*k); }', { A: col(a), k: { value: k } });
/** 예고 줄: 가장자리는 또렷, 안쪽은 시간에 따라 참 */
const WARN = 'vec3 c=mix(vec3(1.,.42,.08),vec3(1.,.12,.16),p);';
export const laneMat = () =>
  mk(`uniform float p,len; void main(){ float e=abs(vUv.x*2.-1.); float edge=smoothstep(.82,.9,e); float fill=step(e,p)*.34+.10; float st=step(.5,fract(vUv.y*len/22.-t*.9))*.10; ${WARN} gl_FragColor=vec4(c,edge*.95+fill+st); }`, { p: { value: 0 }, len: { value: 600 } }, { blending: T.NormalBlending });
export const circMat = () =>
  mk(`uniform float p; void main(){ float r=length(vUv*2.-1.); float edge=smoothstep(.93,.95,r)*(1.-smoothstep(.985,1.,r)); float fill=step(r,p)*.34+step(r,.97)*.12; ${WARN} gl_FragColor=vec4(c,edge*.95+fill); }`, { p: { value: 0 } }, { blending: T.NormalBlending });
/** 전기가 흐르는 줄 (폭 전체가 판정) */
export const voltMat = () =>
  mk(`uniform float o,len; void main(){ float x=vUv.x*2.-1.; float y=vUv.y*len/26.; float tt=floor(t*14.);
    float a=(n(vec2(y*1.3,tt))-.5)*1.1; float b=(n(vec2(y*2.3+7.,tt+3.))-.5)*1.4; float k=.09/(abs(x-a)+.05)+.05/(abs(x-b)+.05);
    float base=(1.-abs(x))*.35+smoothstep(.86,.96,abs(x))*.5; vec3 c=mix(vec3(1.,.62,.05),vec3(1.,.97,.75),clamp(k*.7,0.,1.));
    gl_FragColor=vec4(c*min(1.5,base*.6+k*.55),clamp((base*.7+k*.7)*o,0.,1.)); }`, { o: { value: 1 }, len: { value: 600 } });

/** 입자 (늘어나는 불꽃·조각) 한 번에 그림 */
export class Sparks {
  constructor(scene, cap = 900) {
    this.cap = cap;
    this.list = [];
    this.m = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial(), cap);
    this.m.frustumCulled = false;
    this.m.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.m.setColorAt(0, new T.Color());
    this.m.count = 0;
    scene.add(this.m);
    this.o = new T.Object3D();
    this.c = new T.Color();
    this.v = new T.Vector3();
  }
  add(p) { if (this.list.length < this.cap) this.list.push({ g: 260, drag: 1.5, s: 1.6, stretch: 0.035, ...p, age: 0 }); }
  burst(x, y, z, color, n, sp, o = {}) {
    for (let i = 0; i < n; i++) {
      const a = o.dir !== undefined ? o.dir + (Math.random() - 0.5) * (o.fan ?? 1.2) : Math.random() * 6.283, k = sp * (0.35 + Math.random() * 0.8);
      this.add({ x, y, z, vx: Math.sin(a) * k, vz: Math.cos(a) * k, vy: (o.up ?? 60) * (0.3 + Math.random()), color, life: 0.25 + Math.random() * 0.35, ...o.p });
    }
  }
  update(dt) {
    let n = 0;
    const { o, c, v } = this;
    this.list = this.list.filter((p) => {
      p.age += dt;
      if (p.age > p.life) return false;
      p.vy -= p.g * dt;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vz *= d;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.8) { p.y = 0.8; p.vy *= -0.35; p.vx *= 0.7; p.vz *= 0.7; }
      const k = 1 - p.age / p.life, sp = Math.hypot(p.vx, p.vy, p.vz);
      o.position.set(p.x, p.y, p.z);
      if (p.cube) o.rotation.set(p.age * 9, p.age * 7, 0);
      else o.lookAt(v.set(p.x + p.vx, p.y + p.vy + 0.001, p.z + p.vz));
      const s = p.s * (p.cube ? Math.min(1, k * 2) : k);
      o.scale.set(s, s, p.cube ? s : s + sp * p.stretch);
      o.updateMatrix();
      this.m.setMatrixAt(n, o.matrix);
      this.m.setColorAt(n++, c.set(p.color).multiplyScalar(p.cube ? 0.8 : 1.7));
      return true;
    });
    this.m.count = n;
    this.m.instanceMatrix.needsUpdate = true;
    this.m.instanceColor.needsUpdate = true;
  }
}
/** 지나온 길을 따라 남는 띠 */
export class Ribbon {
  constructor(scene, a, b, w, n = 16) {
    this.n = n; this.w = w; this.pts = []; this.pos = new Float32Array(n * 6);
    const g = new T.BufferGeometry(), uv = [], ix = [];
    for (let i = 0; i < n; i++) { uv.push(0, i / (n - 1), 1, i / (n - 1)); if (i < n - 1) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
    g.setAttribute('position', new T.BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(ix);
    this.mat = mk('uniform vec3 A,B; void main(){ float k=1.-vUv.y; float x=abs(vUv.x*2.-1.); float s=n(vec2(vUv.x*7.,vUv.y*9.-t*7.)); gl_FragColor=vec4(mix(A,B,k*k),(1.-x)*k*k*(.35+.65*s)*.8); }', { A: col(a), B: col(b) });
    this.m = new T.Mesh(g, this.mat);
    this.m.frustumCulled = false;
    this.m.visible = false;
    scene.add(this.m);
  }
  push(x, y, z) { this.pts.unshift([x, y, z]); if (this.pts.length > this.n) this.pts.pop(); this.draw(); }
  shrink() { this.pts.pop(); this.draw(); }
  draw() {
    const P = this.pts;
    this.m.visible = P.length > 2;
    if (!this.m.visible) return;
    for (let i = 0; i < this.n; i++) {
      const at = Math.min(i, P.length - 1), a = P[at], b = P[Math.min(i + 1, P.length - 1)], c = P[Math.max(0, at - 1)];
      let dx = c[0] - b[0], dz = c[2] - b[2];
      const l = Math.hypot(dx, dz) || 1, w = this.w * (1 - (i / this.n) * 0.6);
      dx = (dx / l) * w; dz = (dz / l) * w;
      this.pos.set([a[0] - dz, a[1], a[2] + dx, a[0] + dz, a[1], a[2] - dx], i * 6);
    }
    this.m.geometry.attributes.position.needsUpdate = true;
  }
}
