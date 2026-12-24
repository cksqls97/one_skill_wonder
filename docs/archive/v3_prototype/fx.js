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
/** 검기: 바깥 날이 희게 빛나는 또렷한 초승달 (무늬가 흔들리지 않음) */
export const waveMat = (a, b) =>
  mk(`uniform vec3 A,B; uniform float o; void main(){ float e=pow(max(0.,sin(3.14159*vUv.x)),.4); float body=smoothstep(.0,.75,vUv.y); float edge=smoothstep(.7,.86,vUv.y);
    vec3 c=mix(A,B,edge)+vec3(.8)*smoothstep(.84,.96,vUv.y); gl_FragColor=vec4(c,(body*.75+edge*.6)*e*o); }`, { A: col(a), B: col(b), o: { value: 1 } });
/** 뒤로 가늘어지는 곧은 꼬리: 어디서 날아왔는지 보임 (v 0 = 머리) */
export const trailMat = (a) => mk('uniform vec3 A; uniform float o; void main(){ float x=abs(vUv.x*2.-1.), k=1.-vUv.y; gl_FragColor=vec4(A,smoothstep(k,k*.2,x)*k*.55*o); }', { A: col(a), o: { value: 1 } });
/** 칼 궤적: 진행 p에 따라 쓸고 지나감 */
export const slashMat = (a, b) =>
  mk(`uniform vec3 A,B; uniform float p,d; void main(){ float u=d>0.?vUv.x:1.-vUv.x; float hd=min(1.05,p*2.2); float tail=smoothstep(hd-.85,hd,u)*step(u,hd);
    float e=smoothstep(.1,.95,vUv.y); vec3 c=mix(A,B,e*tail)+vec3(.8)*smoothstep(.86,.97,vUv.y)*tail;
    gl_FragColor=vec4(c*1.25,tail*(.25+e*.9)*(1.-smoothstep(.5,1.,p))); }`, { A: col(a), B: col(b), p: { value: 0 }, d: { value: 1 } });
/** 맞은 자국: 베인 방향으로 길게 갈라지는 빛 */
export const cutMat = (a) =>
  mk('uniform vec3 A; uniform float p; void main(){ vec2 q=abs(vUv*2.-1.); float w=(1.-q.y)*(1.-p); float k=1.-smoothstep(w*.55,w,q.x); gl_FragColor=vec4(mix(A,vec3(1.6),1.-smoothstep(0.,w*.6,q.x)),k*(1.-p*p)); }', { A: col(a), p: { value: 0 } });
/** 내 발밑 표시: 가는 청록 고리 */
export const meMat = () => mk('void main(){ float r=length(vUv*2.-1.); gl_FragColor=vec4(.1,.85,1.,(smoothstep(.78,.84,r)*(1.-smoothstep(.93,.99,r)))*.6+(1.-r)*.12*step(r,1.)); }', {});
/** 바닥 충격 고리 */
export const ringMat = (a) =>
  mk(`uniform vec3 A; uniform float p; void main(){ vec2 q=vUv*2.-1.; float r=length(q); float w=mix(.22,.03,p); float k=smoothstep(p-w,p,r)*(1.-smoothstep(p,p+.02,r));
    float an=atan(q.y,q.x); k*=.55+.45*n(vec2(an*7.,2.)); gl_FragColor=vec4(A*1.3,k*(1.-p)); }`, { A: col(a), p: { value: 0 } });
/** 바닥에 떨어지는 빛 */
export const glowMat = (a, k = 0.5) => mk('uniform vec3 A; uniform float k; void main(){ float r=length(vUv*2.-1.); gl_FragColor=vec4(A,pow(max(0.,1.-r),2.)*k); }', { A: col(a), k: { value: k } });
/*
 * 위험 표시는 모두 빨강 하나. 테두리 = 맞는 범위, 안쪽이 차올라 테두리에 닿는 순간 = 맞는 순간(p=1).
 * on=1이면 지금 맞는 중: 범위 전체가 진하게 참
 */
const RED = 'vec3 c=vec3(1.,.10,.14);', dangerU = () => ({ p: { value: 0 }, on: { value: 0 }, o: { value: 1 } });
const danger = (frag, u = {}) => mk(`uniform float p,on,o; ${frag}`, { ...dangerU(), ...u }, { blending: T.NormalBlending });
export const laneMat = () => danger(`void main(){ float e=abs(vUv.x*2.-1.); float edge=smoothstep(.80,.86,e); float f=step(e,p); ${RED} float a=max(edge*.95,.16+f*.36+on*.06); gl_FragColor=vec4(c*(1.+on*.1),a*o); }`);
export const circMat = () => danger(`void main(){ float r=length(vUv*2.-1.); if(r>1.) discard; float edge=smoothstep(.93,.95,r); float f=step(r,p); ${RED} gl_FragColor=vec4(c*(1.+on*.1),max(edge*.95,.16+f*.36+on*.1)*o); }`);
/** 부채꼴 (half = 반각) */
export const coneMat = (half) => danger(`uniform float hf; void main(){ vec2 q=vUv*2.-1.; float r=length(q),a=abs(atan(q.x,q.y)); if(r>1.||a>hf) discard; float edge=max(smoothstep(.90,.94,r),smoothstep(hf-.05/max(r,.1),hf-.03/max(r,.1),a)); float f=step(r,p); ${RED} gl_FragColor=vec4(c*(1.+on*.1),max(edge*.9,.16+f*.36+on*.1)*o); }`, { hf: { value: half } });
/** 전기 줄기: 빨간 범위 위에 흐르는 노란 번개. 모양이 뛰지 않고 이어서 흐름 */
export const voltMat = () =>
  mk(`uniform float o,len; void main(){ float x=vUv.x*2.-1.; float y=vUv.y*len/30.;
    float a=(n(vec2(y*1.2-t*1.6,t*.9))-.5)*1.1; float b=(n(vec2(y*1.7+t*1.3,t*.7+9.))-.5)*1.3; float k=.10/(abs(x-a)+.06)+.05/(abs(x-b)+.06);
    gl_FragColor=vec4(mix(vec3(1.,.55,.05),vec3(1.,.95,.7),clamp(k*.7,0.,1.))*min(1.3,k),clamp(k*.75,0.,1.)*o); }`, { o: { value: 1 }, len: { value: 600 } });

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
      if (p.to && p.age > 0.3) { // 내게 날아와 흡수되는 조각
        const dx = p.to.x - p.x, dy = 20 - p.y, dz = p.to.z - p.z, l = Math.hypot(dx, dy, dz), e = 1 - Math.exp(-9 * dt), k = 420;
        if (l < 16) return false;
        p.vx += ((dx / l) * k - p.vx) * e; p.vy += ((dy / l) * k - p.vy) * e; p.vz += ((dz / l) * k - p.vz) * e; p.g = 0;
      }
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
