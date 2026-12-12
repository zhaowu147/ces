import { build } from 'esbuild';
await build({
  entryPoints: ['src/main.js'], bundle: true, minify: process.env.DEV ? false : true, format: 'esm', target: 'es2022',
  outfile: 'app.js', legalComments: 'none',
  alias: { 'three/addons': './node_modules/three/examples/jsm' },
});
console.log('ok');
