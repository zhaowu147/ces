// 粒子龙卷风：一张照片 → 每个像素一个粒子 → 从脚到头卷回原位
// 纯 WebGPU，无依赖。计算着色器算位置，实例化方片渲染。

const $ = (id) => document.getElementById(id);
const msg = $('msg');
const qs = new URLSearchParams(location.search);
const STRIDE = Math.max(1, parseInt(qs.get('stride') || '1', 10)); // 仅调试用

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

// ---------- 读取照片与人像蒙版 ----------
async function bitmap(url) {
  const r = await fetch(url);
  return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}
const [photoBmp, maskBmp] = await Promise.all([bitmap('./photo.png'), bitmap('./mask.png')]);
const W = photoBmp.width, H = photoBmp.height;

function pixels(bmp) {
  const cv = new OffscreenCanvas(W, H);
  const cx = cv.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  cx.drawImage(bmp, 0, 0, W, H);
  return cx.getImageData(0, 0, W, H).data;
}
const pix = pixels(photoBmp), mpx = pixels(maskBmp);

// 像素 → 世界坐标：图片高 = 2 个单位，中心在原点
const PX = 2 / H;
let yMinPx = H, yMaxPx = 0, xMinPx = W, xMaxPx = 0, count = 0;
for (let y = 0; y < H; y += STRIDE) for (let x = 0; x < W; x += STRIDE) {
  if (mpx[(y * W + x) * 4] > 8) {
    count++;
    if (y < yMinPx) yMinPx = y; if (y > yMaxPx) yMaxPx = y;
    if (x < xMinPx) xMinPx = x; if (x > xMaxPx) xMaxPx = x;
  }
}
const data = new Float32Array(count * 4);
const cols = new Uint32Array(count);
let rs = 1234567;
const rnd = () => ((rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296);
{
  let i = 0;
  for (let y = 0; y < H; y += STRIDE) for (let x = 0; x < W; x += STRIDE) {
    const k = (y * W + x) * 4, a = mpx[k];
    if (a <= 8) continue;
    data[i * 4 + 0] = (x + STRIDE * 0.5 - W / 2) * PX;
    data[i * 4 + 1] = (H / 2 - y - STRIDE * 0.5) * PX;
    data[i * 4 + 2] = (yMaxPx - y) / (yMaxPx - yMinPx); // 0 = 脚, 1 = 头顶
    data[i * 4 + 3] = rnd();
    cols[i] = pix[k] | (pix[k + 1] << 8) | (pix[k + 2] << 16) | (a << 24);
    i++;
  }
}
const CX = ((xMinPx + xMaxPx) / 2 - W / 2) * PX;      // 龙卷风轴线
const Y0 = (H / 2 - yMaxPx) * PX, Y1 = (H / 2 - yMinPx) * PX;
$('top').textContent = `${count.toLocaleString()} 个粒子 · ${W}×${H}`;

// ---------- GPU 资源 ----------
const canvas = $('c');
const ctx = canvas.getContext('webgpu');
const format = navigator.gpu.getPreferredCanvasFormat();
ctx.configure({ device, format, alphaMode: 'opaque' });

const mkBuf = (arr, usage) => {
  const b = device.createBuffer({ size: arr.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(b, 0, arr); return b;
};
const dataBuf = mkBuf(data, GPUBufferUsage.STORAGE);
const colBuf = mkBuf(cols, GPUBufferUsage.STORAGE);
const posBuf = device.createBuffer({ size: count * 16, usage: GPUBufferUsage.STORAGE });
const uniBuf = device.createBuffer({ size: 160, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

const photoTex = device.createTexture({
  size: [W, H], format: 'rgba8unorm',
  usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
});
device.queue.copyExternalImageToTexture({ source: photoBmp }, { texture: photoTex }, [W, H]);
const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

const COMMON = /* wgsl */`
struct U {
  vp: mat4x4f,
  right: vec4f,
  up: vec4f,
  a: vec4f,   // s(组装进度), tau(旋转时钟), px, cx
  b: vec4f,   // y0, y1, spawn, photoAlpha
  c: vec4f,   // halfW, 0, 0, 0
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
  if (i >= arrayLength(&pos)) { return; }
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
  o.c = vec4f(min(rgb * glow, vec3f(1.0)), a * mix(u.b.z, 1.0, e));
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
const photoBG = device.createBindGroup({ layout: photoPipe.getBindGroupLayout(0), entries: [
  { binding: 0, resource: { buffer: uniBuf } }, { binding: 1, resource: photoTex.createView() }, { binding: 2, resource: sampler },
]});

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
const T_SPAWN = 1.6, T_BUILD = 6.8, T_REVEAL = 1.2, T_HOLD = 3.2, T_FADE = 0.5, T_DISP = 4.2, T_SWIRL = 1.4;
let phase = 'spawn', pt = 0, tau = 0, gt = 0;
let s = 0, spawn = 0, photoA = 0;
const ease = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const sstep = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

function restart() { phase = 'spawn'; pt = 0; tau = 0; s = 0; spawn = 0; photoA = 0; }
canvas.addEventListener('pointerdown', restart);

function step(dt) {
  pt += dt; tau += dt; gt += dt;
  switch (phase) {
    case 'spawn': spawn = sstep(pt / T_SPAWN); s = 0; if (pt >= T_SPAWN) { phase = 'build'; pt = 0; } break;
    case 'build': spawn = 1; s = ease(Math.min(1, pt / T_BUILD)); if (pt >= T_BUILD) { phase = 'reveal'; pt = 0; } break;
    case 'reveal': s = 1; photoA = sstep(pt / T_REVEAL); if (pt >= T_REVEAL) { phase = 'hold'; pt = 0; } break;
    case 'hold': photoA = 1; if (pt >= T_HOLD) { phase = 'fade'; pt = 0; } break;
    case 'fade': photoA = 1 - sstep(pt / T_FADE); if (pt >= T_FADE) { phase = 'disperse'; pt = 0; tau = 0; } break;
    case 'disperse': photoA = 0; s = 1 - ease(Math.min(1, pt / T_DISP)); if (pt >= T_DISP) { phase = 'swirl'; pt = 0; } break;
    case 'swirl': s = 0; if (pt >= T_SWIRL) { phase = 'build'; pt = 0; } break;
  }
}

// ---------- 渲染 ----------
const u = new Float32Array(40);
const FOV = 0.6;
function frame(dt) {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const cw = Math.max(1, Math.round(canvas.clientWidth * dpr)), ch = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  step(dt);

  const asp = cw / ch, halfW = (W / H);
  const need = Math.max(1, halfW / asp);           // 照片完整放进屏幕
  const D = need / Math.tan(FOV / 2);
  const yaw = 0.5 * Math.pow(1 - s, 1.4) * Math.sin(gt * 0.23);
  const pitch = 0.12 * Math.pow(1 - s, 1.4);
  const eye = [D * Math.sin(yaw) * Math.cos(pitch), D * Math.sin(pitch), D * Math.cos(yaw) * Math.cos(pitch)];
  const cam = lookAt(eye, [0, 0, 0]);
  const vp = mul(perspective(FOV, asp, 0.05, 50), cam.m);

  u.set(vp, 0);
  u.set([...cam.x, 0], 16); u.set([...cam.y, 0], 20);
  u.set([s, tau, PX * STRIDE, CX], 24);
  u.set([Y0, Y1, spawn, photoA], 28);
  u.set([halfW, 0, 0, 0], 32);
  device.queue.writeBuffer(uniBuf, 0, u);

  const enc = device.createCommandEncoder();
  const cp = enc.beginComputePass();
  cp.setPipeline(computePipe); cp.setBindGroup(0, computeBG);
  cp.dispatchWorkgroups(Math.ceil(count / 256)); cp.end();

  const rp = enc.beginRenderPass({ colorAttachments: [{
    view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store',
    clearValue: { r: 0.039, g: 0.039, b: 0.047, a: 1 },
  }]});
  rp.setPipeline(partPipe); rp.setBindGroup(0, partBG); rp.draw(6, count);
  if (photoA > 0) { rp.setPipeline(photoPipe); rp.setBindGroup(0, photoBG); rp.draw(6); }
  rp.end();
  device.queue.submit([enc.finish()]);
}

msg.hidden = true;
let last = performance.now();
window.__manual = qs.has('manual');
window.__advance = (sec, n = 1) => { for (let i = 0; i < n; i++) step(sec / n); frame(0); return { phase, s }; };
window.__state = () => ({ phase, s, count });
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!window.__manual) frame(dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
