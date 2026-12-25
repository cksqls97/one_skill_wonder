// 스킬·공격 이펙트 (V3): 그림 시트 없이 셰이더 하나로 그리는 만화풍 모양들. 어떤 이펙트가 어떤 모양·색을 쓰는지는 data/visuals.json stage3d.fx.
// 규칙: 색은 세 단계(흰 심 → 밝은 색 → 본색)로 또렷하게 나누고, 나타날 때 빠르고 사라질 때는 얇아지거나 조각나며 사라짐. 화면 전체 번쩍임·빠른 깜빡임은 쓰지 않음.
// 자리는 전투 좌표 그대로 화면과 1:1로 맞음 (stage.ts의 땅 늘림과 같은 계산)
import * as T from 'three';

export const PATTERNS = ['slash', 'crescent', 'vortex', 'burst', 'ring', 'beam', 'cut', 'bolt', 'flame', 'blast', 'aura', 'pillar', 'blade', 'mark', 'crack', 'gather', 'sonic', 'rain', 'chain', 'shards', 'fill', 'glyph', 'mine', 'streak', 'jet'] as const;
export type Pattern = (typeof PATTERNS)[number];

/** 이펙트 하나의 정의 (data/visuals.json stage3d.fx.keys) */
export interface Fx3dDef {
  p: Pattern;
  /** 전투가 알려 준 반지름(직선은 폭)에 곱하는 크기, 기본 1 */
  size?: number;
  /** 바닥에 깔림: 캐릭터·적의 몸에 가려짐. 없으면 모든 것 위에 */
  ground?: boolean;
  /** 'skill' 주력 스킬(진화 단계) 색, 'basic' 기본 베기 색, 아니면 [본색, 밝은 색]. 기본 'skill' */
  tone?: 'skill' | 'basic' | [string, string];
  alpha?: number;
  /** 갈래·줄 수 (모양마다 뜻이 다름) */
  n?: number;
  /** 땅에 남아 있는 동안(불길·전선)의 모양, 멈춰 둘 진행 정도. 없으면 같은 모양 */
  hold?: { p: Pattern; t?: number; alpha?: number };
  /** 처음 나타날 때 튀는 입자: 개수, 속도, 위로 뜨는 속도, 네모 조각 */
  sparks?: { n: number; speed: number; up?: number; cube?: boolean };
}
export interface Fx3dConfig {
  /** 이펙트 이름 → 정의. 이름이 없으면 '__' 뒤 꼬리(예: '__aura')로 찾음 */
  keys: Record<string, Fx3dDef>;
  /** 스킬마다의 본색·밝은 색 (진화 단계 0) */
  skills: Record<string, [string, string]>;
  /** 내 이펙트가 화면을 cover 비율보다 많이 덮거나 count개보다 많으면 옅게 하되 min 아래로는 내리지 않음 */
  comfort: { cover: number; count: number; min: number };
}
export interface FxTone {
  /** 지금 주력 스킬과 진화 단계 색 (단계 0이면 null) */
  skillId: string;
  evolution: [string, string] | null;
}

/** 이펙트를 놓는 모양 (전투 좌표) */
export interface FxShape {
  kind: 'circle' | 'cone' | 'line';
  x: number;
  y: number;
  angle: number;
  /** 원·부채꼴 반지름, 고리 모양 공격의 안쪽 반지름 */
  radius: number;
  inner: number;
  /** 부채꼴 반각 */
  half: number;
  /** 직선: 시작점에서의 거리, 길이, 폭 */
  from: number;
  length: number;
  width: number;
}
export interface FxPlace {
  shape: FxShape;
  /** 진행 0~1, 지난 시간(초) */
  t: number;
  age: number;
  /** 같은 이펙트가 매번 조금씩 다르게 보이게 하는 값 0~1 */
  seed: number;
  alpha: number;
  /** 적 공격: 맞는 범위 밖으로 넘치지 않게 자름 */
  clip: boolean;
  /** 땅에 남아 있는 동안 */
  hold: boolean;
}
type FxDraw = FxPlace & { colors: [string, string] };

/** 멈춰 있는 이펙트의 진행 정도 */
const HOLD_T = 0.12;
const BASIC_SKILL = 'skill_basic_attack';

export function fxColors(cfg: Fx3dConfig, def: Fx3dDef, tone: FxTone): [string, string] {
  if (Array.isArray(def.tone)) return def.tone;
  if (def.tone === 'basic' && tone.skillId !== BASIC_SKILL) return cfg.skills[BASIC_SKILL]!;
  return tone.evolution ?? cfg.skills[tone.skillId] ?? cfg.skills[BASIC_SKILL]!;
}

export function fx3dDef(cfg: Fx3dConfig, key: string): Fx3dDef | undefined {
  const tail = key.lastIndexOf('__');
  return cfg.keys[key] ?? (tail > 0 ? cfg.keys[key.slice(tail)] : undefined);
}

