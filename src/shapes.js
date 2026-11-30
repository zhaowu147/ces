// Each shape is one target position per particle, packed as RGBA floats
// (xyz + unused w) so the simulation can read it as a texture.
import * as THREE from 'three';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';

const TAU = Math.PI * 2;

function gauss() {
  // Box–Muller
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(TAU * Math.random());
}

function sphere(n, out) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const rr = Math.sqrt(1 - y * y);
    const t = golden * i;
    const r = 1.7 + gauss() * 0.025;
    out[i * 4] = Math.cos(t) * rr * r;
    out[i * 4 + 1] = y * r;
    out[i * 4 + 2] = Math.sin(t) * rr * r;
  }
}

function torusKnot(n, out) {
  const mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(1.15, 0.36, 400, 48, 2, 3));
  const sampler = new MeshSurfaceSampler(mesh).build();
  const p = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    sampler.sample(p);
    out[i * 4] = p.x; out[i * 4 + 1] = p.y; out[i * 4 + 2] = p.z;
  }
  mesh.geometry.dispose();
}

function galaxy(n, out) {
  const arms = 3;
  for (let i = 0; i < n; i++) {
    const core = Math.random() < 0.18;
    const r = core ? Math.abs(gauss()) * 0.28 : 0.25 + Math.pow(Math.random(), 1.6) * 2.45;
    const arm = (i % arms) * (TAU / arms);
    const a = arm + r * 2.3 + gauss() * (0.12 + 0.18 / (r + 0.3));
    const thick = core ? 0.16 : 0.06 * (1 - r / 3);
    out[i * 4] = Math.cos(a) * r;
    out[i * 4 + 1] = gauss() * thick;
    out[i * 4 + 2] = Math.sin(a) * r;
  }
  // tilt the disc towards the camera
  const m = new THREE.Matrix4().makeRotationX(0.55);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.set(out[i * 4], out[i * 4 + 1], out[i * 4 + 2]).applyMatrix4(m);
    out[i * 4] = v.x; out[i * 4 + 1] = v.y; out[i * 4 + 2] = v.z;
  }
}

function helix(n, out) {
  const turns = 3.2, height = 4.2, radius = 0.85;
  for (let i = 0; i < n; i++) {
    const t = Math.random();
    const a = t * turns * TAU;
    const y = (t - 0.5) * height;
    let x, z;
    if (Math.random() < 0.22) {
      // base-pair rungs, one every few degrees
      const step = Math.round(a / 0.42) * 0.42;
      const s = Math.random() * 2 - 1;
      x = Math.cos(step) * radius * s;
      z = Math.sin(step) * radius * s;
      out[i * 4 + 1] = (step / (turns * TAU) - 0.5) * height;
    } else {
      const strand = Math.random() < 0.5 ? 0 : Math.PI;
      x = Math.cos(a + strand) * radius + gauss() * 0.035;
      z = Math.sin(a + strand) * radius + gauss() * 0.035;
      out[i * 4 + 1] = y + gauss() * 0.035;
    }
    // lay it diagonally so it reads as 3D
    const c = Math.cos(0.5), s2 = Math.sin(0.5);
    const yy = out[i * 4 + 1];
    out[i * 4] = x * c - yy * s2;
    out[i * 4 + 1] = x * s2 + yy * c;
    out[i * 4 + 2] = z;
  }
}

function text(n, out, label) {
  const W = 1024, H = 320;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = 230;
  g.font = `900 ${size}px "Helvetica Neue", Arial, "PingFang SC", sans-serif`;
  const w = g.measureText(label).width;
  if (w > W * 0.92) {
    size *= (W * 0.92) / w;
    g.font = `900 ${size}px "Helvetica Neue", Arial, "PingFang SC", sans-serif`;
  }
  g.fillText(label, W / 2, H / 2);
  const px = g.getImageData(0, 0, W, H).data;
  const filled = [];
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (px[(y * W + x) * 4 + 3] > 140) filled.push(x, y);
  }
  const scale = 4.6 / W;
  const count = filled.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (Math.random() * count) | 0;
    out[i * 4] = (filled[j * 2] - W / 2 + Math.random()) * scale;
    out[i * 4 + 1] = -(filled[j * 2 + 1] - H / 2 + Math.random()) * scale;
    out[i * 4 + 2] = gauss() * 0.06;
  }
}

// Palettes: two base colours that each particle mixes between, and the
// colour fast particles burn towards.
export const SHAPES = [
  { name: '球体', key: 'sphere', build: sphere, colA: '#2de2e6', colB: '#7b5cff', hot: '#fff3c4' },
  { name: '环面结', key: 'knot', build: torusKnot, colA: '#ff9f43', colB: '#ff3d7f', hot: '#fff8e7' },
  { name: '星系', key: 'galaxy', build: galaxy, colA: '#5b8cff', colB: '#ff7ad9', hot: '#ffffff' },
  { name: '双螺旋', key: 'helix', build: helix, colA: '#9fe870', colB: '#2bd4a4', hot: '#f4ffd8' },
  { name: '文字', key: 'text', build: (n, o) => text(n, o, 'THREE.JS'), colA: '#b8d98a', colB: '#f2ead3', hot: '#ffffff' },
  { name: '自由流', key: 'flow', build: sphere, colA: '#ff5e62', colB: '#4facfe', hot: '#ffd36e', free: true },
];

export function buildTargetTexture(shape, size) {
  const n = size * size;
  const data = new Float32Array(n * 4);
  shape.build(n, data);
  // shuffle so neighbouring texels don't land next to each other: the
  // morph then reads as a cloud re-forming, not a sheet sliding
  for (let i = n - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    for (let c = 0; c < 3; c++) {
      const t = data[i * 4 + c]; data[i * 4 + c] = data[j * 4 + c]; data[j * 4 + c] = t;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}
