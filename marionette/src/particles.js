// 粒子：灯下浮尘（GPU 动画）、断线火花（CPU 模拟）、地面雾气
import * as THREE from 'three/webgpu';
import { Fn, uv, vec2, vec3, vec4, float, sin, fract, length, smoothstep, abs, texture, positionLocal, instanceIndex } from 'three/tsl';
import { U, hash21, fall } from './nodes.js';
import { ASPECT, FLOOR, rng } from './util.js';

const disc = () => fall( 0.15, 0.5, length( uv().sub( 0.5 ) ) );

export function createDust( count = 420 ) {

	const mat = new THREE.MeshBasicNodeMaterial( { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } );
	const i = float( instanceIndex );
	const h1 = hash21( vec2( i, 1.3 ) ), h2 = hash21( vec2( i, 7.1 ) ), h3 = hash21( vec2( i, 3.7 ) ), h4 = hash21( vec2( i, 9.2 ) );
	const x = h1.sub( 0.5 ).mul( ASPECT * 0.96 ).add( sin( U.time.mul( h3.mul( 0.3 ).add( 0.1 ) ).add( h4.mul( 6.28 ) ) ).mul( 0.025 ) );
	const y = fract( h2.add( U.time.mul( h3.mul( 0.008 ).add( 0.003 ) ) ) ).sub( 0.5 ).mul( 0.96 );
	const size = h3.mul( 0.0032 ).add( 0.0012 );

	mat.positionNode = positionLocal.mul( size ).add( vec3( x, y, 0 ) );
	// 靠近两侧壁灯更亮
	const side = smoothstep( 0.35, 0.8, abs( x ).div( ASPECT * 0.5 ) );
	const twinkle = sin( U.time.mul( h4.mul( 3.0 ).add( 1.0 ) ).add( h1.mul( 30.0 ) ) ).mul( 0.35 ).add( 0.65 );
	mat.colorNode = vec4( vec3( 1.0, 0.72, 0.42 ).mul( 1.6 ), 1 );
	mat.opacityNode = disc().mul( twinkle ).mul( side.mul( 0.7 ).add( 0.15 ) ).mul( h4.mul( 0.6 ).add( 0.25 ) ).mul( U.dust );

	const mesh = new THREE.InstancedMesh( new THREE.PlaneGeometry( 1, 1 ), mat, count );
	mesh.frustumCulled = false;
	mesh.renderOrder = 6;
	mesh.position.z = 0.3;
	return mesh;

}

export class Sparks {

	constructor( count = 360 ) {

		this.n = count;
		this.p = new Float32Array( count * 2 ); this.v = new Float32Array( count * 2 );
		this.life = new Float32Array( count ); this.max = new Float32Array( count ).fill( 1 );
		this.cursor = 0;
		this.r = rng( 11 );

		const mat = new THREE.MeshBasicNodeMaterial( { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } );
		mat.colorNode = vec4( vec3( 1.8, 1.15, 0.55 ).mul( disc() ), 1 );
		this.mesh = new THREE.InstancedMesh( new THREE.PlaneGeometry( 1, 1 ), mat, count );
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 7;
		this.mesh.position.z = 0.35;
		this.m4 = new THREE.Matrix4(); this.col = new THREE.Color();
		for ( let i = 0; i < count; i ++ ) {

			this.m4.makeScale( 0, 0, 0 ); this.mesh.setMatrixAt( i, this.m4 );
			this.mesh.setColorAt( i, this.col.setRGB( 0, 0, 0 ) );

		}

	}

	burst( x, y, n = 70 ) {

		for ( let k = 0; k < n; k ++ ) {

			const i = this.cursor = ( this.cursor + 1 ) % this.n;
			const a = this.r() * Math.PI * 2, s = 0.15 + this.r() * 0.9;
			this.p[ i * 2 ] = x; this.p[ i * 2 + 1 ] = y;
			this.v[ i * 2 ] = Math.cos( a ) * s; this.v[ i * 2 + 1 ] = Math.sin( a ) * s + 0.25;
			this.life[ i ] = this.max[ i ] = 0.5 + this.r() * 1.1;

		}

	}