const CAP = 320;
/** 높이: 바닥 것은 땅 바로 위, 위에 그리는 것은 깊이를 보지 않으므로 값의 뜻이 없음 */
const HEIGHT = { ground: 1.7, air: 40 };
/** 모양의 바깥으로 넘치는 정도 (판을 이만큼 크게 잡음) */
const SPILL: Partial<Record<Pattern, number>> = { crescent: 2.5, blade: 2.8, beam: 2.6, bolt: 1.6, slash: 1.12, pillar: 1.6, mark: 1.5, burst: 1.1 };
const CLIP_FLAG = 100;
const LAUNCH = { from: 0.3, speed: 4 };
const CONE_FILLING: ReadonlySet<Pattern> = new Set(['slash', 'flame', 'jet', 'shards', 'fill', 'sonic', 'ring', 'crack', 'vortex']);
const KIND = { circle: 0, cone: 1, line: 2 } as const;

const FRAGMENT = `
varying vec2 vL, vW; varying vec4 vA, vB, vC, vM; varying vec4 vN;
uniform float uK;
const float PI = 3.14159265;
float h1(float n){ return fract(sin(n * 127.1) * 43758.5453); }
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h2(i), h2(i + vec2(1., 0.)), f.x), mix(h2(i + vec2(0., 1.)), h2(i + 1.), f.x), f.y); }
float fb(vec2 p){ return ns(p) * .58 + ns(p * 2.1 + 7.) * .28 + ns(p * 4.3 + 3.) * .14; }
float aa(float d){ float w = max(fwidth(d), 1e-4); return clamp(.5 - d / w, 0., 1.); }
float eo(float x){ x = 1. - clamp(x, 0., 1.); return 1. - x * x * x; }
float sat(float x){ return clamp(x, 0., 1.); }
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
vec3 col = vec3(0.); float al = 0.;
void lay(vec3 c, float k){ col = mix(col, c, k); al = k + al * (1. - k); }
vec3 A, B, W, D;
// 세 단계 색: 0 심 ~ 1 가장자리
vec3 tone(float q){ return q < .34 ? W : q < .68 ? B : A; }
// 양 끝이 뾰족한 얇은 베기 하나: p = 가운데 기준(-1~1), t = 진행
void cutLine(vec2 p, float t, float w){
  if (t <= 0. || t >= 1.) return;
  float e = eo(t / .32) * 2. - 1.;
  float l = w * max(0., 1. - p.x * p.x) * pow(1. - t, 1.4);
  float d = max(abs(p.y) - l, p.x - e);
  col += A * .5 * exp(-max(0., d) * 26.) * (1. - t) * step(p.x, e) * step(abs(p.x), 1.);
  lay(tone(abs(p.y) / max(l, 1e-3) * 1.1), aa(d));
}
// 칼 하나: 앞(+x)이 뾰족하고, 위아래 면의 밝기가 달라 각져 보임
void kite(vec2 p, float len, float w){
  float x = p.x / len;
  float l = x > .15 ? w * (1. - (x - .15) / .85) : w * smoothstep(-1., -.2, x) * .8 + w * .2 * step(-1., x);
  float d = max(abs(p.y) - l, max(-x - 1., x - 1.) * len);
  lay(D, aa(d - .09));
  lay(p.y < 0. ? W : mix(A, B, .45), aa(d));
}
float shapeD(){
  float r = length(vL), kind = vA.y;
  if (kind < .5) return max(r - vA.z, vA.w - r);
  if (kind < 1.5) { float a = abs(atan(vL.y, vL.x)) - vB.x; return max(r - vA.z, a > 1.5708 ? r : r * sin(a)); }
  return max(max(vB.y - vL.x, vL.x - vB.y - vB.z), abs(vL.y) - vB.w * .5);
}
void main(){
  float id = floor(vA.x + .5), kind = vA.y, R = max(vA.z, .001), t = sat(vC.x), age = vC.y, seed = vC.z;
  float n = vC.w; bool clip = n > ${CLIP_FLAG}. - .5; if (clip) n -= ${CLIP_FLAG}.;
  A = vM.rgb; B = vN.rgb; W = mix(B, vec3(1.), .5) * 1.5; D = A * .16;
  vec2 q = vL / R; float r = length(q), an = atan(q.y, q.x);
  float X = (vL.x - vB.y) / max(vB.z, .001), Y = vL.y / max(vB.w * .5, .001);
  bool line = kind > 1.5;
  float sd = shapeD();
  if (id < .5) { // slash: 쓸고 지나가는 궤적
    float half_ = kind > .5 ? vB.x : 2.3, dir = seed > .5 ? 1. : -1.;
    float s = an * dir / max(half_, .05), head = mix(-1.08, 1.12, eo(t / .5)), tail = head - s, er = sat((t - .4) / .6);
    float k = sat(1. - tail / 1.9), w = min(.36, 40. / R) * pow(k, .75) * min(1., tail * 5.) * (1. - er * .55), q1 = (.97 - r) / max(w, .001);
    float d = max(r - .97, .97 - w - r) * R;
    float st = ns(vec2(r * 24. + seed * 9., s * 2.4));
    float on = aa(d) * step(0., tail) * step(abs(s), 1.02) * smoothstep(er * 1.25 - .12, er * 1.25, st * .8 + (1. - q1) * .35);
    col += A * .45 * exp(-max(0., d) * .16) * k * (1. - er) * step(0., tail) * step(abs(s), 1.);
    lay(tone(q1 + .12 * st), on * (q1 > .68 ? .82 : 1.));
  } else if (id < 1.5) { // crescent: 날아가는 초승달
    float d = max(length(q - vec2(-.3, 0.)) - 1., 1.06 - length(q - vec2(-.86, 0.)));
    float lane = floor(q.y * 7.), len = .5 + 1.5 * h1(lane + 3.), tr = (q.x + .15 + .5 * q.y * q.y) / -len;
    float on = step(0., tr) * step(tr, 1.) * (1. - tr) * (1. - tr) * smoothstep(.92, .5, abs(q.y)) * smoothstep(.5 * (1. - tr) + .02, .5 * (1. - tr) - .12, abs(fract(q.y * 7.) - .5));
    lay(mix(B, A, sat(tr * 2.)), on * .75);
    col += A * .35 * exp(-max(0., d) * 8.);
    float in_ = -d / .2 + .12 * sin(age * 17. + q.y * 9.);
    lay(in_ > .62 ? W : in_ > .22 ? B : A, aa(d * R));
  } else if (id < 2.5) { // vortex: 휘감는 바람
    float arms = n > 0. ? n : 3., ph = (an + age * 7. + log(max(r, .04)) * 2.4) * arms / (2. * PI), s = fract(ph), id2 = floor(ph);
    float env = smoothstep(.12, .4, r) * smoothstep(1., .82, r), w = .62 * env, st = ns(vec2(r * 9. + id2 * 3., an * 3. + age * 2.));
    lay(A * .5, .16 * smoothstep(1., .5, r));
    float on = smoothstep(0., .04, s) * (1. - smoothstep(w - .05, w, s)) * step(.02, w) * smoothstep(.12, .3, st + .25 * (1. - s / max(w, .01)));
    lay(tone(.2 + .8 * s / max(w, .01)), on * .9);
  } else if (id < 3.5) { // burst: 맞은 순간의 별
    float k = n > 0. ? n : 6., a = an + seed * 6.28, g = eo(t / .28), hole = sat((t - .22) / .78);
    float l = mix(.3, 1., pow(abs(cos(a * k * .5)), 9.)) * mix(.72, 1., h1(floor(a * k / PI * .5 + .5) + seed * 9.)) * g;
    float d = max(r - l, hole * hole * l * 1.02 - r) * R;
    col += A * .6 * exp(-r * 4.) * (1. - t);
    lay(tone(r / max(l, .01) * .95), aa(d));
  } else if (id < 4.5) { // ring: 퍼지는 고리
    float in0 = vA.w / R, g = mix(max(.12, in0), .97, eo(t)), w = min(.24, 26. / R) * (1. - t) + .012, d = max(r - g, g - w - r);
    float br = ns(vec2(cos(an), sin(an)) * 3.4 + seed * 11.), on = aa(d * R) * smoothstep(t * 1.3 - .5, t * 1.3 - .34, br);
    lay(tone((g - r) / w * .95), on);
    lay(A, .5 * aa((abs(r - g * .72) - .012) * R) * (1. - t));
  } else if (id < 5.5) { // beam: 광선
    float sh = t < .1 ? t / .1 : pow(1. - (t - .1) / .9, 1.2), y = abs(Y), tp = min(1., X * 14.) * min(1., (1. - X) * 9.);
    float w = sh * tp * (.86 + .14 * ns(vec2(X * vB.z * .05 - age * 11., seed * 9.)));
    float on = step(0., X) * step(X, 1.);
    col += A * .7 * exp(-max(0., y - w) * 2.6) * sh * on;
    // 폭이 넓은 광선도 흰 심은 가늘게 (화면이 하얗게 덮이지 않게)
    lay(tone(max(y / max(w, .001) * 1.02, y * vB.w * .5 / 30.)), aa((y - w) * vB.w * .5) * on);
  } else if (id < 6.5) { // cut: 얇은 베기 (n번, 저마다 다른 각도)
    vec2 p = line ? vec2(X * 2. - 1., vL.y / max(vB.z * .5, .001)) : q;
    float c = max(1., n), w = line ? sat(vB.w / max(vB.z, .001)) : .13;
    for (float i = 0.; i < 8.; i++) { if (i >= c) break;
      float st = c > 1. ? i / c * .55 : 0., a = c > 1. ? (c < 2.5 ? (i * 2. - 1.) * .62 : i * 2.399 + seed * 6.28) : 0.;
      vec2 o = c > 2.5 ? (vec2(h1(i + seed), h1(i * 3. + seed)) - .5) * .7 : vec2(0.);
      cutLine(rot(a) * (p - o), (t - st) / (1. - st) * (c > 2.5 ? 1.7 : 1.), w); }
  } else if (id < 7.5) { // bolt: 전기 줄기
    float c = line ? 1. : (n > 0. ? n : 6.), len, across, base;
    if (line) { len = X; across = vL.y; base = vB.w * .5; }
    else { float s = (an + PI) * c / (2. * PI) + seed; float k = floor(s); len = r / mix(.7, 1., h1(k + 5.)); across = (fract(s) - .5) * 2. * PI / c * r * R; base = R * .16; seed += h1(k); }
    float env = pow(sat(sin(sat(len) * PI)), .35), f = age * 5. + seed * 40.;
    float fade = line ? 1. : 1. - t, on = step(0., len) * step(len, 1.);
    float sc = line ? vB.z * .022 : 5.;
    for (float i = 0.; i < 2.; i++) {
      float y0 = ((ns(vec2(len * sc + f, i * 9. + seed * 7.)) - .5) * 1.3 + (ns(vec2(len * sc * 3.1 - f * 1.7, i * 5. + 2.)) - .5) * .6) * base * env;
      float d = abs(across - y0), w = max(1.1, base * .2) * (i > .5 ? .55 : 1.) * fade;
      col += A * .5 * exp(-d / (w * 2.2)) * on * fade;
      lay(tone(d / max(w, .01) * .95), aa(d - w) * on * step(.03, fade)); }
    if (!line) lay(tone(r * 5.), aa((r - .2 * (1. - t)) * R));
  } else if (id < 8.5) { // flame: 불길 (화면 위로 타오름)
    vec2 p = vW * .062; float m = sat(-sd / 5.), v = fb(vec2(p.x + seed, p.y + age * 2.3)) * 1.05 + .22 * ns(vec2(p.x * 2.7, p.y * 2. + age * 4.6)) - .12;
    v *= m * mix(.82, 1., m);
    // 맞는 범위 끝까지 달아오른 바닥이 차고, 그 위로 불꽃이 탐 (꼭짓점·가장자리에 빈 곳이 없게)
    lay(A * .42, .62 * aa(sd)); lay(A, .85 * aa(max(sd, -sd - 2.2)));
    lay(A * .55, smoothstep(.26, .3, v) * .75); lay(A, smoothstep(.40, .43, v)); lay(B, smoothstep(.55, .58, v)); lay(W, smoothstep(.72, .75, v));
  } else if (id < 9.5) { // blast: 폭발 (직선이면 줄줄이)
    vec2 p = q; float tt = t, sd2 = seed;
    if (line) { float w = max(vB.w, 14.), c = floor((vL.x - vB.y) / w); p = vec2((fract((vL.x - vB.y) / w) - .5), vL.y / w) * 1.7; sd2 += h1(c); tt = sat(t * 1.5 - c * w / max(vB.z, 1.) * .5); R = w * .6; }
    float rr = length(p), g = eo(tt / .45) * .95; vec2 dr = p / max(rr, .001);
    rr += (ns(dr * 2.3 + sd2 * 17.) - .5) * .34 * g;
    float hole = sat((tt - .22) / .78), f = fb(p * 2.6 + sd2 * 9. + vec2(0., tt)), d = rr - g;
    float on = aa(d * R) * smoothstep(hole * 1.15 - .1, hole * 1.15 - .03, f + .1 * (rr / max(g, .01))) * step(.001, tt);
    vec3 c = tt < .16 ? W : f - tt * .5 > .32 ? B : f - tt * .62 > .1 ? A : mix(A * .35, vec3(.10, .11, .17), .55);
    col += A * .7 * exp(-rr * 3.) * (1. - tt) * step(.001, tt);
    lay(c, on * (1. - .25 * tt));
  } else if (id < 10.5) { // aura: 발밑의 도는 문양
    float in_ = min(1., age * 5.) , g = mix(.6, .94, eo(age * 4.));
    lay(A, .2 * smoothstep(1., .2, r) * in_);
    lay(B, aa((abs(r - g) - .018) * R) * in_);
    lay(W, aa((abs(r - g + .1) - .03) * R) * step(.45, fract((an + age * 1.3) * 12. / PI)) * in_);
    lay(A, aa((abs(r - g * .62) - .016) * R) * step(.3, fract((an - age * .9) * 3. / PI)) * in_);
  } else if (id < 11.5) { // pillar: 솟는 빛기둥
    float up = -q.y, w = .36 * pow(1. - t, .7) * eo(t / .12), y = sat((up + .9) / 2.3), x = abs(q.x);
    float st = ns(vec2(q.x * 9. + seed * 9., q.y * 1.4 + age * 7.)), l = w * (1. - y * .55) * (.8 + .4 * st), on = step(-.9 - .4 * sqrt(max(0., l * l - x * x)), up) * (1. - smoothstep(.55, 1., y + .25 * st));
    col += A * .6 * exp(-max(0., x - l) * 9.) * on * (1. - t);
    lay(tone(x / max(l, .001)), aa((x - l) * R) * on);
    float e = length(vec2(q.x, (q.y - .86) * 2.1)); lay(B, aa((abs(e - .62 * eo(t * 1.6)) - .05 * (1. - t)) * R) * (1. - t));
  } else if (id < 12.5) { // blade: 떠다니는 칼
    float tr = -q.x - .8; float on = step(0., tr) * exp(-tr * 1.5) * smoothstep(.22, .0, abs(q.y)); lay(A, on * .6);
    col += A * .4 * exp(-max(0., length(vec2(q.x * .55, q.y * 1.5)) - .2) * 3.);
    kite(q, 1.95, .46);
  } else if (id < 13.5) { // mark: 조여드는 조준 표식
    vec2 p = rot(age * .7 + seed) * q / mix(1.35, 1., eo(t * 2.5)); vec2 b = abs(p); float m = max(b.x, b.y), mi = min(b.x, b.y), f = 1. - sat((t - .75) * 4.);
    lay(tone((.86 - m) * 5.), aa(max(abs(m - .8) - .055, .42 - mi) * R) * f);
    lay(W, aa((b.x + b.y - .13) * R) * f);
    col += A * .18 * exp(-abs(r - .8) * 8.) * f;
  } else if (id < 14.5) { // crack: 갈라지는 땅
    float c = n > 0. ? n : 7., s = (an + PI) * c / (2. * PI) + seed, k = floor(s), l = mix(.62, .98, h1(k + seed * 7.)) * eo(t / .25), fade = 1. - sat((t - .55) / .45);
    float ac = (fract(s) - .5 + (ns(vec2(r * 7., k * 3. + seed * 9.)) - .5) * .55 * smoothstep(0., .5, r)) * 2. * PI / c * r, w = .05 * (1. - r / max(l, .01)) + .004;
    float d = max(abs(ac) - w, r - l);
    lay(A, aa((d - .03) * R) * fade * .9); lay(vec3(.02, .02, .05), aa(d * R) * fade);
    float g = eo(t * 1.2) * .97, w2 = min(.2, 20. / R) * (1. - t), dd = max(r - g, g - w2 - r), du = fb(q * 3.4 + seed * 7.);
    lay(tone((g - r) / max(w2, .01)), aa(dd * R) * smoothstep(t * .9 - .2, t * .9 - .1, du));
    lay(W, aa((r - .42 * (1. - t * 4.)) * R) * step(t, .25));
  } else if (id < 15.5) { // gather: 안으로 모여듦
    float c, y, x;
    if (line) { y = Y; x = X; float s = fract(x * 3. - t * 2.6); lay(tone(abs(y) + (1. - s) * .8), aa((abs(y) - s * sin(PI * sat(x))) * vB.w * .5) * step(0., x) * step(x, 1.)); }
    else { c = 26.; float s = (an + PI) * c / (2. * PI), k = floor(s); float h = h1(k + seed * 31.), at = 1.05 - fract(h + t * 1.1) * .95;
      float len = .26, u = (r - at) / len, w = .32 * sat(u) * step(u, 1.) ; w = u > 0. && u < 1. ? .34 * (1. - u) * min(1., u * 8.) : 0.;
      lay(tone(u), aa((abs(fract(s) - .5) - w) * r * R * .24) * step(.001, w) * sin(PI * t)); }
  } else if (id < 16.5) { // sonic: 음파
    float u = line ? X : (length(vL) - vA.w) / max(R - vA.w, .01), s = fract(u * 4.2 - age * 2.6), k = .34 * smoothstep(0., .15, u) * (1. - .4 * u);
    float wob = .06 * sin(an * 14. + age * 9.); s = fract(s + wob);
    lay(tone(s / max(k, .01)), (1. - smoothstep(k - .04, k, s)) * .85);
    lay(A, .14);
  } else if (id < 17.5) { // rain: 떨어져 꽂히는 칼
    float c = n > 0. ? n : 6.;
    for (float i = 0.; i < 9.; i++) { if (i >= c) break;
      vec2 o = (vec2(h1(i * 1.7 + seed), h1(i * 3.1 + seed)) - .5) * vec2(1.5, .9); float u = sat((t - i / c * .5) / .22), f = 1. - sat((t - .75) * 4.);
      vec2 p = q - o - vec2(0., -1.7 * (1. - u * u)); if (u > 0.) { vec3 c0 = col; float a0 = al; kite(vec2(p.y, p.x) * 3.4, 1.5, .36); col = mix(c0, col, f); al = mix(a0, al, f); }
      float g = length((q - o - vec2(0., .4)) * vec2(1., 1.8)), v = sat((t - i / c * .5 - .2) / .3); lay(B, aa((abs(g - .4 * v) - .03 * (1. - v)) * R) * step(.001, v) * step(v, .999)); }
  } else if (id < 18.5) { // chain: 이어진 사슬
    float u = (vL.x - vB.y) / max(vB.w * .9, 5.), k = floor(u); vec2 p = vec2(fract(u) - .5, Y * .5); bool odd = mod(k, 2.) > .5;
    float d = odd ? max(abs(p.y) - .1, abs(p.x) - .62) : abs(length(p * vec2(.86, 1.)) - .42) - .1, on = step(0., X) * step(X, eo(t * 3.)) * (1. - sat((t - .7) / .3));
    lay(D, aa((d - .07) * vB.w) * on); lay(p.y < 0. ? W : B, aa(d * vB.w) * on);
  } else if (id < 19.5) { // shards: 깨져 흩어지는 조각
    float cs = line ? 9. : kind > .5 ? 12. : clamp(R * .3, 8., 20.); vec2 p = vL / cs / (line ? 1. : mix(.8, 1.12, eo(t))); vec2 i = floor(p), f = fract(p); float f1 = 9., f2 = 9.; vec2 c = vec2(0.);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y); vec2 o = vec2(h2(i + g + seed * 13.), h2(i + g + 31.)); float d = length(g + o - f); if (d < f1) { f2 = f1; f1 = d; c = i + g; } else if (d < f2) f2 = d; }
    float h = h2(c + 5.), gap = mix(.05, .55, t * t), life = 1. - sat((t - h * .55) / .45);
    float on = aa((gap - (f2 - f1)) * cs) * step(.02, life);
    lay(h > .8 ? mix(B, W, .5) : h > .4 ? B : A, on * (.55 + .45 * h) * min(1., life * 2.));
  } else if (id < 20.5) { // fill: 맞은 범위가 짧게 밝아짐
    float k = (1. - t) * (1. - t); lay(A, .42 * k * aa(sd)); lay(W, k * aa(max(sd, -sd - 2.6)));
  } else if (id < 21.5) { // glyph: 불러오는 문양
    float g = eo(t * 3.), f = 1. - sat((t - .6) / .4), a = age * .8; vec2 p = q / max(g, .01), h = abs(rot(a) * p); float hx = max(h.x * .866 + h.y * .5, h.y);
    vec2 p2 = abs(rot(-a * 1.4) * p); float sq = max(p2.x, p2.y);
    lay(A, .22 * smoothstep(1., 0., r) * f); lay(B, aa((abs(length(p) - .93) - .025) * R) * f); lay(W, aa((abs(hx - .7) - .03) * R) * f); lay(A, aa((abs(sq - .42) - .03) * R) * f);
  } else if (id < 22.5) { // mine: 깔린 지뢰
    float p = .5 + .5 * sin(age * 6.28), S = 2. * PI;
    // 닿으면 터지는 범위: 끊어진 고리와 천천히 도는 감지 빛
    lay(A, .12 * smoothstep(1., .35, r));
    lay(A, .34 * pow(fract((an - age * 1.5) / S), 3.) * smoothstep(.97, .9, r) * smoothstep(.4, .5, r));
    lay(A, aa((abs(r - .93) - .03) * R) * step(.4, fract((an + age * .5) * 8. / PI)) * .9);
    // 몸통: 땅에 박히며 조금 커 보였다가 제 크기로
    vec2 u = q / (1. + .7 * pow(max(0., 1. - age / .16), 2.)); float ur = length(u), ua = atan(u.y, u.x);
    lay(vec3(.01, .01, .03), .6 * aa((length((u - vec2(.04, .12)) * vec2(1., 1.15)) - .5) * R));
    // 땅을 움켜쥔 발 여섯
    float lx = (fract(ua * 6. / S + .25) - .5) * S / 6. * ur, ld = max(abs(lx) - .085 * (1.25 - ur), max(ur - .62, .3 - ur));
    lay(vec3(.02, .03, .07), aa((ld - .03) * R)); lay(lx * cos(ua) < 0. ? vec3(.42, .50, .68) : vec3(.20, .25, .40), aa(ld * R));
    // 둥근 껍데기: 왼쪽 위에서 빛
    float sh = smoothstep(.34, -.36, u.x * .55 + u.y);
    lay(vec3(.02, .03, .07), aa((ur - .455) * R)); lay(mix(vec3(.10, .13, .24), vec3(.46, .54, .72), sh), aa((ur - .42) * R));
    vec2 b8 = vec2(ur - .365, (fract(ua * 8. / S) - .5) * S / 8. * ur); lay(mix(vec3(.05, .06, .12), vec3(.8, .88, 1.), step(b8.y, 0.)), aa((length(b8) - .026) * R));
    lay(vec3(.04, .05, .11), aa((ur - .315) * R)); lay(mix(vec3(.26, .32, .48), vec3(.09, .12, .22), sh), aa((ur - .285) * R));
    lay(B, aa((abs(ur - .225) - .028) * R) * step(.3, fract(ua * 3. / S + age * .12)));
    // 가운데 신관: 1초에 한 번 밝아짐
    lay(vec3(.02, .03, .06), aa((ur - .165) * R)); lay(mix(A * .55, W, p), aa((ur - .125) * R)); lay(vec3(1.), .85 * aa((length(u + vec2(.045, .05)) - .032) * R));
    col += A * .35 * p * exp(-r * 5.);
  } else if (id < 23.5) { // streak: 지나간 자리의 속도선
    vec2 p = line ? vec2(X, Y) : vec2(q.x * .5 + .5, q.y); float l = ns(vec2(p.y * 6. + seed * 17., p.x * 1.6 - t * 2.2)), e = (1. - p.y * p.y) * smoothstep(0., .25, p.x) * step(p.x, 1.) * step(0., p.x);
    float v = l * .75 + e * .55 - t * 1.05; lay(A, smoothstep(.42, .47, v) * .8 * step(.01, e)); lay(B, smoothstep(.62, .66, v) * step(.01, e)); lay(W, smoothstep(.80, .84, v) * step(.01, e));
  } else { // jet: 꼭짓점에서 뿜어져 나가는 불길. 맞는 범위는 옅은 바탕과 테두리로 보임
    float w = an / max(vB.x, .05), far = r * R;
    float v = fb(vec2(an * 6. + seed * 9., far * .02 - age * 3.4)) * .8 + ns(vec2(an * 15., far * .05 - age * 7.)) * .3;
    v += .34 * (1. - r) - .34 * w * w * smoothstep(0., .25, r) - .14 * smoothstep(.75, 1., r);
    lay(A * .38, .4 * aa(sd)); lay(A, .8 * aa(max(sd, -sd - 2.2)));
    lay(A * .6, smoothstep(.40, .50, v) * .6); lay(A, smoothstep(.56, .60, v) * .85); lay(B, smoothstep(.72, .76, v) * .9); lay(W, smoothstep(.92, .96, v));
  }
  float cl = clip || (id > 14.5 && id < 16.5) || (id > 18.5 && id < 19.5) ? aa(sd) : 1.;
  float k = vM.a * (clip ? 1. : uK) * cl;
  if (al <= .003 && dot(col, col) < 1e-6) discard;
  // 옅어질 때 뒤를 가리는 정도를 조금 더 빨리 줄임: 흰 심이 회색으로 탁해지지 않고 빛으로 남음
  gl_FragColor = vec4(col * k, al * pow(k, 1.3));
}`;

