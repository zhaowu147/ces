import * as THREE from 'three/webgpu';
import {
  Fn, uniform, texture, uv, vec2, vec3, vec4, float, sin, cos, atan, length, smoothstep, mix, clamp,
  fract, floor, normalize, abs, exp, pow, max, min, dot, Loop, mx_noise_float, mx_fractal_noise_float, fwidth,
  screenUV, pass, hash, log, sqrt
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

// ------------------------------------------------------------------ setup
const Q = new URLSearchParams(location.search);
const FORCE_GL = Q.has('gl');
const STILL = Q.has('still');
const FREEZE = Q.has('t') ? parseFloat(Q.get('t')) : null;
const ASPECT = 3.0;          // the LED wall is a very wide band
const DUR = 12.8;            // length of the source clip
const LOOP = DUR + 0.9;      // hold on black, then loop

const wrap = document.getElementById('stage');
const renderer = new THREE.WebGPURenderer({ antialias: false, forceWebGL: FORCE_GL, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setClearColor(0x000000, 1);
wrap.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const cam = new THREE.OrthographicCamera(-1.5, 1.5, 0.5, -0.5, 0.1, 10);
cam.position.z = 5;

const loader = new THREE.TextureLoader();
const T = {};
const names = ['s1_ground', 'puppet', 'face', 'eye', 'fingers', 'hands', 'eye2', 'emblem2'];
const loads = names.map(n => new Promise(res => loader.load('assets/' + n + '.jpg', tx => {
  tx.colorSpace = THREE.NoColorSpace; tx.wrapS = tx.wrapT = THREE.ClampToEdgeWrapping;
  tx.generateMipmaps = true; tx.minFilter = THREE.LinearMipmapLinearFilter; tx.anisotropy = 4;
  T[n] = tx; res();
}, undefined, () => res())));

// ------------------------------------------------------------------ uniforms
const uTime = uniform(0);      // global clip time (s)
const uDim = uniform(1);       // LED dimmer / strobe
const uFlash = uniform(0);     // full-white flash

// ------------------------------------------------------------------ helpers
const P = () => uv().sub(0.5).mul(vec2(ASPECT, 1));                 // x in [-1.5,1.5], y in [-.5,.5]
const rot = (p, a) => vec2(p.x.mul(cos(a)).sub(p.y.mul(sin(a))), p.x.mul(sin(a)).add(p.y.mul(cos(a))));
const n3 = (p) => mx_noise_float(p);                                 // ~[-1,1]
const fbm = (p, o = 4) => mx_fractal_noise_float(p, o, 2.0, 0.5);
// anti-aliased iso-line of a scalar field f (lines at integer values)
const iso = (f, w) => {
  const d = abs(fract(f.add(0.5)).sub(0.5));
  const fw = fwidth(f).max(1e-4);
  return float(1).sub(smoothstep(fw.mul(w), fw.mul(w + 1.2), d));
};
const ease = (x) => x.mul(x).mul(float(3).sub(x.mul(2)));
const sat = (x) => clamp(x, 0, 1);
const boilT = () => floor(uTime.mul(12)).div(12);                    // 12 fps "on twos" boil
const texUV = (name, q) => texture(T[name], q);

function layer(colorFn, order) {
  const m = new THREE.MeshBasicNodeMaterial();
  m.depthTest = false; m.depthWrite = false; m.transparent = true;
  const a = uniform(0);
  const c = colorFn();
  m.colorNode = vec4(c, a);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3, 1), m);
  mesh.renderOrder = order; mesh.visible = false;
  scene.add(mesh);
  return { mesh, a };
}

// lavender LED tint used by the bright scenes (the wall reads violet-white in the footage)
const lav = (lum) => vec3(lum).mul(mix(vec3(0.60, 0.55, 0.85), vec3(1.0, 0.985, 1.03), smoothstep(0.25, 1.0, lum)));

// long tangled pen-strokes: arcs of big circles that sweep through the field and twist into a vortex
const arcs = (p, t, n, twist, seed) => {
  const acc = float(0).toVar();
  Loop(n, ({ i }) => {
    const fi = float(i).add(seed);
    const h1 = hash(fi.add(1.3)); const h2 = hash(fi.add(29.7)); const h3 = hash(fi.add(57.1)); const h4 = hash(fi.add(91.9));
    const ca = h1.mul(6.2832).add(t.mul(twist).mul(h4.mul(0.6).add(0.4)));
    const cd = h2.mul(1.3).add(0.45);
    const c = vec2(cos(ca).mul(cd).mul(1.6), sin(ca).mul(cd));
    const R = length(c.mul(vec2(1.0, 1.0))).add(h3.sub(0.5).mul(0.7));
    const rel = p.sub(c);
    const dd = abs(length(rel).sub(R));
    // keep only the part of the circle that passes through the middle of the wall, with ragged ends
    const toO = normalize(c.negate());
    const cosA = dot(normalize(rel), toO);
    const span = h4.mul(0.5).add(0.45);
    const seg = smoothstep(float(1).sub(span), float(1).sub(span).add(0.25), cosA);
    const brk = smoothstep(-0.6, 0.1, sin(rel.x.mul(h1.mul(9.0).add(4.0)).add(fi.mul(3.1))).add(sin(rel.y.mul(h2.mul(11.0).add(5.0)).add(fi))).mul(0.5));
    const w = h3.mul(0.0011).add(0.0005);
    acc.assign(max(acc, smoothstep(w.add(0.0016), w, dd).mul(seg).mul(brk).mul(h2.mul(0.5).add(0.5))));
  });
  return acc;
};

// ================================================================== S1  lavender vortex (0 - 2.6)
const S1 = () => Fn(() => {
  const t = uTime;
  const p = P();
  const c = vec2(-0.05, 0.08);
  const d = p.sub(c);
  const re = length(d.mul(vec2(0.6, 1.0)));
  const glow = exp(re.mul(re).mul(-2.6));
  const wing = smoothstep(0.6, 1.5, abs(p.x));
  const cloud = fbm(vec3(p.mul(vec2(1.4, 2.6)), t.mul(0.06)), 4);
  let lum = float(0.26).add(glow.mul(0.74)).add(cloud.mul(0.08)).sub(wing.mul(0.10));
  // the wall flares white while a dark vortex core gathers in the middle (1.15 s ->)
  const brightK = smoothstep(1.1, 1.85, t);
  const coreK = smoothstep(1.15, 1.9, t);
  const core = smoothstep(1.0, 0.55, length(vec2(d.x.div(0.82), d.y.add(0.02).div(0.47))).add(cloud.mul(0.12))).mul(coreK);
  lum = mix(lum, float(0.82).add(cloud.mul(0.13)).add(glow.mul(0.06)), brightK);
  lum = mix(lum, float(0.2).add(cloud.mul(0.08)), core.mul(0.95));
  // tangled strokes, denser and tighter as the vortex winds up
  const den = float(0.6).add(smoothstep(0.0, 2.0, t).mul(0.4));
  const sw = t.mul(0.16).add(float(0.22).div(length(d).add(0.35)).mul(t.mul(0.45).add(0.2)));
  const q = rot(d, sw.mul(coreK.mul(0.8).add(0.6)));
  const spread = smoothstep(1.7, 0.35, abs(d.x)).mul(smoothstep(0.75, 0.2, abs(d.y)).mul(0.5).add(0.5));
  const ink = arcs(q, t, 72, 0.22, 0.0).mul(den).mul(spread);
  const inkCol = mix(float(0.07), float(0.97), max(smoothstep(0.15, 0.5, core), brightK));
  lum = mix(lum, inkCol, ink.mul(0.82));
  // gnarled ink silhouettes along the bottom edge
  const u0 = uv();
  const tb = boilT();
  const wob = vec2(n3(vec3(u0.mul(vec2(9, 5)), tb.mul(0.7))).mul(0.002), n3(vec3(u0.mul(vec2(7, 4)).add(5), tb.mul(0.7))).mul(0.0015));
  const gUV = vec2(u0.x.sub(0.5).mul(0.97).add(0.5).add(t.mul(0.002)), u0.y.mul(1.5).add(0.015)).add(wob);
  const g = texUV('s1_ground', gUV).r;
  const mist = brightK.mul(0.8).max(core);
  lum = lum.mul(mix(float(1), g.mul(0.92).add(0.0), float(1).sub(mist)));
  lum = lum.mul(smoothstep(-0.02, 0.06, u0.y).mul(0.7).add(0.3));
  return lav(lum);
})();

// ================================================================== S2  light burst (2.45 - 3.4)
const S2 = () => Fn(() => {
  const t = uTime;
  const p = P();
  const d = p.sub(vec2(-0.02, 0.02));
  const r = length(d.mul(vec2(0.8, 1)));
  const a = atan(d.y, d.x);
  const k = sat(t.sub(2.45).div(0.93));
  // wispy fur / flame strands: ridged, domain-warped noise combed around the core, in soft clumps
  const clump = smoothstep(-0.6, 0.3, fbm(vec3(p.mul(vec2(1.5, 2.6)), t.mul(0.25).add(4.0)), 4));
  const pr = rot(d, t.sub(2.45).mul(0.6).mul(float(0.5).div(length(d).add(0.35))));
  const wv = vec2(fbm(vec3(pr.mul(1.4), 1.0), 3), fbm(vec3(pr.mul(1.4).add(4.0), 2.0), 3));
  const qf = pr.add(wv.mul(0.55));
  const r1 = float(1).sub(abs(fbm(vec3(qf.mul(vec2(3.4, 5.2)), t.mul(0.2)), 4)));
  const r2 = float(1).sub(abs(fbm(vec3(qf.mul(vec2(8.0, 11.0)).add(9.0), t.mul(0.3)), 3)));
  const strands = pow(r1, 9.0).mul(0.7).add(pow(r2, 14.0).mul(0.45));
  let lum = float(0.07).add(strands.mul(clump.mul(0.7).add(0.3))).add(clump.mul(0.14)).add(exp(length(d).mul(-1.4)).mul(0.2));
  lum = lum.mul(smoothstep(1.65, 0.6, abs(p.x)).mul(0.55).add(0.45));
  // burst: holds small, then floods the wall
  const R = float(0.12).add(k.mul(0.06)).add(pow(k, 6.0).mul(2.6));
  const ray = pow(sat(n3(vec3(a.mul(7.0), 0.0, t.mul(2.0))).mul(0.5).add(0.5)), 2.5);
  const ray2 = pow(sat(n3(vec3(a.mul(31.0), 1.0, t.mul(2.5))).mul(0.5).add(0.5)), 5.0);
  const edgeR = R.mul(float(1).add(ray.mul(0.3)));
  const burst = smoothstep(edgeR.add(0.12), edgeR.sub(0.04), r);
  const halo = exp(r.sub(R).max(0).mul(-6.0)).mul(0.45).add(exp(r.mul(-2.2)).mul(0.25));
  const streak = ray2.mul(exp(r.sub(R).max(0).mul(-2.2))).mul(smoothstep(R.mul(0.7), R.mul(1.1), r)).mul(0.6);
  lum = max(lum, burst.mul(1.3)).add(halo).add(streak);
  return lav(lum.mul(0.95));
})();

// ================================================================== S3  marionette in strings (3.4 - 4.3)
const S3 = () => Fn(() => {
  const t = uTime;
  const p = P();
  const tb = boilT();
  const wash = fbm(vec3(p.mul(vec2(1.2, 2.0)), 3.0), 4);
  let lum = float(0.86).add(wash.mul(0.04));
  // crisscross puppet strings: long nearly-straight lines that jitter like plucked wire
  const s = float(0).toVar();
  Loop(60, ({ i }) => {
    const fi = float(i);
    const h1 = hash(fi.add(1.0)); const h2 = hash(fi.add(71.0)); const h3 = hash(fi.add(133.0));
    const ang = h1.mul(3.14159).add(sin(tb.mul(h2.mul(17.0).add(5.0)).add(fi)).mul(0.012));
    const nrm = vec2(cos(ang), sin(ang));
    const off = h2.sub(0.5).mul(1.6).add(sin(tb.mul(h3.mul(23.0).add(7.0)).add(fi.mul(2.0))).mul(0.008));
    const bend = sin(dot(p, vec2(nrm.y.negate(), nrm.x)).mul(h3.mul(3.0).add(1.0)).add(fi)).mul(0.012);
    const dd = abs(dot(p, nrm).sub(off).add(bend));
    const w = h3.mul(0.0012).add(0.0009);
    s.assign(max(s, smoothstep(w.add(0.0016), w, dd).mul(h3.mul(0.4).add(0.6))));
  });
  lum = mix(lum, float(0.12), s.mul(0.85));
  // charcoal figure, boiling
  const u0 = uv();
  const jit = vec2(n3(vec3(u0.mul(14.0), tb.mul(3.0))), n3(vec3(u0.mul(14.0).add(4.0), tb.mul(3.0)))).mul(0.0025);
  const sc = float(1.08).sub(t.sub(3.4).mul(0.03));
  const fUV = u0.sub(vec2(0.5, 0.5)).div(sc).add(vec2(0.5, 0.48)).add(jit);
  const fig = texUV('puppet', fUV).r;
  lum = lum.mul(mix(float(1), fig, 0.97));
  return lav(lum);
})();

// ================================================================== S4  giant over the paper edge (4.3 - 7.2)
const S4 = () => Fn(() => {
  const t = uTime;
  const lt = t.sub(4.3);
  const u0 = uv();
  const tb = boilT();
  const push = float(1.14).add(lt.mul(0.022));
  let q = u0.sub(vec2(0.5, 0.86)).div(push).add(vec2(0.5, 0.86));
  // hands pull outward a touch, head breathes
  const side = smoothstep(0.22, 0.42, abs(u0.x.sub(0.5)));
  q = q.add(vec2(sin(lt.mul(1.3)).mul(0.0035).mul(side).mul(u0.x.sub(0.5).sign()), lt.mul(-0.002).mul(side)));
  const jit = vec2(n3(vec3(q.mul(vec2(22, 9)), tb.mul(2.0))), n3(vec3(q.mul(vec2(22, 9)).add(7.0), tb.mul(2.0)))).mul(0.0012);
  const v = texUV('face', q.add(jit)).r;
  // ink-in on the cut
  const rev = smoothstep(0.0, 0.3, lt.add(fbm(vec3(q.mul(6.0), 0.0), 3).mul(0.08)));
  const lum = mix(float(0.0), v, rev);
  // hatch flicker
  const fl = float(1).add(n3(vec3(tb.mul(5.0), 0.0, 0.0)).mul(0.025));
  return lav(lum.mul(fl).mul(0.92));
})();

// ---------------------------------------------------------------- smoke used by the dark scenes
const smoke = (p, t, s) => {
  const w = vec2(fbm(vec3(p.mul(0.9 * s), t.mul(0.12)), 2), fbm(vec3(p.mul(0.9 * s).add(5.2), t.mul(0.12)), 2));
  const q = p.mul(1.7 * s).add(w.mul(0.35)).add(vec2(t.mul(-0.04), t.mul(0.07)));
  const f = fbm(vec3(q, t.mul(0.08)), 5);
  const f2 = fbm(vec3(q.add(vec2(0.035, 0.05)), t.mul(0.08)), 3);
  const dens = smoothstep(-0.12, 0.42, f);
  const lit = sat(f.sub(f2).mul(7.0).add(0.55));
  return dens.mul(lit.mul(0.7).add(0.45));
};

// eye drawn at centre c with height h (texture aspect 2.488)
const eyeSample = (p, c, h) => {
  const e = p.sub(c).div(vec2(h.mul(2.488), h)).add(0.5);
  const inside = smoothstep(0.0, 0.03, e.x).mul(smoothstep(1.0, 0.97, e.x)).mul(smoothstep(0.0, 0.05, e.y)).mul(smoothstep(1.0, 0.95, e.y));
  return { v: texUV('eye', e).r.mul(inside), e };
};

// light streaks shooting out of the eye corners: long, tapered, a few at a time
const streaks = (p, c, h, t, n, strength) => {
  const acc = float(0).toVar();
  Loop(n, ({ i }) => {
    const fi = float(i);
    const h1 = hash(fi.add(3.0)); const h2 = hash(fi.add(17.0)); const h3 = hash(fi.add(41.0));
    const right = h1.greaterThan(0.4);
    const sideS = right.select(float(1), float(-1));
    const o = c.add(vec2(sideS.mul(h.mul(1.1)), h.mul(h2.sub(0.5).mul(0.25))));
    const ang = h3.sub(0.5).mul(0.35).add(right.select(float(0), float(3.14159)));
    const dir = vec2(cos(ang), sin(ang));
    const rel = p.sub(o);
    const along = dot(rel, dir);
    const across = abs(dot(rel, vec2(dir.y.negate(), dir.x)).add(along.mul(along).mul(h2.sub(0.5)).mul(0.08)));
    const len = h2.mul(1.4).add(0.6);
    const phase = fract(t.mul(h1.mul(0.35).add(0.25)).add(h3));
    const head = phase.mul(len.add(1.5));
    const seg = smoothstep(head.sub(len), head, along).mul(smoothstep(head.add(0.02), head.sub(0.02), along)).mul(smoothstep(0.0, 0.08, along));
    const w = h1.mul(0.0035).add(0.0012).mul(float(1).sub(along.div(len.add(1.5)).mul(0.5)));
    acc.addAssign(smoothstep(w.mul(2.5), w.mul(0.2), across).mul(seg).mul(h3.mul(0.5).add(0.5)));
  });
  return acc.mul(strength);
};

// ================================================================== S5  the eye on black (7.2 - 8.0)
const S5 = () => Fn(() => {
  const t = uTime;
  const lt = t.sub(7.2);
  const p = P();
  const h = float(1.08).add(lt.mul(0.04));
  const c = vec2(-0.08, 0.03);
  const sm = smoke(p, t, 1.0);
  const smMask = smoothstep(-0.2, 1.1, p.x).mul(0.8).add(smoothstep(0.0, -0.45, p.y).mul(0.5)).add(0.1);
  let col = vec3(0.45, 0.53, 0.56).mul(sm.mul(smMask));
  const E = eyeSample(p, c, h);
  // iris pulse
  const ir = length(E.e.sub(vec2(0.5, 0.52)).mul(vec2(2.488, 1)));
  const pulse = exp(ir.mul(-9.0)).mul(0.35).mul(float(0.8).add(sin(lt.mul(9.0)).mul(0.2)));
  col = max(col, vec3(E.v.mul(1.05))).add(pulse);
  col = col.add(streaks(p, c, h, t, 7, 1.1));
  return col;
})();

// ================================================================== S6a giant fingers rise over the eye (7.9 - 8.35)
const S6a = () => Fn(() => {
  const t = uTime;
  const lt = t.sub(7.9);
  const p = P();
  const u0 = uv();
  const rise = ease(sat(lt.div(0.42)));
  const sc = float(1.12).add(lt.mul(0.08));
  const q = u0.sub(vec2(0.5, 0.0)).div(sc).add(vec2(0.5, 0.0)).sub(vec2(0.0, mix(float(-0.55), float(0.0), rise)));
  const tb = boilT();
  const qq = q.add(vec2(n3(vec3(q.mul(18.0), tb.mul(3.0))), 0.0).mul(0.0012));
  const inB = smoothstep(-0.02, 0.0, qq.y);
  const em = smoothstep(0.6, 1.0, length(qq.sub(vec2(0.333, 0.66)).div(vec2(0.055, 0.14))));
  const f = texUV('fingers', qq).r.mul(inB).mul(em);
  const sm = smoke(p, t, 1.0);
  let col = vec3(0.38, 0.46, 0.49).mul(sm).mul(0.7);
  // the eye stays put behind while the hand rises
  const E = eyeSample(p, vec2(-0.08, 0.03), float(1.1));
  col = max(col, vec3(E.v).mul(float(1).sub(rise.mul(0.2))));
  const fc = vec3(f).mul(vec3(0.95, 1.0, 1.02));
  col = mix(col, fc, smoothstep(0.06, 0.25, f).mul(rise.mul(0.3).add(0.7)));
  col = col.add(streaks(p, vec2(-0.06, 0.03), float(1.0), t, 5, 0.8));
  return col;
})();

// ================================================================== S6  hands reaching through smoke (8.35 - 10.9)
const handsTap = (q) => {
  const o = float(0.0011);
  const a = texUV('hands', q).r;
  const b = max(max(texUV('hands', q.add(vec2(o, 0))).r, texUV('hands', q.sub(vec2(o, 0))).r), max(texUV('hands', q.add(vec2(0, o.mul(3.0)))).r, texUV('hands', q.sub(vec2(0, o.mul(3.0)))).r));
  return max(a, b.mul(0.85));
};
const S6 = () => Fn(() => {
  const t = uTime;
  const lt = t.sub(8.35);
  const p = P();
  const u0 = uv();
  const sc = float(1.22).add(lt.mul(0.03));
  let q = u0.sub(vec2(0.5, 0.92)).div(sc).add(vec2(0.5, 0.92)).sub(vec2(0.0, sat(float(1).sub(lt.div(0.5))).mul(-0.06).add(lt.mul(0.006))));
  // fingers flex: low-frequency displacement that grows toward the top
  const flex = vec2(n3(vec3(q.mul(vec2(5, 3)), t.mul(0.6))), n3(vec3(q.mul(vec2(5, 3)).add(9.0), t.mul(0.6)))).mul(0.005).mul(q.y.add(0.2));
  const tb = boilT();
  const jit = vec2(n3(vec3(q.mul(30.0), tb.mul(3.0))), 0.0).mul(0.0008);
  const qq = q.add(flex).add(jit);
  const inB = smoothstep(0.0, 0.01, qq.y).mul(smoothstep(1.0, 0.99, qq.y));
  const hnd = handsTap(qq).mul(inB);
  // smoke: bright billows in back, a faster fore layer low down
  const sB = smoke(p.mul(vec2(0.7, 0.9)), t, 0.75);
  const sF = smoke(p.add(vec2(0.0, t.mul(-0.06))), t.mul(1.6).add(20.0), 1.4);
  const smCol = vec3(0.50, 0.58, 0.61);
  const zone = smoothstep(0.1, 0.9, p.x).mul(0.75).add(smoothstep(-0.2, -0.9, p.x).mul(0.45)).add(0.18).mul(smoothstep(0.5, 0.0, p.y).mul(0.5).add(0.5));
  let col = smCol.mul(sB).mul(zone).mul(1.4);
  const th = lt.mul(2.4).add(0.15);
  const yv = u0.y.mul(0.9).add(fbm(vec3(u0.mul(5.0), 1.0), 3).mul(0.2));
  const rv = smoothstep(th, th.sub(0.15), yv);
  const hv = hnd.mul(rv);
  col = max(col, vec3(hv.mul(1.15)).mul(vec3(0.97, 1.0, 1.02)));
  col = mix(col, smCol, sF.mul(0.35).mul(smoothstep(0.2, -0.5, p.y)));
  return col;
})();

// ================================================================== S7  the long eye, light sweeping across (10.9 - 11.5)
const S7 = () => Fn(() => {
  const t = uTime;
  const lt = t.sub(10.9);
  const p = P();
  const u0 = uv();
  const push = float(1.06).add(lt.mul(0.07));
  const q = u0.sub(vec2(0.42, 0.5)).div(push).add(vec2(0.42, 0.5));
  const tb = boilT();
  const v = texUV('eye2', q.add(vec2(n3(vec3(q.mul(20.0), tb.mul(3.0))), 0.0).mul(0.001))).r;
  const sm = smoke(p, t, 1.0);
  let col = vec3(0.30, 0.36, 0.39).mul(sm).mul(0.45);
  col = max(col, vec3(v));
  // long sweeping light streak that rides the lid line
  const sx = mix(float(-1.9), float(2.0), ease(sat(lt.div(0.5))));
  const curveY = sin(p.x.mul(2.1).add(0.9)).mul(0.08).add(0.12).sub(p.x.mul(0.05));
  const dy = abs(p.y.sub(curveY));
  const tail = smoothstep(sx.sub(1.8), sx, p.x).mul(smoothstep(sx.add(0.06), sx, p.x));
  const core = exp(dy.mul(-110.0)).add(exp(dy.mul(-20.0)).mul(0.3));
  col = col.add(vec3(core.mul(tail).mul(1.7)));
  col = col.add(streaks(p, vec2(-0.55, 0.0), float(0.6), t, 5, 0.7));
  return col;
})();

// ================================================================== S8  white blast with radial rays (11.45 - 11.6)
const S8 = () => Fn(() => {
  const t = uTime;
  const lt = sat(t.sub(11.45).div(0.15));
  const p = P();
  const o = vec2(-0.38, 0.04);
  const d = p.sub(o);
  const a = atan(d.y, d.x);
  const r = length(d);
  const sa = a.div(6.2832).add(0.5).mul(56.0);
  const sec = floor(sa); const fs = fract(sa);
  const hs = hash(sec.add(11.0));
  const wedge = smoothstep(0.0, 0.25, fs).mul(smoothstep(1.0, 0.75, fs));
  const rays = hs.greaterThan(0.55).select(wedge.mul(hs), float(0));
  const sb = a.div(6.2832).add(0.5).mul(150.0);
  const fine = hash(floor(sb).add(3.0)).greaterThan(0.7).select(smoothstep(0.0, 0.3, fract(sb)).mul(smoothstep(1.0, 0.7, fract(sb))), float(0));
  const reach = exp(r.mul(-2.3).mul(float(1).sub(lt.mul(0.4))));
  let lum = float(0.93).sub(rays.mul(0.85).add(fine.mul(0.5)).mul(reach).min(0.85).mul(smoothstep(0.02, 0.08, r)));
  const jag = n3(vec3(a.mul(7.0), 0.0, 5.0)).mul(0.035).add(fine.mul(0.06));
  const sp = smoothstep(0.05, 0.025, r.sub(jag.mul(0.6)));
  lum = mix(lum, float(0.08), sp.mul(0.9));
  return vec3(lum).mul(vec3(0.97, 0.99, 1.02));
})();

// ================================================================== S9  ring / eye-frame / colonnade (11.6 - 12.8)
const S9 = () => Fn(() => {
  const t = uTime;
  const lt = t.sub(11.6);
  const u0 = uv();
  const k1 = ease(sat(lt.div(0.7)));
  const k2 = ease(sat(lt.sub(0.6).div(0.6)));
  const zoom = mix(float(1.0), float(1.45), k1).add(k2.mul(0.12));
  const cx = mix(float(0.5), float(0.48), k1).add(k2.mul(0.17));
  const q = u0.sub(vec2(0.5, 0.5)).div(zoom).add(vec2(cx, 0.5));
  const tb = boilT();
  const qq = q.add(vec2(n3(vec3(q.mul(25.0), tb.mul(3.0))), n3(vec3(q.mul(25.0).add(3.0), tb.mul(3.0)))).mul(0.0008));
  const v = texUV('emblem2', qq).r;
  const p = P();
  const sm = smoke(p, t, 1.2);
  let col = vec3(0.30, 0.36, 0.39).mul(sm).mul(0.25).mul(smoothstep(-0.2, 1.2, p.x));
  // brush reveal from the ring outwards
  const r = length(q.sub(vec2(0.5, 0.5)).mul(vec2(3, 1)));
  const rev = smoothstep(r.sub(0.12), r, lt.mul(3.4).add(0.25).add(fbm(vec3(q.mul(8.0), 2.0), 3).mul(0.3)));
  const fl = float(0.94).add(n3(vec3(tb.mul(4.0), 0.0, 0.0)).mul(0.06));
  col = max(col, vec3(v.mul(rev).mul(fl)).mul(vec3(0.96, 0.98, 1.02)));
  return col.mul(smoothstep(12.8, 12.66, t));
})();

// ------------------------------------------------------------------ build layers after textures
let L = null;
let pipeline = null;

async function build() {
  await Promise.all(loads);
  await renderer.init();
  L = {
    s1: layer(S1, 1), s2: layer(S2, 2), s3: layer(S3, 3), s4: layer(S4, 4),
    s5: layer(S5, 5), s6a: layer(S6a, 6), s6: layer(S6, 7), s7: layer(S7, 8), s8: layer(S8, 9), s9: layer(S9, 10),
  };
  pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const sp = pass(scene, cam);
  const sc = sp.getTextureNode('output');
  const bl = bloom(sc, 0.4, 0.4, 0.86);
  pipeline.outputNode = Fn(() => {
    const s = screenUV;
    let c = sc.rgb.add(bl.rgb);
    c = c.mul(uDim);
    c = mix(c, vec3(1.0, 0.99, 1.0), uFlash);
    // film: grain, faint cool lift in the blacks, soft roll-off
    const g = hash(s.x.mul(1931.0).add(s.y.mul(7919.0)).add(fract(uTime.mul(23.0)).mul(97.0))).sub(0.5);
    c = c.add(g.mul(0.045));
    c = c.add(vec3(0.0, 0.006, 0.014));
    c = c.div(c.mul(0.12).add(1.0)).mul(1.06);
    const vg = smoothstep(0.85, 0.35, length(s.sub(0.5).mul(vec2(1.0, 1.6))));
    c = c.mul(mix(float(0.86), float(1.0), vg));
    return vec4(c, 1.0);
  })();
  resize();
}

// ------------------------------------------------------------------ timeline
// LED dimmer keys (seconds -> level), measured from the footage's strobes
const DIM = [
  [0, 1], [3.44, 1], [3.45, 0], [3.55, 0.22], [3.75, 0.22], [3.76, 1], [3.95, 1], [3.96, 0], [4.05, 0.26],
  [4.28, 0.26], [4.29, 1], [5.14, 1], [5.15, 0], [5.25, 0.25], [5.45, 0.25], [5.46, 0.62], [5.64, 0.62],
  [5.65, 0], [5.75, 0.12], [5.85, 0], [5.95, 0], [5.96, 1], [99, 1]
];
function dimAt(t) {
  for (let i = 0; i < DIM.length - 1; i++) {
    const [t0, v0] = DIM[i], [t1, v1] = DIM[i + 1];
    if (t >= t0 && t < t1) return v0;
  }
  return 1;
}
const win = (t, a, b, fi = 0, fo = 0) => {
  if (t < a || t >= b) return 0;
  let k = 1;
  if (fi > 0) k = Math.min(k, (t - a) / fi);
  if (fo > 0) k = Math.min(k, (b - t) / fo);
  return Math.max(0, Math.min(1, k));
};

function setTime(t) {
  uTime.value = t;
  uDim.value = dimAt(t) * (t > DUR ? 0 : 1);
  uFlash.value = 0;
  const A = {
    s1: win(t, 0, 2.62, 0, 0.2),
    s2: win(t, 2.42, 3.42, 0.2, 0),
    s3: win(t, 3.42, 4.29),
    s4: win(t, 4.29, 7.2),
    s5: win(t, 7.2, 7.9),
    s6a: win(t, 7.9, 8.35),
    s6: win(t, 8.35, 10.9),
    s7: win(t, 10.9, 11.45),
    s8: win(t, 11.45, 11.6),
    s9: win(t, 11.6, DUR),
  };
  for (const k in L) { L[k].a.value = A[k]; L[k].mesh.visible = A[k] > 0.001; }
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  let cw = w, ch = Math.round(w / ASPECT);
  if (ch > h) { ch = h; cw = Math.round(h * ASPECT); }
  const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.6e6 / Math.max(1, cw * ch)));
  renderer.setPixelRatio(Math.max(0.5, dpr));
  renderer.setSize(cw, ch, true);
  renderer.domElement.style.left = ((w - cw) / 2) + 'px';
  renderer.domElement.style.top = ((h - ch) / 2) + 'px';
}
window.addEventListener('resize', () => { if (L) resize(); });

