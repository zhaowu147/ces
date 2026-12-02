// 粒子换装：每张图 → 粒子 → 从脚到头卷成原图；停留后原地散开，再卷成下一张（正面/背面/细节，三套）
// 纯 WebGPU，无依赖。计算着色器算位置，实例化方片渲染。

const $ = (id) => document.getElementById(id);
const msg = $('msg');
const qs = new URLSearchParams(location.search);

const fail = (t) => { msg.hidden = false; msg.textContent = t; throw new Error(t); };

if (!navigator.gpu) fail('这个浏览器不支持 WebGPU。\n请用新版 Chrome / Edge，或 iOS 26 以上的 Safari 打开。');
const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
if (!adapter) fail('没有拿到 WebGPU 显卡适配器。');
const device = await adapter.requestDevice({
  requiredLimits: {
    maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, 256 << 20),
    maxBufferSize: Math.min(adapter.limits.maxBufferSize, 256 << 20),
  },
});

window.__dev = device;
device.lost.then((i) => console.error('device lost: ' + i.reason + ' ' + i.message));
device.addEventListener('uncapturederror', (e) => console.error('gpu error: ' + e.error.message));
// ---------- 换装序列 ----------
const LOOKS = await (await fetch('./looks.json')).json();
async function bitmap(url) {
  const r = await fetch(url);
  return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}
async function loadSlide(L) {
  const [photo, pts] = await Promise.all([bitmap('./' + L.photo), bitmap('./' + L.pts)]);
  const gw = pts.width, gh = pts.height;
  const cv = new OffscreenCanvas(gw, gh);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(pts, 0, 0);
  const px = cx.getImageData(0, 0, gw, gh).data;
  const PX = 2 / gh;
  let yMin = gh, yMax = 0, xMin = gw, xMax = 0, n = 0;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) if (px[(y * gw + x) * 4 + 3] > 8) {
    n++; if (y < yMin) yMin = y; if (y > yMax) yMax = y; if (x < xMin) xMin = x; if (x > xMax) xMax = x;
  }
  const data = new Float32Array(n * 4), cols = new Uint32Array(n);
  let rs = 1234567; const rnd = () => ((rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296);
  let i = 0;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const k = (y * gw + x) * 4, a = px[k + 3]; if (a <= 8) continue;
    data[i * 4] = (x + 0.5 - gw / 2) * PX; data[i * 4 + 1] = (gh / 2 - y - 0.5) * PX;
    data[i * 4 + 2] = (yMax - y) / Math.max(1, yMax - yMin); data[i * 4 + 3] = rnd();
    cols[i] = px[k] | (px[k + 1] << 8) | (px[k + 2] << 16) | (a << 24); i++;
  }
  return { L, photo, data, cols, count: n, PX, halfW: gw / gh,
    CX: ((xMin + xMax) / 2 - gw / 2) * PX, Y0: (gh / 2 - yMax) * PX, Y1: (gh / 2 - yMin) * PX };
}
const MAXN = 240000;
let cache = new Map();
const getSlide = (i) => { i = (i + LOOKS.length) % LOOKS.length; if (!cache.has(i)) cache.set(i, loadSlide(LOOKS[i])); return cache.get(i); };
let idx = 0;
let S = await getSlide(0); getSlide(1);
let count = S.count, PX = S.PX, CX = S.CX, Y0 = S.Y0, Y1 = S.Y1;
const STRIDE = 1;

// ---------- GPU 资源 ----------
const canvas = $('c');
const ctx = canvas.getContext('webgpu');
const format = navigator.gpu.getPreferredCanvasFormat();
if (!qs.has('offscreen')) ctx.configure({ device, format, alphaMode: 'opaque' }); // offscreen 仅用于无头测试