/** 이펙트를 놓는 판 묶음: 매 프레임 begin → add(이펙트마다) → end. 한 번에 그림 */
class Layer {
  readonly mesh: T.Mesh;
  private readonly geo = new T.InstancedBufferGeometry();
  private readonly attrs: Record<'place' | 'quad' | 'sa' | 'sb' | 'sc' | 'ca' | 'cb', T.InstancedBufferAttribute>;
  private readonly k = { value: 1 };
  private n = 0;
  /** 내 이펙트가 덮는 넓이와 개수 */
  cover = 0;
  own = 0;
  constructor(scene: T.Scene, height: number, stretch: number, cosTilt: number, over: boolean) {
    const plane = new T.PlaneGeometry(2, 2);
    this.geo.setAttribute('position', plane.attributes.position!);
    this.geo.setIndex(plane.index);
    const attr = () => {
      const a = new T.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
      a.setUsage(T.DynamicDrawUsage);
      return a;
    };
    this.attrs = { place: attr(), quad: attr(), sa: attr(), sb: attr(), sc: attr(), ca: attr(), cb: attr() };
    for (const [k, a] of Object.entries(this.attrs)) this.geo.setAttribute(k, a);
    this.geo.instanceCount = 0;
    // 화면에서 (x, y)에 보이도록: 높이만큼 땅 좌표를 당김
    const z = `(w.y + ${(height * cosTilt).toFixed(4)}) * ${stretch.toFixed(5)}`;
    this.mesh = new T.Mesh(
      this.geo,
      new T.ShaderMaterial({
        uniforms: { uK: this.k },
        vertexShader: `attribute vec4 place, quad, sa, sb, sc, ca, cb; varying vec2 vL, vW; varying vec4 vA, vB, vC, vM, vN;
          void main(){ vL = quad.xy + position.xy * quad.zw; vA = sa; vB = sb; vC = sc; vM = ca; vN = cb;
            vec2 w = place.xy + vec2(place.z * vL.x - place.w * vL.y, place.w * vL.x + place.z * vL.y); vW = w;
            gl_Position = projectionMatrix * viewMatrix * vec4(w.x, ${height.toFixed(1)}, ${z}, 1.); }`,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
        depthTest: !over,
        side: T.DoubleSide,
        // 색에 알파를 미리 곱함: 덮는 색과 더하는 빛을 한 번에
        blending: T.CustomBlending,
        blendSrc: T.OneFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = over ? 30 : 6;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }
  begin(): void {
    this.n = 0;
    this.cover = 0;
    this.own = 0;
  }
  add(def: Fx3dDef, d: FxDraw, a: T.Color, b: T.Color): void {
    if (this.n >= CAP || d.alpha <= 0.004) return;
    const { place, quad, sa, sb, sc, ca, cb } = this.attrs;
    const i = this.n++;
    const s = d.shape;
    const size = d.clip ? 1 : (def.size ?? 1);
    const spill = d.clip ? 1.02 : (SPILL[def.p] ?? 1.04);
    // 검기는 손에서 커지며 나감 (여러 갈래가 몸을 가리지 않게)
    const R = s.radius * size * (def.p === 'crescent' && !d.clip ? Math.min(1, LAUNCH.from + d.age * LAUNCH.speed) : 1);
    const width = s.width * size;
    if (!d.clip) this.own++;
    place.setXYZW(i, s.x, s.y, Math.cos(s.angle), Math.sin(s.angle));
    if (s.kind === 'line') {
      const hy = Math.max(width * 0.5 * (def.p === 'cut' ? 1.4 : spill), 4);
      quad.setXYZW(i, s.from + s.length / 2, 0, s.length / 2 + 2, hy);
      if (!d.clip) this.cover += s.length * hy * 2 * d.alpha;
    } else {
      quad.setXYZW(i, 0, 0, R * spill, R * spill);
      if (!d.clip) this.cover += R * R * 3 * d.alpha;
    }
    sa.setXYZW(i, PATTERNS.indexOf(def.p), KIND[s.kind], R, s.inner * size);
    sb.setXYZW(i, s.half, s.from, s.length, width);
    sc.setXYZW(i, d.t, d.age, d.seed, (def.n ?? 0) + (d.clip ? CLIP_FLAG : 0));
    ca.setXYZW(i, a.r, a.g, a.b, d.alpha);
    cb.setXYZW(i, b.r, b.g, b.b, 1);
  }
  /** k: 내 이펙트를 옅게 하는 배율 */
  end(k: number): void {
    this.k.value = k;
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) for (const a of Object.values(this.attrs)) a.needsUpdate = true;
  }
  get count(): number {
    return this.n;
  }
}

/** 전투 이펙트 모두 */
export class Vfx {
  private readonly ground: Layer;
  private readonly air: Layer;
  private readonly colors = new Map<string, T.Color>();
  constructor(scene: T.Scene, stretch: number, cosTilt: number) {
    this.ground = new Layer(scene, HEIGHT.ground, stretch, cosTilt, false);
    this.air = new Layer(scene, HEIGHT.air, stretch, cosTilt, true);
  }
  private color(c: string): T.Color {
    let v = this.colors.get(c);
    if (!v) this.colors.set(c, (v = new T.Color(c)));
    return v;
  }
  begin(): void {
    this.ground.begin();
    this.air.begin();
  }
  add(def: Fx3dDef, d: FxDraw): void {
    let use = def;
    let { t, alpha, shape } = d;
    if (d.hold) {
      use = { ...def, ...def.hold };
      t = def.hold?.t ?? HOLD_T;
      alpha *= def.hold?.alpha ?? 1;
    } else alpha *= def.alpha ?? 1;
    // 부채꼴로 온 것 중 부채꼴을 채우지 않는 모양은 그 가운데에
    if (shape.kind === 'cone' && !d.clip && !CONE_FILLING.has(use.p)) shape = { ...shape, kind: 'circle', x: shape.x + (Math.cos(shape.angle) * shape.radius) / 2, y: shape.y + (Math.sin(shape.angle) * shape.radius) / 2, radius: shape.radius / 2 };
    (def.ground ? this.ground : this.air).add(use, { ...d, shape, t, alpha }, this.color(d.colors[0]), this.color(d.colors[1]));
  }
  /** 내 이펙트가 화면을 많이 덮거나 너무 많이 겹치면 옅게 (눈 피로) */
  /** mine: 내 이펙트를 더 옅게 하는 배율 */
  end(viewArea: number, comfort: Fx3dConfig['comfort'], mine = 1): void {
    const cover = (this.ground.cover + this.air.cover) / Math.max(1, viewArea);
    const count = this.ground.own + this.air.own;
    const k = mine * Math.max(comfort.min, Math.min(1, Math.sqrt(comfort.cover / Math.max(cover, 1e-6)), Math.sqrt(comfort.count / Math.max(count, 1))));
    this.ground.end(k);
    this.air.end(k);
  }
  get count(): number {
    return this.ground.count + this.air.count;
  }
}
