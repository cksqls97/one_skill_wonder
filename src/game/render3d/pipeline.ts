// 화면 마무리 (V3): 장면을 부드러운 가장자리로 그리고, 밝은 곳만 번지게 한 뒤, 가장자리 어둡게·흑백(시간 정지)을 한 번에 처리.
// three의 기본 후처리 묶음보다 단계를 줄여 가볍게 만듦
import * as T from 'three';

/** 번짐 단계의 해상도 (화면의 1/n) */
const LEVELS = [4, 8, 16, 32];
const VS = 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const pass = (uniforms: Record<string, T.IUniform>, frag: string, additive = false): T.ShaderMaterial =>
  new T.ShaderMaterial({
    uniforms,
    vertexShader: VS,
    fragmentShader: `varying vec2 u; ${frag}`,
    depthTest: false,
    depthWrite: false,
    ...(additive ? { blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, transparent: true } : {}),
  });

export interface FinishOptions {
  bloom: { threshold: number; strength: number };
  vignette: { radius: number; strength: number };
}

export class Pipeline {
  private readonly scene: T.WebGLRenderTarget;
  private readonly mips: T.WebGLRenderTarget[];
  private readonly quad: T.Mesh;
  private readonly quadScene = new T.Scene();
  private readonly quadCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly bright: T.ShaderMaterial;
  private readonly down: T.ShaderMaterial;
  private readonly up: T.ShaderMaterial;
  private readonly out: T.ShaderMaterial;

  constructor(
    private readonly r: T.WebGLRenderer,
    samples: number,
    o: FinishOptions,
  ) {
    this.scene = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples });
    this.mips = LEVELS.map(() => new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, depthBuffer: false }));
    const tex = () => ({ t: { value: null as T.Texture | null }, px: { value: new T.Vector2() } });
    const box = 'vec3 box(sampler2D t, vec2 u, vec2 p){ return (texture2D(t, u + p * vec2(-1., -1.)).rgb + texture2D(t, u + p * vec2(1., -1.)).rgb + texture2D(t, u + p * vec2(-1., 1.)).rgb + texture2D(t, u + p).rgb) * .25; }';
    this.bright = pass({ ...tex(), th: { value: o.bloom.threshold } }, `uniform sampler2D t; uniform vec2 px; uniform float th; ${box} void main(){ vec3 c = min(box(t, u, px), vec3(4.)); float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * max(0., l - th) / max(l, .001), 1.); }`);
    this.down = pass(tex(), `uniform sampler2D t; uniform vec2 px; ${box} void main(){ gl_FragColor = vec4(box(t, u, px), 1.); }`);
    this.up = pass(tex(), `uniform sampler2D t; uniform vec2 px; ${box} void main(){ gl_FragColor = vec4(box(t, u, px) * .5 + box(t, u, px * 2.) * .5, 1.); }`, true);
    this.out = pass(
      { t: { value: null }, b: { value: null }, k: { value: o.bloom.strength }, vg: { value: new T.Vector2(o.vignette.radius, o.vignette.strength) }, gray: { value: 0 } },
      `uniform sampler2D t, b; uniform float k, gray; uniform vec2 vg;
      void main(){ vec3 c = texture2D(t, u).rgb + texture2D(b, u).rgb * k;
        c *= 1. - vg.y * smoothstep(vg.x * .6, 1.15, length((u - .5) * 2. * vec2(.82, .82)));
        c = mix(c, vec3(dot(c, vec3(.2126, .7152, .0722))), gray);
        c = clamp(c, 0., 1.);
        c = mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
        // 어두운 곳의 색 계단이 보이지 않게 아주 작은 잡음
        gl_FragColor = vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.99, 78.23))) * 43758.5) - .5) / 255., 1.); }`,
    );
    this.quad = new T.Mesh(new T.PlaneGeometry(2, 2), this.out);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  resize(w: number, h: number): void {
    this.scene.setSize(w, h);
    LEVELS.forEach((n, i) => this.mips[i]!.setSize(Math.max(1, Math.ceil(w / n)), Math.max(1, Math.ceil(h / n))));
  }

  private run(m: T.ShaderMaterial, from: T.WebGLRenderTarget, to: T.WebGLRenderTarget, clear = true): void {
    m.uniforms.t!.value = from.texture;
    (m.uniforms.px!.value as T.Vector2).set(1 / from.width, 1 / from.height);
    this.quad.material = m;
    this.r.autoClear = clear;
    this.r.setRenderTarget(to);
    this.r.render(this.quadScene, this.quadCam);
    this.r.autoClear = true;
  }

  render(scene: T.Scene, cam: T.Camera, gray: number): void {
    const { r, mips } = this;
    r.setRenderTarget(this.scene);
    r.render(scene, cam);
    r.shadowMap.autoUpdate = false;
    this.run(this.bright, this.scene, mips[0]!);
    for (let i = 1; i < mips.length; i++) this.run(this.down, mips[i - 1]!, mips[i]!);
    for (let i = mips.length - 1; i > 0; i--) this.run(this.up, mips[i]!, mips[i - 1]!, false);
    const u = this.out.uniforms;
    u.t!.value = this.scene.texture;
    u.b!.value = mips[0]!.texture;
    u.gray!.value = gray;
    this.quad.material = this.out;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
    r.shadowMap.autoUpdate = true;
  }
}
