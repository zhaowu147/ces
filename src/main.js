import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GPUComputationRenderer } from 'three/addons/misc/GPUComputationRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { velocityShader, positionShader, pointsVertex, pointsFragment, gradeShader } from './shaders.js';
import { SHAPES, buildTargetTexture } from './shapes.js';

// ---------- setup ----------
const params = new URLSearchParams(location.search);
const coarse = matchMedia('(pointer: coarse)').matches;
const SIZE = Math.min(1024, Math.max(64, parseInt(params.get('n'), 10) || (coarse ? 320 : 512)));
const COUNT = SIZE * SIZE;
const SUBSTEPS = Math.min(8, Math.max(1, parseInt(params.get('sub'), 10) || 1)); // debug: extra sim steps per frame

const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
let pixelRatio = Math.min(devicePixelRatio, coarse ? 2 : 1.75);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.getElementById('stage').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#040507');
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 100);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.minDistance = 3;
controls.maxDistance = 18;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.35;
// one finger stirs the particles; two fingers orbit and zoom
controls.touches = { ONE: -1, TWO: THREE.TOUCH.DOLLY_ROTATE };

function frame() {
  // keep a ~2.7-unit radius in view whatever the aspect ratio
  const v = THREE.MathUtils.degToRad(camera.fov) / 2;
  const h = Math.atan(Math.tan(v) * camera.aspect);
  const dist = 2.7 / Math.tan(Math.min(v, h)) * 1.02;
  camera.position.setLength(dist);
  controls.maxDistance = Math.max(18, dist * 2);
}
camera.position.set(0, 0.6, 8);
frame();

// ---------- GPGPU ----------
const gpu = new GPUComputationRenderer(SIZE, SIZE, renderer);
if (!renderer.extensions.has('EXT_color_buffer_float')) gpu.setDataType(THREE.HalfFloatType);

const pos0 = gpu.createTexture();
const vel0 = gpu.createTexture();
{
  const p = pos0.image.data;
  for (let i = 0; i < COUNT; i++) {
    // start as a loose nebula; the first shape condenses out of it
    const u = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2;
    const r = 3.2 * Math.cbrt(Math.random());
    const s = Math.sqrt(1 - u * u);
    p[i * 4] = Math.cos(t) * s * r;
    p[i * 4 + 1] = u * r;
    p[i * 4 + 2] = Math.sin(t) * s * r;
    p[i * 4 + 3] = Math.random();
  }
}

const velVar = gpu.addVariable('textureVelocity', velocityShader, vel0);
const posVar = gpu.addVariable('texturePosition', positionShader, pos0);
gpu.setVariableDependencies(velVar, [posVar, velVar]);
gpu.setVariableDependencies(posVar, [posVar, velVar]);

const vu = velVar.material.uniforms;
Object.assign(vu, {
  uTime: { value: 0 }, uDt: { value: 0.016 },
  uAttract: { value: 0 }, uFree: { value: 0 }, uCurl: { value: 1 },
  uPointer: { value: new THREE.Vector3(99, 99, 99) },
  uPointerVel: { value: new THREE.Vector3() },
  uPointerOn: { value: 0 }, uHold: { value: 0 },
  uViewDir: { value: new THREE.Vector3(0, 0, -1) },
  uShockOrigin: { value: new THREE.Vector3() },
  uShockAge: { value: 99 }, uShockPower: { value: 1 },
  uTarget: { value: null },
});
posVar.material.uniforms.uDt = vu.uDt;

const gpuError = gpu.init();
if (gpuError) {
  document.getElementById('fallback').hidden = false;
  throw new Error(gpuError);
}

// ---------- particles ----------
const geo = new THREE.BufferGeometry();
const ref = new Float32Array(COUNT * 2);
for (let i = 0; i < COUNT; i++) {
  ref[i * 2] = ((i % SIZE) + 0.5) / SIZE;
  ref[i * 2 + 1] = (Math.floor(i / SIZE) + 0.5) / SIZE;
}
geo.setAttribute('ref', new THREE.BufferAttribute(ref, 2));
// positions live in a texture; the attribute only exists so three draws COUNT points
geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3));
geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 50);

const pu = {
  tPos: { value: null }, tVel: { value: null },
  uSize: { value: 0.11 * Math.sqrt(262144 / COUNT) },
  uPixelRatio: { value: renderer.getPixelRatio() * innerHeight / 900 },
  uIntensity: { value: Math.min(1, 0.32 * Math.sqrt(262144 / COUNT)) },
  uColA: { value: new THREE.Color() }, uColB: { value: new THREE.Color() }, uColHot: { value: new THREE.Color() },
};
const points = new THREE.Points(geo, new THREE.ShaderMaterial({
  uniforms: pu, vertexShader: pointsVertex, fragmentShader: pointsFragment,
  blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true,
}));
points.frustumCulled = false;
scene.add(points);

