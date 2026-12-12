// 悬丝：七根牵动傀儡的金线 + 满屏垂落的环境丝线；可振动、可崩断
import * as THREE from 'three/webgpu';
import { attribute, vec3, vec4, float, smoothstep, sin, pow, max } from 'three/tsl';
import { U } from './nodes.js';
import { ASPECT, rng } from './util.js';

const SEG = 36;
const ANCHOR_Y = 0.66;

export const PUPPET_STRINGS = [ 'head', 'shL', 'shR', 'handL', 'handR', 'kneeL', 'kneeR' ];

export class Strings {

	constructor( figure ) {

		this.figure = figure;
		const r = rng( 7 );

		// 主线：锚在控制杆上
		const barX = { head: 0, shL: - 0.07, shR: 0.07, handL: - 0.26, handR: 0.27, kneeL: - 0.03, kneeR: 0.035 };
		this.lines = PUPPET_STRINGS.map( ( name, i ) => ( {
			kind: 'puppet', name, barX: barX[ name ], phase: r() * 6.28, energy: 0,
			alpha: 1, snapped: false, snapT: 0, end: [ 0, 0 ], endV: [ 0, 0 ], seed: r(), width: 0.0011,
		} ) );

		// 环境丝线：从穹顶垂下，末端自由摆动
		for ( let i = 0; i < 18; i ++ ) {

			const x = ( r() - 0.5 ) * ASPECT * 0.78;
			this.lines.push( {
				kind: 'thread', x, len: 0.55 + r() * 0.5, phase: r() * 6.28, speed: 0.25 + r() * 0.35,
				alpha: 0.25 + r() * 0.5, seed: r(), width: 0.0006 + r() * 0.0004, grow: 0.2 + r() * 0.8,
			} );

		}

		const n = this.lines.length, vpl = ( SEG + 1 ) * 2;
		const pos = new Float32Array( n * vpl * 3 );
		const aT = new Float32Array( n * vpl );
		const aA = new Float32Array( n * vpl );
		const aS = new Float32Array( n * vpl );
		const idx = [];
		for ( let l = 0; l < n; l ++ ) {

			for ( let s = 0; s <= SEG; s ++ ) {

				const b = l * vpl + s * 2;
				aT[ b ] = aT[ b + 1 ] = s / SEG;
				aS[ b ] = aS[ b + 1 ] = this.lines[ l ].seed;
				if ( s < SEG ) idx.push( b, b + 1, b + 2, b + 1, b + 3, b + 2 );

			}

		}

		const geo = new THREE.BufferGeometry();
		geo.setAttribute( 'position', new THREE.BufferAttribute( pos, 3 ).setUsage( THREE.DynamicDrawUsage ) );
		geo.setAttribute( 'aT', new THREE.BufferAttribute( aT, 1 ) );
		geo.setAttribute( 'aA', new THREE.BufferAttribute( aA, 1 ).setUsage( THREE.DynamicDrawUsage ) );
		geo.setAttribute( 'aS', new THREE.BufferAttribute( aS, 1 ) );
		geo.setIndex( idx );
		this.geo = geo; this.pos = pos; this.aA = aA;

		const mat = new THREE.MeshBasicNodeMaterial( { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide } );
		const t = attribute( 'aT' ), a = attribute( 'aA' ), sd = attribute( 'aS' );
		// 沿线游走的高光，像烛光在丝上滑过
		const glint = pow( max( sin( t.mul( 7.0 ).sub( U.time.mul( 1.1 ) ).add( sd.mul( 40.0 ) ) ), 0.0 ), float( 24.0 ) );
		const gold = vec3( 1.0, 0.74, 0.38 );
		mat.colorNode = vec4( gold.mul( float( 0.55 ).add( glint.mul( 2.2 ) ).add( U.flash.mul( 1.4 ) ) ).mul( U.stringGlow ), 1 );
		mat.opacityNode = a.mul( smoothstep( 0.0, 0.08, t ) );

		this.mesh = new THREE.Mesh( geo, mat );
		this.mesh.renderOrder = 4;
		this.mesh.frustumCulled = false;
		this.mesh.position.z = 0.15;

		this.bar = { x: 0, y: 0 };
		this.threadLen = 0; // 环境丝线垂落进度
		this.puppetAlpha = 1;

	}

