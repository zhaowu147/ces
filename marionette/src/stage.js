// 舞台：去掉人物与文字的底图 + 深度视差 + 窗外雨幕 + 闪电点亮
import * as THREE from 'three/webgpu';
import { Fn, texture, uv, vec2, vec3, vec4, float, smoothstep, mix, abs, floor, fract, step, luminance, max, min } from 'three/tsl';
import { U, hash21, fall } from './nodes.js';
import { ASPECT } from './util.js';

// 一层雨：按列切分，每列一条随机相位下落的短线
const rainLayer = Fn( ( [ q, scale, speed, seed ] ) => {

	const x = q.x.mul( scale ).add( q.y.mul( scale ).mul( 0.05 ) );
	const id = floor( x );
	const h = hash21( vec2( id, seed ) );
	const fx = fract( x ).sub( h.mul( 0.6 ).add( 0.2 ) );
	const y = q.y.mul( scale ).mul( 0.03 ).add( U.time.mul( speed ) ).add( h.mul( 17.0 ) );
	const fy = fract( y );
	const line = fall( 0.0, 0.06, abs( fx ) );
	const seg = smoothstep( 0.0, 0.12, fy ).mul( fall( 0.18, 0.6, fy ) );
	return line.mul( seg ).mul( step( 0.4, h ) );

} );

export function createStage( stageTex, depthTex ) {

	const material = new THREE.MeshBasicNodeMaterial( { depthWrite: false } );

	material.colorNode = Fn( () => {

		const q = uv();
		const d = texture( depthTex, q ).r;
		const qs = q.add( U.parallax.mul( d.sub( 0.3 ) ) );
		const glass = fall( 0.1, 0.3, d ); // 1 = 玻璃外（城市与天空）

		// 景深：越远越虚
		const lod = U.blur.mul( float( 1 ).sub( d ).mul( 3.2 ) );
		const col = texture( stageTex, qs ).level( lod ).rgb;
		const lum = luminance( col );

		// 画面里原有的闪电：平时压暗，雷击时爆亮
		const bolt = smoothstep( 0.18, 0.5, lum ).mul( glass ).mul( smoothstep( 0.0, 0.06, col.b.sub( col.g ) ) );
		const skyDim = mix( float( 1 ), float( 0.58 ), glass );
		const base = col.mul( skyDim );
		const boltLit = col.mul( mix( float( 0.12 ), float( 2.6 ), min( U.flash, 1.0 ) ) );
		let c = mix( base, boltLit, bolt );

		// 雷光把窗外与室内一起照亮
		c = c.add( col.mul( glass ).mul( U.flash ).mul( 1.3 ) );
		c = c.add( vec3( 0.32, 0.36, 0.62 ).mul( U.flash ).mul( glass.mul( 0.22 ).add( 0.05 ) ) );
		c = c.add( col.mul( U.flash ).mul( 0.22 ) );

		// 壁灯：暖色高光随火焰闪烁
		const warm = smoothstep( 0.22, 0.6, lum ).mul( float( 1 ).sub( glass ) ).mul( smoothstep( 0.02, 0.12, col.r.sub( col.b ) ) );
		c = c.add( col.mul( warm ).mul( U.lantern.sub( 1 ) ).mul( 0.9 ) );

		// 窗外雨幕（三层）
		const r = rainLayer( qs, float( 260 ), float( 1.7 ), float( 1 ) ).mul( 0.6 )
			.add( rainLayer( qs, float( 480 ), float( 2.6 ), float( 2 ) ).mul( 0.4 ) )
			.add( rainLayer( qs, float( 130 ), float( 1.15 ), float( 3 ) ).mul( 0.8 ) );
		c = c.add( vec3( 0.42, 0.47, 0.62 ).mul( r ).mul( glass ).mul( U.flash.mul( 0.9 ).add( 0.14 ) ).mul( U.rain ) );

		return vec4( max( c, vec3( 0 ) ), 1 );

	} )();

	const mesh = new THREE.Mesh( new THREE.PlaneGeometry( ASPECT, 1 ), material );
	mesh.renderOrder = 0;
	return mesh;

}