	update( dt ) {

		for ( let i = 0; i < this.n; i ++ ) {

			let l = this.life[ i ];
			if ( l <= 0 ) continue;
			l -= dt; this.life[ i ] = l;
			this.v[ i * 2 + 1 ] -= 1.1 * dt;
			this.v[ i * 2 ] *= Math.exp( - 1.2 * dt ); this.v[ i * 2 + 1 ] *= Math.exp( - 0.6 * dt );
			this.p[ i * 2 ] += this.v[ i * 2 ] * dt; this.p[ i * 2 + 1 ] += this.v[ i * 2 + 1 ] * dt;
			const k = Math.max( 0, l / this.max[ i ] );
			// 沿速度方向拉长，像曝光拖影
			const vx = this.v[ i * 2 ], vy = this.v[ i * 2 + 1 ], sp = Math.hypot( vx, vy );
			const len = 0.003 + sp * 0.012, wid = 0.0022 * ( 0.4 + k );
			this.m4.makeRotationZ( Math.atan2( vy, vx ) );
			this.m4.scale( new THREE.Vector3( len, wid, 1 ) );
			this.m4.setPosition( this.p[ i * 2 ], this.p[ i * 2 + 1 ], 0 );
			this.mesh.setMatrixAt( i, this.m4 );
			this.mesh.setColorAt( i, this.col.setRGB( k * k, k * k, k * k ) );

		}

		this.mesh.instanceMatrix.needsUpdate = true;
		this.mesh.instanceColor.needsUpdate = true;

	}

	clear() {

		this.life.fill( 0 );
		for ( let i = 0; i < this.n; i ++ ) { this.m4.makeScale( 0, 0, 0 ); this.mesh.setMatrixAt( i, this.m4 ); }
		this.mesh.instanceMatrix.needsUpdate = true;

	}

}

/** 可平铺的分形噪声贴图（雾） */
function noiseTexture( size = 256 ) {

	const r = rng( 3 );
	const grid = ( n ) => Array.from( { length: n * n }, () => r() );
	const octaves = [ 4, 8, 16, 32 ].map( ( n ) => ( { n, g: grid( n ) } ) );
	const data = new Uint8Array( size * size * 4 );
	const sm = ( t ) => t * t * ( 3 - 2 * t );
	for ( let y = 0; y < size; y ++ ) for ( let x = 0; x < size; x ++ ) {

		let v = 0, amp = 0.5;
		for ( const { n, g } of octaves ) {

			const fx = x / size * n, fy = y / size * n;
			const x0 = Math.floor( fx ), y0 = Math.floor( fy ), tx = sm( fx - x0 ), ty = sm( fy - y0 );
			const at = ( i, j ) => g[ ( ( j % n ) * n ) + ( i % n ) ];
			const a = at( x0, y0 ) + ( at( x0 + 1, y0 ) - at( x0, y0 ) ) * tx;
			const b = at( x0, y0 + 1 ) + ( at( x0 + 1, y0 + 1 ) - at( x0, y0 + 1 ) ) * tx;
			v += ( a + ( b - a ) * ty ) * amp; amp *= 0.5;

		}

		const o = ( y * size + x ) * 4;
		data[ o ] = data[ o + 1 ] = data[ o + 2 ] = Math.min( 255, v * 270 ); data[ o + 3 ] = 255;

	}

	const t = new THREE.DataTexture( data, size, size );
	t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.magFilter = t.minFilter = THREE.LinearFilter;
	t.needsUpdate = true;
	return t;

}

export function createFog() {

	const tex = noiseTexture();
	const mat = new THREE.MeshBasicNodeMaterial( { transparent: true, depthWrite: false } );
	const q = uv();
	const n1 = texture( tex, q.mul( vec2( 1.6, 0.9 ) ).add( vec2( U.time.mul( 0.012 ), 0 ) ) ).r;
	const n2 = texture( tex, q.mul( vec2( 2.7, 1.4 ) ).sub( vec2( U.time.mul( 0.02 ), U.time.mul( 0.004 ) ) ) ).r;
	const dens = smoothstep( 0.25, 0.85, n1.mul( n2 ).mul( 2.0 ) );
	const vfade = smoothstep( 0.0, 0.25, q.y ).mul( fall( 0.35, 1.0, q.y ) );
	mat.colorNode = vec4( vec3( 0.42, 0.45, 0.58 ).mul( U.flash.mul( 1.2 ).add( 0.4 ) ), 1 );
	mat.opacityNode = dens.mul( vfade ).mul( 0.24 ).mul( U.fog );

	const mesh = new THREE.Mesh( new THREE.PlaneGeometry( ASPECT * 1.05, 0.5 ), mat );
	mesh.position.set( 0, FLOOR + 0.06, 0.25 );
	mesh.renderOrder = 5;
	return mesh;

}