	/** 给所有主线注入振动能量（被拉扯时） */
	pluck( amount ) {

		for ( const l of this.lines ) if ( l.kind === 'puppet' && ! l.snapped ) l.energy = Math.min( 1.5, l.energy + amount * ( 0.6 + l.seed * 0.8 ) );

	}

	/** 崩断一根主线，返回断点坐标 */
	snap( name ) {

		const l = this.lines.find( ( x ) => x.name === name );
		if ( ! l || l.snapped ) return null;
		l.snapped = true; l.snapT = 0;
		const p = this.figure.point( name );
		l.end = [ p[ 0 ], p[ 1 ] ];
		l.endV = [ ( l.seed - 0.5 ) * 0.8, 2.6 + l.seed * 1.2 ];
		return p;

	}

	reset() {

		for ( const l of this.lines ) if ( l.kind === 'puppet' ) { l.snapped = false; l.alpha = 1; l.energy = 0; }

	}

	update( dt, time, zoom, offset ) {

		const pos = this.pos, aA = this.aA, vpl = ( SEG + 1 ) * 2;
		const wScale = 1 / Math.sqrt( Math.max( zoom, 0.5 ) );
		const ax = offset[ 0 ] * 1.25, ay = offset[ 1 ] * 1.25;

		this.lines.forEach( ( l, li ) => {

			let x0, y0, x1, y1, alpha, amp = 0, freq = 0, ph = l.phase, whip = 0;

			if ( l.kind === 'puppet' ) {

				x0 = this.bar.x + l.barX + ax; y0 = ANCHOR_Y + this.bar.y + ay;
				if ( ! l.snapped ) {

					[ x1, y1 ] = this.figure.point( l.name );
					alpha = this.puppetAlpha;

				} else {

					// 断线：下端被弹回穹顶，抽打着淡出
					l.snapT += dt;
					l.endV[ 1 ] -= 2.2 * dt;
					l.end[ 0 ] += l.endV[ 0 ] * dt; l.end[ 1 ] += l.endV[ 1 ] * dt;
					l.endV[ 0 ] *= Math.exp( - 1.5 * dt );
					[ x1, y1 ] = l.end;
					alpha = this.puppetAlpha * Math.max( 0, 1 - l.snapT / 1.6 );
					whip = Math.exp( - l.snapT * 2.5 ) * 0.03;

				}

				l.energy *= Math.exp( - 1.3 * dt );
				amp = 0.0015 + l.energy * 0.012;
				freq = 9 + l.seed * 6;

			} else {

				const len = l.len * Math.min( 1, this.threadLen * ( 0.6 + l.grow * 0.6 ) );
				x0 = l.x + ax * 0.9; y0 = ANCHOR_Y;
				x1 = x0 + Math.sin( time * l.speed + ph ) * 0.012; y1 = y0 - len;
				alpha = l.alpha * U.threadAlpha.value * ( len > 0.01 ? 1 : 0 );
				amp = 0.004; freq = l.speed * 2;

			}

			const dx = x1 - x0, dy = y1 - y0;
			const ln = Math.hypot( dx, dy ) || 1;
			const nx = - dy / ln, ny = dx / ln;
			const hw = l.width * wScale;

			for ( let s = 0; s <= SEG; s ++ ) {

				const t = s / SEG;
				const env = Math.sin( Math.PI * t );
				let off;
				if ( l.kind === 'puppet' ) off = env * amp * Math.sin( time * freq + ph + t * 3 ) + whip * Math.sin( t * 18 - l.snapT * 30 ) * t;
				else off = Math.pow( t, 1.6 ) * amp * Math.sin( time * freq + ph - t * 2.5 );
				const px = x0 + dx * t + nx * off, py = y0 + dy * t + ny * off;
				const b = ( li * vpl + s * 2 );
				pos[ b * 3 ] = px - nx * hw; pos[ b * 3 + 1 ] = py - ny * hw; pos[ b * 3 + 2 ] = 0;
				pos[ b * 3 + 3 ] = px + nx * hw; pos[ b * 3 + 4 ] = py + ny * hw; pos[ b * 3 + 5 ] = 0;
				const fade = l.kind === 'thread' ? ( 1 - Math.pow( t, 3 ) ) : 1;
				aA[ b ] = aA[ b + 1 ] = alpha * fade;

			}

		} );

		this.geo.attributes.position.needsUpdate = true;
		this.geo.attributes.aA.needsUpdate = true;

	}

}