const mkBuf = (arr, usage) => {
  const b = device.createBuffer({ size: arr.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(b, 0, arr); return b;
};
const dataBuf = device.createBuffer({ size: MAXN * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
const colBuf = device.createBuffer({ size: MAXN * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
const posBuf = device.createBuffer({ size: MAXN * 16, usage: GPUBufferUsage.STORAGE });
const uniBuf = device.createBuffer({ size: 160, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

const COMMON = /* wgsl */`
struct U {
  vp: mat4x4f,
  right: vec4f,
  up: vec4f,
  a: vec4f,   // s(组装进度), tau(旋转时钟), px, cx
  b: vec4f,   // y0, y1, spawn, photoAlpha
  c: vec4f,   // halfW, scatter, count, 0
};
@group(0) @binding(0) var<uniform> u: U;
const TAU = 6.2831853;
const PI = 3.14159265;
`;

const computeWGSL = COMMON + /* wgsl */`
@group(0) @binding(1) var<storage, read> pdata: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> pos: array<vec4f>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= u32(u.c.z)) { return; }
  let d = pdata[i];
  let r1 = d.w;
  let r2 = fract(r1 * 91.371 + 0.17);
  let r3 = fract(r1 * 13.173 + 0.61);
  let s = u.a.x; let tau = u.a.y; let cx = u.a.w;
  let y0 = u.b.x; let y1 = u.b.y; let spawn = u.b.z;

  // 组装前沿从脚往上扫，带一点抖动让边缘不呆板
  let band = 0.16;
  let jit = (r2 - 0.5) * 0.07;
  var e = clamp((s * (1.0 + band + 0.07) - d.z - jit - 0.035) / band, 0.0, 1.0);
  e = e * e * (3.0 - 2.0 * e);

  let sc = u.c.y;
  if (sc > 0.0) {
    // 原地散开：每个粒子沿随机方向飘离，带一点旋涡和上浮
    let th = r1 * TAU; let ph = acos(r2 * 2.0 - 1.0);
    let dir = vec3f(sin(ph) * cos(th), sin(ph) * sin(th) * 0.6 + 0.25, cos(ph));
    let k2 = sc * sc;
    let amp = (0.35 + 0.9 * r3) * k2;
    let sw = sc * (1.5 + r3) ;
    let p0 = vec3f(d.x - cx, d.y, 0.0) + dir * amp;
    let c0 = cos(sw * 0.6); let s0 = sin(sw * 0.6);
    pos[i] = vec4f(cx + p0.x * c0 - p0.z * s0, p0.y + 0.08 * sin(tau * 2.0 + r1 * 30.0) * sc, p0.x * s0 + p0.z * c0, 1.0 - sc);
    return;
  }
  if (e >= 1.0) { pos[i] = vec4f(d.x, d.y, 0.0, 1.0); return; }

  // 龙卷风漏斗：越往上越宽
  let hv = clamp(d.z * 0.72 + r3 * 0.42 - 0.07, -0.02, 1.06);
  let yv = y0 + hv * (y1 - y0) + 0.05 * sin(tau * 1.3 + r1 * 40.0);
  var rv = 0.05 + 0.40 * pow(max(hv, 0.0), 1.5) + (r2 - 0.5) * 0.09;
  rv = rv * (1.0 + 2.8 * (1.0 - spawn));
  let omega = (0.85 + 0.5 * r3) / (rv + 0.2);

  // 柱坐标插值：角度余量随 e 收敛，形成螺旋落位
  let rt = abs(d.x - cx);
  let phiT = select(PI, 0.0, d.x >= cx);
  let k = 1.0 - e;
  let ang = phiT + k * k * (r1 * TAU + omega * tau);
  let r = mix(rv, rt, e);
  let ey = 1.0 - k * k;
  let y = mix(yv, d.y, ey);
  pos[i] = vec4f(cx + r * cos(ang), y, r * sin(ang), e);
}`;

const particleWGSL = COMMON + /* wgsl */`
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read> cols: array<u32>;

struct VO { @builtin(position) p: vec4f, @location(0) c: vec4f };

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var corner = array<vec2f, 6>(vec2f(-.5,-.5), vec2f(.5,-.5), vec2f(.5,.5), vec2f(-.5,-.5), vec2f(.5,.5), vec2f(-.5,.5));
  let q = pos[ii];
  let e = q.w;
  let size = u.a.z * (1.0 + 1.3 * (1.0 - e));
  let cn = corner[vi];
  let w = q.xyz + (u.right.xyz * cn.x + u.up.xyz * cn.y) * size;
  let pc = cols[ii];
  let rgb = vec3f(f32(pc & 255u), f32((pc >> 8u) & 255u), f32((pc >> 16u) & 255u)) / 255.0;
  let a = f32(pc >> 24u) / 255.0;
  let glow = 1.0 + 0.45 * (1.0 - e);
  var o: VO;
  o.p = u.vp * vec4f(w, 1.0);
  let fade = select(mix(u.b.z, 1.0, e), clamp(e * 1.4, 0.0, 1.0), u.c.y > 0.0);
  o.c = vec4f(min(rgb * glow, vec3f(1.0)), a * fade);
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f { return i.c; }
`;

const photoWGSL = COMMON + /* wgsl */`
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
struct VO { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex
fn vs(@builtin(vertex_index) vi: u32) -> VO {
  var corner = array<vec2f, 6>(vec2f(0,0), vec2f(1,0), vec2f(1,1), vec2f(0,0), vec2f(1,1), vec2f(0,1));
  let c = corner[vi];
  var o: VO;
  o.p = u.vp * vec4f((c.x * 2.0 - 1.0) * u.c.x, c.y * 2.0 - 1.0, 0.0, 1.0);
  o.uv = vec2f(c.x, 1.0 - c.y);
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  return vec4f(textureSample(tex, smp, i.uv).rgb, u.b.w);
}`;

const blend = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
};
const cMod = device.createShaderModule({ code: computeWGSL });
const pMod = device.createShaderModule({ code: particleWGSL });
const fMod = device.createShaderModule({ code: photoWGSL });

const computePipe = device.createComputePipeline({ layout: 'auto', compute: { module: cMod, entryPoint: 'main' } });
const partPipe = device.createRenderPipeline({
  layout: 'auto',
  vertex: { module: pMod, entryPoint: 'vs' },
  fragment: { module: pMod, entryPoint: 'fs', targets: [{ format, blend }] },
  primitive: { topology: 'triangle-list' },
});
const photoPipe = device.createRenderPipeline({
  layout: 'auto',
  vertex: { module: fMod, entryPoint: 'vs' },
  fragment: { module: fMod, entryPoint: 'fs', targets: [{ format, blend }] },
  primitive: { topology: 'triangle-list' },
});
const computeBG = device.createBindGroup({ layout: computePipe.getBindGroupLayout(0), entries: [
  { binding: 0, resource: { buffer: uniBuf } }, { binding: 1, resource: { buffer: dataBuf } }, { binding: 2, resource: { buffer: posBuf } },
]});
const partBG = device.createBindGroup({ layout: partPipe.getBindGroupLayout(0), entries: [
  { binding: 0, resource: { buffer: uniBuf } }, { binding: 1, resource: { buffer: posBuf } }, { binding: 2, resource: { buffer: colBuf } },
]});
let photoBG = null, photoTex = null;
function useSlide(sl) {
  S = sl; count = Math.min(sl.count, Number(qs.get('n') || 1e9)); PX = sl.PX; CX = sl.CX; Y0 = sl.Y0; Y1 = sl.Y1;
  device.queue.writeBuffer(dataBuf, 0, sl.data); device.queue.writeBuffer(colBuf, 0, sl.cols);
  if (photoTex) photoTex.destroy();
  const w = sl.photo.width, h = sl.photo.height;
  photoTex = device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  device.queue.copyExternalImageToTexture({ source: sl.photo }, { texture: photoTex }, [w, h]);
  photoBG = device.createBindGroup({ layout: photoPipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: uniBuf } }, { binding: 1, resource: photoTex.createView() }, { binding: 2, resource: sampler },
  ]});
  $('top').textContent = `${sl.L.name} · ${sl.L.view}   ${idx + 1}/${LOOKS.length}`;
}
useSlide(S);

// ---------- 相机 ----------
function perspective(fovy, asp, n, f) {
  const t = 1 / Math.tan(fovy / 2);
  return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, f / (n - f), -1, 0, 0, n * f / (n - f), 0];
}
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function lookAt(eye, tgt) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const nrm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const z = nrm(sub(eye, tgt)), x = nrm(cross([0, 1, 0], z)), y = cross(z, x);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return { m: [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1], x, y };
}

// ---------- 时间线 ----------
// spawn(龙卷风出现) → build(从脚到头卷成图) → reveal(原图浮现) → hold(停留，点击或自动) → fade → scatter(原地散开) → 下一张
const T_SPAWN = 1.1, T_BUILD = 4.6, T_REVEAL = 0.9, T_HOLD = parseFloat(qs.get('hold') || '4'), T_FADE = 0.35, T_SCATTER = 1.5;
let phase = 'spawn', pt = 0, tau = 0, gt = 0;
let s = 0, spawn = 0, photoA = 0, scatter = 0, want = false, loading = false;
const ease = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const sstep = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
function next() { if (phase === 'hold' || phase === 'reveal') { phase = 'fade'; pt = 0; } else want = true; }
canvas.addEventListener('pointerdown', next);
async function swap() {
  loading = true;
  idx = (idx + 1) % LOOKS.length;
  const sl = await getSlide(idx); getSlide(idx + 1);
  if (cache.size > 4) for (const k of [...cache.keys()]) if (k !== idx && k !== (idx + 1) % LOOKS.length) cache.delete(k);
  useSlide(sl); scatter = 0; s = 0; spawn = 0; phase = 'spawn'; pt = 0; tau = 0; loading = false;
}
function step(dt) {
  pt += dt; tau += dt; gt += dt;
  switch (phase) {
    case 'spawn': spawn = sstep(pt / T_SPAWN); s = 0; if (pt >= T_SPAWN) { phase = 'build'; pt = 0; } break;
    case 'build': spawn = 1; s = ease(Math.min(1, pt / T_BUILD)); if (pt >= T_BUILD) { phase = 'reveal'; pt = 0; } break;
    case 'reveal': s = 1; photoA = sstep(pt / T_REVEAL); if (pt >= T_REVEAL) { phase = want ? 'fade' : 'hold'; want = false; pt = 0; } break;
    case 'hold': photoA = 1; if (pt >= T_HOLD && !window.__manual) { phase = 'fade'; pt = 0; } break;
    case 'fade': photoA = 1 - sstep(pt / T_FADE); if (pt >= T_FADE) { photoA = 0; phase = 'scatter'; pt = 0; tau = 0; } break;
    case 'scatter': scatter = Math.min(1, pt / T_SCATTER); if (pt >= T_SCATTER && !loading) swap(); break;
  }
}

// ---------- 渲染 ----------
const u = new Float32Array(40);
const FOV = 0.6;
function frame(dt, target) {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const cw = Math.max(1, Math.round(canvas.clientWidth * dpr)), ch = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  step(dt);

  const asp = cw / ch, halfW = S.halfW;
  const need = Math.max(1, halfW / asp);           // 照片完整放进屏幕
  const D = need / Math.tan(FOV / 2);
  const yaw = 0.5 * Math.pow(1 - s, 1.4) * (1 - scatter) * Math.sin(gt * 0.23);
  const pitch = 0.12 * Math.pow(1 - s, 1.4);
  const eye = [D * Math.sin(yaw) * Math.cos(pitch), D * Math.sin(pitch), D * Math.cos(yaw) * Math.cos(pitch)];
  const cam = lookAt(eye, [0, 0, 0]);
  const vp = mul(perspective(FOV, asp, 0.05, 50), cam.m);

  u.set(vp, 0);
  u.set([...cam.x, 0], 16); u.set([...cam.y, 0], 20);
  u.set([s, tau, PX, CX], 24);
  u.set([Y0, Y1, spawn, photoA], 28);
  u.set([halfW, scatter, count, 0], 32);
  device.queue.writeBuffer(uniBuf, 0, u);

  const enc = device.createCommandEncoder();
  const cp = enc.beginComputePass();
  cp.setPipeline(computePipe); cp.setBindGroup(0, computeBG);
  if (!qs.has('nc')) cp.dispatchWorkgroups(Math.ceil(count / 256)); cp.end();

  const rp = enc.beginRenderPass({ colorAttachments: [{
    view: (target || ctx.getCurrentTexture()).createView(), loadOp: 'clear', storeOp: 'store',
    clearValue: { r: 0.039, g: 0.039, b: 0.047, a: 1 },
  }]});
  if (!qs.has('np')) { rp.setPipeline(partPipe); rp.setBindGroup(0, partBG); rp.draw(6, count); }
  if (photoA > 0) { rp.setPipeline(photoPipe); rp.setBindGroup(0, photoBG); rp.draw(6); }
  rp.end();
  device.queue.submit([enc.finish()]);
}

msg.hidden = true;
let last = performance.now();
window.__manual = qs.has('manual');
window.__advance = (sec, n = 1) => { for (let i = 0; i < n; i++) step(sec / n); if (!qs.has('offscreen')) frame(0); return { phase, s, idx, scatter }; };
window.__read = async () => { // 调试：读回当前帧像素
  if (qs.has('offscreen')) { canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight; }
  const w = canvas.width, h = canvas.height; const t = device.createTexture({ size: [w, h], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }); frame(0, t); const bpr = Math.ceil(w * 4 / 256) * 256;
  const buf = device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const e = device.createCommandEncoder(); e.copyTextureToBuffer({ texture: t }, { buffer: buf, bytesPerRow: bpr }, [w, h]);
  device.queue.submit([e.finish()]); await buf.mapAsync(GPUMapMode.READ);
  const src = new Uint8Array(buf.getMappedRange()); const out = new Uint8ClampedArray(w * h * 4);
  const bgra = format.startsWith('bgra');
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * bpr + x * 4, o = (y * w + x) * 4;
    out[o] = src[i + (bgra ? 2 : 0)]; out[o + 1] = src[i + 1]; out[o + 2] = src[i + (bgra ? 0 : 2)]; out[o + 3] = 255; }
  buf.unmap(); const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(out, w, h), 0, 0);
  const bl = await c.convertToBlob(); const r = new FileReader(); return await new Promise((ok) => { r.onload = () => ok(r.result); r.readAsDataURL(bl); });
};
window.__state = () => ({ phase, s, count, idx, scatter });
window.__next = next;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!window.__manual) frame(dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