// ---------- post ----------
const composer = new EffectComposer(renderer);
composer.setPixelRatio(pixelRatio);
composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.85, 0.55, 0.0);
composer.addPass(bloom);
const grade = new ShaderPass(gradeShader);
composer.addPass(grade);
composer.addPass(new OutputPass());

// ---------- shapes ----------
const targets = new Map();
function targetFor(i) {
  if (!targets.has(i)) targets.set(i, buildTargetTexture(SHAPES[i], SIZE));
  return targets.get(i);
}

const palette = { a: new THREE.Color(), b: new THREE.Color(), h: new THREE.Color() };
let current = -1;
let morphClock = 0;
const dots = document.getElementById('dots');
const label = document.getElementById('shape');
SHAPES.forEach((s, i) => {
  const b = document.createElement('button');
  b.setAttribute('aria-label', s.name);
  b.title = `${i + 1} · ${s.name}`;
  b.addEventListener('click', () => setShape(i, true));
  dots.appendChild(b);
});

function setShape(i, shock, origin) {
  i = (i + SHAPES.length) % SHAPES.length;
  if (i === current) return;
  current = i;
  const s = SHAPES[i];
  vu.uTarget.value = targetFor(i);
  palette.a.set(s.colA); palette.b.set(s.colB); palette.h.set(s.hot);
  morphClock = 0;
  if (shock) fireShock(origin || new THREE.Vector3(), 0.8);
  label.textContent = s.name;
  label.classList.remove('pop'); void label.offsetWidth; label.classList.add('pop');
  [...dots.children].forEach((d, j) => d.classList.toggle('on', j === i));
  // build the next one in idle time so the following tap is instant
  const next = (i + 1) % SHAPES.length;
  (window.requestIdleCallback || setTimeout)(() => targetFor(next));
}

function fireShock(origin, power) {
  vu.uShockOrigin.value.copy(origin);
  vu.uShockAge.value = 0;
  vu.uShockPower.value = power;
}

// ---------- input ----------
const ndc = new THREE.Vector2();
const ray = new THREE.Raycaster();
const plane = new THREE.Plane();
const hit = new THREE.Vector3();
const lastHit = new THREE.Vector3();
const pointerVel = new THREE.Vector3();
let pointerInside = false, pointerDown = false, hasHit = false;
let downAt = 0, downX = 0, downY = 0, moved = 0, holdTimer = 0, holding = false, holdStart = 0;
let touchPointers = 0;

function project(e) {
  ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
}

const el = renderer.domElement;
el.addEventListener('pointermove', (e) => {
  project(e);
  pointerInside = true;
  if (pointerDown) moved = Math.max(moved, Math.hypot(e.clientX - downX, e.clientY - downY));
  if (moved > 10) clearTimeout(holdTimer);
  hideHint();
});
el.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') touchPointers++;
  project(e);
  pointerInside = true;
  pointerDown = true;
  downAt = performance.now(); downX = e.clientX; downY = e.clientY; moved = 0;
  clearTimeout(holdTimer);
  if (touchPointers <= 1) {
    holdTimer = setTimeout(() => {
      if (pointerDown && moved <= 10) { holding = true; holdStart = performance.now(); controls.autoRotate = false; }
    }, 280);
  }
  hideHint();
});
function release(e) {
  if (e.pointerType === 'touch') touchPointers = Math.max(0, touchPointers - 1);
  clearTimeout(holdTimer);
  const quick = performance.now() - downAt < 260 && moved <= 10;
  if (holding) {
    // the collapse goes supernova on release, scaled by how long it was held
    const held = Math.min((performance.now() - holdStart) / 1000, 3);
    fireShock(hit, 0.6 + held * 0.8);
    holding = false;
  } else if (pointerDown && quick && touchPointers === 0) {
    setShape(current + 1, true, hasHit ? hit.clone() : undefined);
  }
  pointerDown = false;
  if (e.pointerType !== 'mouse') pointerInside = false;
}
el.addEventListener('pointerup', release);
el.addEventListener('pointercancel', release);
el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') pointerInside = false; });

addEventListener('keydown', (e) => {
  const k = parseInt(e.key, 10);
  if (k >= 1 && k <= SHAPES.length) setShape(k - 1, true);
  if (e.key === 'ArrowRight' || e.key === ' ') setShape(current + 1, true);
  if (e.key === 'ArrowLeft') setShape(current - 1, true);
  hideHint();
});

