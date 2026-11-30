// GLSL for the particle simulation and its rendering.
// Simulation runs entirely on the GPU: two ping-pong float textures
// (position, velocity), one texel per particle.

// Ashima / Stefan Gustavson 3D simplex noise (MIT).
const simplex = /* glsl */ `
vec4 permute(vec4 x){ return mod(((x*34.0)+1.0)*x, 289.0); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod(i, 289.0);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 1.0/7.0;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0)*2.0 + 1.0;
  vec4 s1 = floor(b1)*2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
`;

// Divergence-free curl of a vector noise potential (Bridson et al. 2007):
// particles swirl like smoke without ever bunching up or thinning out.
const curl = /* glsl */ `
vec3 noise3(vec3 x){
  return vec3(
    snoise(x),
    snoise(vec3(x.y - 19.1, x.z + 33.4, x.x + 47.2)),
    snoise(vec3(x.z + 74.2, x.x - 124.5, x.y + 99.4)));
}
vec3 curlNoise(vec3 p){
  const float e = 0.1;
  vec3 dx = vec3(e, 0.0, 0.0), dy = vec3(0.0, e, 0.0), dz = vec3(0.0, 0.0, e);
  vec3 px0 = noise3(p - dx), px1 = noise3(p + dx);
  vec3 py0 = noise3(p - dy), py1 = noise3(p + dy);
  vec3 pz0 = noise3(p - dz), pz1 = noise3(p + dz);
  vec3 c = vec3(
    py1.z - py0.z - pz1.y + pz0.y,
    pz1.x - pz0.x - px1.z + px0.z,
    px1.y - px0.y - py1.x + py0.x);
  return c / (2.0 * e);
}
`;

export const velocityShader = /* glsl */ `
uniform float uTime;
uniform float uDt;
uniform float uAttract;     // spring towards the current shape, 0..1
uniform float uFree;        // 1 = no shape, pure flow field
uniform float uCurl;
uniform vec3  uPointer;     // pointer projected into the scene
uniform vec3  uPointerVel;
uniform float uPointerOn;
uniform float uHold;        // black hole strength, 0..1
uniform vec3  uViewDir;
uniform vec3  uShockOrigin;
uniform float uShockAge;    // seconds since the last shockwave
uniform float uShockPower;
uniform sampler2D uTarget;

${simplex}
${curl}

void main(){
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec4 p4 = texture2D(texturePosition, uv);
  vec3 pos = p4.xyz;
  float seed = p4.w;
  vec3 vel = texture2D(textureVelocity, uv).xyz;
  vec3 target = texture2D(uTarget, uv).xyz;

  vec3 acc = vec3(0.0);

  // 1. spring to the shape; stiffness varies per particle so a morph
  //    arrives as a ribbon instead of a single snap
  float k = mix(5.0, 12.0, fract(seed * 13.7));
  acc += (target - pos) * k * uAttract * (1.0 - uFree);

  // 2. flow field, stronger in free mode
  vec3 q = pos * mix(0.55, 0.35, uFree) + vec3(0.0, uTime * 0.08, uTime * 0.05);
  acc += curlNoise(q) * uCurl * mix(0.07, 1.4, uFree);
  // soft wall so free particles stay in frame
  float lp = length(pos);
  acc -= pos / max(lp, 1e-4) * max(lp - 1.9, 0.0) * 6.0 * uFree;

  // 3. pointer: push out, swirl around the view axis, drag along
  vec3 d = pos - uPointer;
  float r = length(d);
  vec3 dn = d / max(r, 1e-4);
  float fall = exp(-r * r * 3.0) * uPointerOn;
  acc += dn * fall * 16.0 * (1.0 - uHold);
  acc += cross(uViewDir, dn) * fall * 7.0;
  acc += uPointerVel * fall * 2.5;

  // 4. black hole while holding: inverse-square pull plus orbit
  float bh = uHold / (r * r + 0.08);
  float reach = smoothstep(4.0, 0.0, r);
  acc += (-dn * 5.0 + cross(uViewDir, dn) * 7.5) * bh * reach;

  // 5. shockwave: a single expanding shell
  vec3 sd = pos - uShockOrigin;
  float sr = length(sd);
  float front = uShockAge * 5.5;
  float band = exp(-pow((sr - front) * 2.5, 2.0)) * exp(-uShockAge * 1.8);
  acc += sd / max(sr, 1e-4) * band * 38.0 * uShockPower;

  vel += acc * uDt;
  vel *= exp(-uDt * mix(3.6, 1.1, uFree));   // frame-rate independent damping
  float sp = length(vel);
  if (sp > 12.0) vel *= 12.0 / sp;

  gl_FragColor = vec4(vel, 1.0);
}
`;

export const positionShader = /* glsl */ `
uniform float uDt;
void main(){
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec4 p = texture2D(texturePosition, uv);
  vec3 v = texture2D(textureVelocity, uv).xyz;
  gl_FragColor = vec4(p.xyz + v * uDt, p.w);
}
`;

export const pointsVertex = /* glsl */ `
uniform sampler2D tPos;
uniform sampler2D tVel;
uniform float uSize;
uniform float uPixelRatio;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uColHot;
attribute vec2 ref;
varying vec3 vColor;
varying float vGlow;

void main(){
  vec4 p = texture2D(tPos, ref);
  vec3 v = texture2D(tVel, ref).xyz;
  vec4 mv = modelViewMatrix * vec4(p.xyz, 1.0);
  gl_Position = projectionMatrix * mv;

  float s = mix(0.55, 1.45, fract(p.w * 91.3));
  gl_PointSize = uSize * s * uPixelRatio / -mv.z;

  float heat = clamp(length(v) * 0.28, 0.0, 1.0);
  vec3 base = mix(uColA, uColB, fract(p.w * 7.13));
  vColor = mix(base, uColHot, heat * heat);
  vGlow = 0.55 + heat * 1.2;
}
`;

export const pointsFragment = /* glsl */ `
uniform float uIntensity;
varying vec3 vColor;
varying float vGlow;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = dot(c, c) * 4.0;
  if (d > 1.0) discard;
  float a = exp(-d * 3.5);
  gl_FragColor = vec4(vColor * a * vGlow * uIntensity, 1.0);
}
`;

// Final grade: lens-style chromatic aberration towards the edges,
// vignette, and fine grain so the bloom never bands.
export const gradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAberration: { value: 0.0012 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAberration;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      vec2 off = c * r2 * uAberration * 40.0;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv - off).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv + off).b;
      col *= smoothstep(0.95, 0.15, r2 * 1.6);
      col += (hash(vUv * 1000.0 + uTime) - 0.5) * 0.012;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};