let t0 = null;
function frame(now) {
  if (!L) return;
  let t;
  if (FREEZE !== null) t = FREEZE;
  else if (window.__manualT !== undefined) t = window.__manualT;
  else if (STILL) return;
  else { if (t0 === null) t0 = now; t = ((now - t0) / 1000) % LOOP; }
  setTime(t);
  pipeline.render();
}

window.__setT = (t) => { window.__manualT = t; };
window.__render = (t) => { setTime(t); pipeline.render(); };
// debug: render the raw layers at t into an offscreen target and read it back (verifies the active backend)
window.__probe = async (t, w = 240, h = 80) => {
  const rt = new THREE.RenderTarget(w, h, { type: THREE.UnsignedByteType });
  setTime(t); renderer.setRenderTarget(rt); renderer.render(scene, cam); renderer.setRenderTarget(null);
  const px = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h);
  rt.dispose();
  return Array.from(px);
};

build().then(() => {
  if (!STILL) renderer.setAnimationLoop(frame);
  document.body.classList.add('ready');
  window.__backend = renderer.backend && renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2';
  window.__ready = true;
}).catch(e => { console.error(e); window.__err = String(e && e.stack || e); });

// tap / click toggles fullscreen (no text anywhere)
document.addEventListener('click', () => {
  const el = document.documentElement;
  if (!document.fullscreenElement) el.requestFullscreen && el.requestFullscreen().catch(() => {});
  else document.exitFullscreen && document.exitFullscreen();
});
