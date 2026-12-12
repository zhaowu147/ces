// 后期：辉光 → 色差 → 调色（青影金光）→ 曝光与白闪 → 暗角 → 胶片颗粒 → 遮幅
import * as THREE from 'three/webgpu';
import { Fn, pass, vec2, vec3, vec4, float, mix, smoothstep, luminance, length, screenUV, step, clamp, fract, max } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js';
import { U, hash21 } from './nodes.js';

export function createPipeline( renderer, scene, camera ) {

	const pipeline = new THREE.RenderPipeline( renderer );
	const scenePass = pass( scene, camera );
	const color = scenePass.getTextureNode( 'output' );

	const glow = bloom( color, 0.45, 0.4, 0.62 );
	const lit = color.add( glow.mul( U.bloomMul ) );
	const fringe = chromaticAberration( lit, U.ca, vec2( 0.5, 0.5 ), 1.06 );

	pipeline.outputNode = Fn( () => {

		const q = screenUV;
		const c = fringe.rgb.toVar();

		const l = luminance( c );
		c.assign( c.mul( mix( vec3( 0.84, 0.95, 1.14 ), vec3( 1.1, 1.0, 0.84 ), smoothstep( 0.04, 0.55, l ) ) ) );
		c.assign( c.mul( U.exposure ) );
		c.assign( mix( c, vec3( 1.6, 1.58, 1.7 ), U.whiteout ) );

		const r = length( q.sub( 0.5 ).mul( vec2( 1.2, 1.0 ) ) );
		c.mulAssign( float( 1 ).sub( smoothstep( 0.3, 0.95, r ).mul( 0.72 ) ) );

		const g = hash21( q.mul( U.res ).add( fract( U.time.mul( 7.13 ) ).mul( vec2( 113.1, 71.7 ) ) ) ).sub( 0.5 );
		c.addAssign( g.mul( 0.045 ).mul( float( 1 ).sub( l.mul( 0.6 ) ) ) );

		const bars = clamp( step( q.y, U.bar ).add( step( float( 1 ).sub( U.bar ), q.y ) ), 0, 1 );
		return vec4( max( c, vec3( 0 ) ).mul( float( 1 ).sub( bars ) ), 1 );

	} )();

	return pipeline;

}
