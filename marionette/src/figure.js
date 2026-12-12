// 傀儡：抠出的人物贴片 + 着色器骨骼形变（双臂、头、小腿、衣摆）+ 弹簧摆动 + 地面倒影
import * as THREE from 'three/webgpu';
import { Fn, texture, uv, vec2, vec3, vec4, float, smoothstep, abs, sin, positionLocal } from 'three/tsl';
import { U, fall, rot2 } from './nodes.js';
import { px2w, damp } from './util.js';

// 抠图在原图中的位置（像素）
const BOX = { x: 508.6, y: 258.6, w: 339.1, h: 397.0 };
const W = BOX.w / 768, H = BOX.h / 768;
const [ CX, CY ] = px2w( BOX.x + BOX.w / 2, BOX.y + BOX.h / 2 );

// 关键点（抠图 uv，v 自上而下）
const KP = {
	head: [ 0.514, 0.07 ], neck: [ 0.506, 0.14 ],
	shL: [ 0.347, 0.19 ], shR: [ 0.648, 0.19 ],
	handL: [ 0.062, 0.312 ], handR: [ 0.941, 0.362 ],
	kneeL: [ 0.456, 0.584 ], kneeR: [ 0.531, 0.584 ], knee: [ 0.495, 0.584 ],
	chest: [ 0.5, 0.25 ],
};
const local = ( [ u, v ] ) => [ ( u - 0.5 ) * W, ( 0.5 - v ) * H ];
const L = Object.fromEntries( Object.entries( KP ).map( ( [ k, v ] ) => [ k, local( v ) ] ) );

export const FLOOR_Y = px2w( 0, 668 )[ 1 ];

function rotJS( p, pv, a ) {

	const dx = p[ 0 ] - pv[ 0 ], dy = p[ 1 ] - pv[ 1 ], c = Math.cos( a ), s = Math.sin( a );
	return [ pv[ 0 ] + dx * c - dy * s, pv[ 1 ] + dx * s + dy * c ];

}

function makeMaterial( tex, reflection ) {

	const m = new THREE.MeshBasicNodeMaterial( { transparent: true, depthWrite: false, side: THREE.DoubleSide } );
	const v2 = ( p ) => vec2( p[ 0 ], p[ 1 ] );

	m.positionNode = Fn( () => {

		const q = uv();
		const u = q.x, v = q.y; // v 自下而上
		const p = positionLocal.xy.toVar();

		// 小腿随摆动晃荡
		const wLeg = fall( 0.36, 0.43, v ).mul( fall( 0.07, 0.13, abs( u.sub( 0.495 ) ) ) );
		p.assign( rot2( p, v2( L.knee ), U.aLeg.mul( wLeg ) ) );

		// 衣摆飘动
		const wc = fall( 0.12, 0.62, v ).mul( smoothstep( 0.05, 0.15, abs( u.sub( 0.495 ) ) ) );
		const t = U.time;
		p.addAssign( vec2(
			sin( t.mul( 2.1 ).add( v.mul( 9.0 ) ).add( u.mul( 5.0 ) ) ).mul( 0.0065 ),
			sin( t.mul( 1.7 ).add( u.mul( 11.0 ) ) ).mul( 0.0028 )
		).mul( wc ).mul( U.flutter ) );

		// 双臂与头
		const wL = fall( 0.27, 0.36, u ).mul( smoothstep( 0.56, 0.64, v ) );
		p.assign( rot2( p, v2( L.shL ), U.aL.mul( wL ) ) );
		const wR = smoothstep( 0.64, 0.72, u ).mul( smoothstep( 0.52, 0.6, v ) );
		p.assign( rot2( p, v2( L.shR ), U.aR.mul( wR ) ) );
		const wH = smoothstep( 0.835, 0.885, v ).mul( fall( 0.08, 0.15, abs( u.sub( 0.51 ) ) ) );
		p.assign( rot2( p, v2( L.neck ), U.aH.mul( wH ) ) );

		return vec3( p, positionLocal.z );

	} )();

	const q = uv();
	if ( reflection ) {

		const ripple = sin( q.y.mul( 120.0 ).add( U.time.mul( 2.4 ) ) ).mul( 0.005 );
		const s = texture( tex, q.add( vec2( ripple, 0 ) ) );
		m.colorNode = s.rgb.mul( 0.55 ).add( vec3( 0.3, 0.33, 0.55 ).mul( U.flash ).mul( 0.2 ) );
		m.opacityNode = s.a.mul( U.figOpacity ).mul( fall( 0.0, 0.45, q.y ) ).mul( 0.26 );

	} else {

		const s = texture( tex, q );
		// 雷光从窗外打来：冷色轮廓光；壁灯的暖光随闪烁轻微起伏
		const rim = vec3( 0.42, 0.48, 0.85 ).mul( U.flash ).mul( 0.32 );
		const warm = vec3( 1.0, 0.62, 0.3 ).mul( U.lantern.sub( 1 ) ).mul( 0.25 );
		m.colorNode = vec4( s.rgb.mul( U.figExpo ).add( rim ).add( s.rgb.mul( warm ) ), 1 );
		m.opacityNode = s.a.mul( U.figOpacity );

	}

	return m;

}

