# GPGPU 粒子 · three.js

Up to 262,144 particles simulated entirely on the GPU (ping-pong float textures via `GPUComputationRenderer`), rendered as additive points with bloom.

- **Physics per particle, per frame:** spring to the current shape target, divergence-free curl-noise flow field, pointer push/swirl/drag, inverse-square black hole, expanding shockwave shell. Frame-rate independent damping.
- **Six shapes:** Fibonacci sphere, torus knot (surface-sampled), 3-arm spiral galaxy, DNA double helix, rasterised text, free flow. Targets are shuffled so morphs read as a cloud re-forming.
- **Interaction:** move to stir, drag to orbit, click/tap to morph (shockwave from the pointer), long-press for a black hole that goes supernova on release. Touch: one finger stirs, two fingers orbit/zoom. Keys 1–6, ←/→, space.
- **Post:** UnrealBloom, edge chromatic aberration, vignette, grain, ACES tone mapping.
- **Adaptive:** 512² particles on desktop, 320² on touch; pixel ratio drops if fps stays under 45; half-float fallback when float render targets are unavailable.

`?n=256` overrides the texture size (n² particles). No build step; three.js r170 is vendored under `vendor/` (MIT).
