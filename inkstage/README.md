# inkstage

Real-time three.js recreation of an arena LED-wall sequence (12.8 s, monochrome ink). WebGPURenderer with automatic WebGL2 fallback.

- `?gl` forces the WebGL2 backend
- `?t=7.5` freezes a moment (seconds)
- click / tap toggles fullscreen

Source: `src/main.js` (TSL shaders), bundled with esbuild into `app.js`:
`npx esbuild src/main.js --bundle --format=iife --minify --outfile=app.js`