export class Figure {

	constructor( tex ) {

		const geo = new THREE.PlaneGeometry( W, H, 48, 64 );
		this.pivot = [ CX + L.chest[ 0 ], CY + L.chest[ 1 ] ];

		this.group = new THREE.Group();
		this.mesh = new THREE.Mesh( geo, makeMaterial( tex, false ) );
		this.mesh.position.set( - L.chest[ 0 ], - L.chest[ 1 ], 0 );
		this.mesh.renderOrder = 3;
		this.group.add( this.mesh );
		this.group.position.set( this.pivot[ 0 ], this.pivot[ 1 ], 0.1 );

		this.refl = new THREE.Group();
		const rm = new THREE.Mesh( geo, makeMaterial( tex, true ) );
		rm.position.copy( this.mesh.position );
		rm.renderOrder = 1;
		this.refl.add( rm );
		this.refl.scale.y = - 1;

		// 物理状态
		this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
		this.rot = 0; this.vr = 0;
		this.aL = 0; this.aR = 0; this.aH = 0; this.aLeg = 0;
		this.offset = [ 0, 0 ]; // 视差偏移

	}

	/** 给身体一个冲量（被扯动、断线下坠） */
	kick( vx, vy, vr = 0 ) {

		this.vx += vx; this.vy += vy; this.vr += vr;

	}

	/**
	 * target: { x, y, aL, aR, aH, stiff } —— 控制杆位置与肢体目标角
	 */
	update( dt, target ) {

		const k = target.stiff ?? 16, c = 3.2;
		this.vx += ( ( target.x - this.x ) * k - this.vx * c ) * dt;
		this.vy += ( ( target.y - this.y ) * k - this.vy * c ) * dt;
		this.x += this.vx * dt; this.y += this.vy * dt;

		// 悬挂物的倾斜：跟随水平速度与偏移
		const rotT = - this.vx * 1.1 - ( target.x - this.x ) * 0.8;
		this.vr += ( ( rotT - this.rot ) * 12 - this.vr * 3.4 ) * dt;
		this.rot += this.vr * dt;

		this.aL = damp( this.aL, target.aL, 7, dt );
		this.aR = damp( this.aR, target.aR, 7, dt );
		this.aH = damp( this.aH, target.aH - this.rot * 0.5, 5, dt );
		this.aLeg = damp( this.aLeg, - this.vx * 1.4 + this.rot * 0.6, 6, dt );

		U.aL.value = this.aL; U.aR.value = this.aR; U.aH.value = this.aH; U.aLeg.value = this.aLeg;

		const gx = this.pivot[ 0 ] + this.x + this.offset[ 0 ];
		const gy = this.pivot[ 1 ] + this.y + this.offset[ 1 ];
		this.group.position.set( gx, gy, 0.1 );
		this.group.rotation.z = this.rot;

		this.refl.position.set( gx, 2 * FLOOR_Y - gy, 0.05 );
		this.refl.rotation.z = - this.rot;

	}

	/** 关键点的世界坐标（与着色器形变一致） */
	point( name ) {

		let p = L[ name ];
		if ( name === 'handL' ) p = rotJS( p, L.shL, this.aL );
		else if ( name === 'handR' ) p = rotJS( p, L.shR, this.aR );
		else if ( name === 'head' ) p = rotJS( p, L.neck, this.aH );
		const lx = p[ 0 ] - L.chest[ 0 ], ly = p[ 1 ] - L.chest[ 1 ];
		const c = Math.cos( this.rot ), s = Math.sin( this.rot );
		return [ this.group.position.x + lx * c - ly * s, this.group.position.y + lx * s + ly * c ];

	}

}