const hint = document.getElementById('hint');
hint.textContent = coarse
  ? '单指搅动 · 轻点变形 · 长按黑洞，松手爆发 · 双指旋转缩放'
  : '移动鼠标搅动 · 拖拽旋转 · 单击变形 · 长按黑洞，松手爆发 · 1–6 切换';
let hintTimer = setTimeout(hideHint, 9000);
function hideHint() {
  if (performance.now() < 2500) return;
  clearTimeout(hintTimer);
  hint.classList.add('gone');
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  frame();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  pu.uPixelRatio.value = renderer.getPixelRatio() * innerHeight / 900;
});

// ---------- loop ----------
const clock = new THREE.Clock();
const fpsEl = document.getElementById('fps');
document.getElementById('count').textContent = COUNT.toLocaleString('en-US');
let frames = 0, fpsT0 = performance.now(), lowStreak = 0;
const viewDir = new THREE.Vector3();

setShape(0, false);

function tick() {
  const dt = Math.min(clock.getDelta(), 1 / 30);
  const t = clock.elapsedTime;

  controls.update();
  camera.getWorldDirection(viewDir);

  // pointer → a point on the plane through the origin facing the camera
  const active = pointerInside && (pointerDown || !coarse);
  if (active) {
    ray.setFromCamera(ndc, camera);
    plane.setFromNormalAndCoplanarPoint(viewDir, controls.target);
    if (ray.ray.intersectPlane(plane, hit)) {
      if (hasHit) {
        const v = hit.clone().sub(lastHit).divideScalar(Math.max(dt, 1e-3));
        if (v.length() > 20) v.setLength(20);
        pointerVel.lerp(v, 0.25);
      }
      lastHit.copy(hit);
      hasHit = true;
    }
  } else {
    pointerVel.multiplyScalar(0.9);
  }

  morphClock += dt;
  const s = SHAPES[current];
  const ease = (a, b, k) => a + (b - a) * (1 - Math.exp(-k * dt));

  vu.uTime.value = t;
  vu.uDt.value = dt;
  // attraction ramps in after each morph so particles travel instead of teleporting
  const ramp = Math.min(morphClock / 1.4, 1);
  vu.uAttract.value = ramp * ramp * (1 - vu.uHold.value * 0.85);
  vu.uFree.value = ease(vu.uFree.value, s.free ? 1 : 0, 2.5);
  vu.uCurl.value = 1;
  vu.uPointer.value.copy(hit);
  vu.uPointerVel.value.copy(pointerVel);
  vu.uPointerOn.value = ease(vu.uPointerOn.value, active && hasHit ? 1 : 0, 10);
  vu.uHold.value = ease(vu.uHold.value, holding ? 1 : 0, holding ? 2.5 : 12);
  vu.uViewDir.value.copy(viewDir);
  vu.uShockAge.value += dt;
  if (!holding && !pointerDown) controls.autoRotate = true;

  for (let i = 0; i < SUBSTEPS; i++) {
    gpu.compute();
    if (i < SUBSTEPS - 1) { vu.uTime.value += dt; vu.uShockAge.value += dt; morphClock += dt; }
  }
  pu.tPos.value = gpu.getCurrentRenderTarget(posVar).texture;
  pu.tVel.value = gpu.getCurrentRenderTarget(velVar).texture;

  pu.uColA.value.lerp(palette.a, 1 - Math.exp(-3 * dt));
  pu.uColB.value.lerp(palette.b, 1 - Math.exp(-3 * dt));
  pu.uColHot.value.lerp(palette.h, 1 - Math.exp(-3 * dt));
  bloom.strength = 0.85 + vu.uHold.value * 0.6;
  grade.uniforms.uTime.value = t;
  grade.uniforms.uAberration.value = 0.0012 + vu.uHold.value * 0.003;

  composer.render();

  // adaptive resolution: if the device can't keep up, render fewer pixels
  frames++;
  const now = performance.now();
  if (now - fpsT0 >= 1000) {
    const fps = frames * 1000 / (now - fpsT0);
    fpsEl.textContent = `${Math.round(fps)} fps`;
    lowStreak = fps < 45 ? lowStreak + 1 : 0;
    if (lowStreak >= 2 && pixelRatio > 1) {
      pixelRatio = Math.max(1, pixelRatio - 0.25);
      renderer.setPixelRatio(pixelRatio);
      composer.setPixelRatio(pixelRatio);
      pu.uPixelRatio.value = pixelRatio * innerHeight / 900;
      lowStreak = 0;
    }
    frames = 0; fpsT0 = now;
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
window.__scene = { setShape, SHAPES, get current() { return current; } };
