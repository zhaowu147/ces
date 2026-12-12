// 导演：整部短片的时间轴 —— 镜头、光、傀儡的表演、声音与互动
import { track, flashEnvelope, damp, clamp, lerp, ASPECT, expoOut } from './util.js';
import { U } from './nodes.js';
import { PUPPET_STRINGS } from './strings.js';

export const DURATION = 82;

// 镜头 [时间, [中心x, 中心y, 推近倍数]]
const CAMERA = [
	[ 0, [ 0.33, 0.09, 2.4 ] ], [ 5, [ 0.31, 0.08, 2.3 ] ], [ 17, [ 0.14, 0.02, 1.55 ] ],
	[ 26.5, [ 0, - 0.08, 1.0 ] ], [ 33, [ 0, - 0.085, 1.04 ] ], [ 44, [ - 0.005, - 0.07, 1.65 ] ],
	[ 53, [ - 0.005, - 0.06, 1.78 ] ], [ 56, [ 0, - 0.04, 1.45 ] ], [ 60, [ 0, - 0.02, 1.12 ] ],
	[ 66, [ 0, - 0.03, 1.06 ] ], [ DURATION, [ - 0.005, - 0.06, 1.32 ] ],
];
const EXPOSURE = [ [ 0, 0 ], [ 4.4, 0 ], [ 9.5, 0.85 ], [ 14, 1 ], [ 76, 1 ], [ 81, 0 ] ];
const FIG_OPACITY = [ [ 0, 0 ], [ 15, 0 ], [ 17.5, 1 ] ];
const DESCENT = [ [ 0, 0.9 ], [ 15.5, 0.9 ], [ 27.5, 0 ] ];
const THREAD_GROW = [ [ 0, 0 ], [ 10.5, 0 ], [ 23, 1 ] ];
const THREAD_ALPHA = [ [ 0, 0 ], [ 10.5, 0 ], [ 12.5, 1 ], [ 59.4, 1 ], [ 61.5, 0 ] ];
const DUST = [ [ 0, 0 ], [ 8, 0 ], [ 14, 1 ] ];
const BLUR = [ [ 0, 1.0 ], [ 10, 0.5 ], [ 24, 0 ], [ 38, 0 ], [ 44, 1.1 ], [ 54, 1.2 ], [ 58, 0.3 ], [ 62, 0 ], [ DURATION, 0.7 ] ];
const WHITEOUT = [ [ 59.5, 0 ], [ 59.72, 0.95 ], [ 60.6, 0.8 ], [ 62.6, 0 ] ];
const RAIN = [ [ 0, 0 ], [ 3, 0.5 ], [ 10, 0.8 ], [ 62, 0.8 ], [ 66, 0.45 ], [ 80, 0 ] ];
const DRONE = [ [ 0, 0 ], [ 8, 0 ], [ 20, 0.7 ], [ 28, 0.8 ], [ 54, 1 ], [ 59.5, 1.15 ], [ 61, 0.25 ], [ 70, 0.4 ], [ 80, 0 ] ];
const BRIGHT = [ [ 0, 0 ], [ 26, 0.4 ], [ 54, 0.5 ], [ 59, 1 ], [ 61, 0.1 ] ];

// 落雷 [时间, 强度, 雷声延迟]
const FLASHES = [
	[ 3.2, 1.2, 0.9 ], [ 7.8, 0.5, 1.5 ], [ 12.8, 0.7, 1.2 ], [ 19.6, 0.9, 0.6 ], [ 23.4, 0.45, 1.6 ],
	[ 26.5, 1.3, 0.25 ], [ 34, 0.6, 1.0 ], [ 40.5, 0.7, 0.8 ], [ 47.5, 0.6, 1.1 ],
	[ 54.2, 1.0, 0.2 ], [ 55.9, 0.7, 0.1 ], [ 56.9, 0.5, 0.15 ], [ 57.7, 0.9, 0.1 ], [ 58.6, 0.8, 0.1 ], [ 59.6, 1.5, 0 ],
];

// 崩断顺序
const SNAPS = [ [ 55.0, 'kneeL' ], [ 55.8, 'kneeR' ], [ 56.6, 'handL' ], [ 57.3, 'handR' ], [ 57.95, 'shL' ], [ 58.5, 'shR' ], [ 59.4, 'head' ] ];
const JERKS = [ 31, 37, 43.5, 48.5 ];

const D = { D1: 36.71, D2: 73.42, A1: 55, A2: 110, F3: 174.61, D3: 146.83, Bb1: 58.27, Bb2: 116.54, G2: 98, Cs3: 138.59, E3: 164.81 };
const CHORDS = [
	[ 0, [ D.D1, D.D2, D.A2, D.F3 ] ], [ 40, [ D.D1, D.Bb1, D.Bb2, D.D3 ] ], [ 47, [ D.D1, D.D2, D.G2, D.D3 ] ],
	[ 54, [ D.A1, D.A2, D.Cs3, D.E3 ] ], [ 61, [ D.D2, D.A2, D.D3, D.E3 ] ],
];
const N = { A4: 440, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880 };
const MOTIF_A = [ [ N.D5, 0.8 ], [ N.A4, 0.8 ], [ N.F5, 0.8 ], [ N.E5, 1.2 ], [ N.D5, 0.8 ], [ N.C5, 0.8 ], [ N.A4, 1.6 ] ];
const MOTIF_B = [ [ N.D5, 0.8 ], [ N.F5, 0.8 ], [ N.A5, 0.8 ], [ N.G5, 1.2 ], [ N.F5, 0.8 ], [ N.E5, 0.8 ], [ N.D5, 2.4 ] ];

export class Director {

	constructor( world ) {

		this.w = world; // { figure, strings, sparks, score }
		this.reset();

	}

	reset() {

		this.t = 0; this.last = - 1;
		this.userFlashes = [];
		this.shake = 0;
		this.engage = 0; this.lastMove = - 99;
		this.jerk = 0;
		this.freed = false;
		this.dropped = false;
		this.twangCool = 0; this.clickCool = 0;
		this.cam = { x: 0, y: 0, zoom: 1 };
		this.w.strings.reset();
		this.w.sparks.clear();
		const f = this.w.figure;
		f.x = 0; f.y = DESCENT[ 0 ][ 1 ]; f.vx = f.vy = f.rot = f.vr = 0;

	}

	crossed( time ) { return this.last < time && this.t >= time; }

	/** 观众点击：召来一道闪电 */
	strike() {

		if ( this.t < 6 || this.t > 76 || this.clickCool > 0 ) return;
		this.clickCool = 1.8;
		this.userFlashes.push( [ this.t, 0.95 ] );
		this.shake += 0.6;
		this.w.score.thunder( 0.85, 0.35 );

	}

	update( dt, input ) {

		const w = this.w, t = this.t += dt;
		const { figure, strings, sparks, score } = w;
		this.clickCool -= dt; this.twangCool -= dt;

		// —— 事件 ——
		for ( const [ ft, power, delay ] of FLASHES ) if ( this.crossed( ft ) ) {

			score.thunder( Math.min( 1.2, power ), delay );
			if ( power > 0.8 ) this.shake += power * 0.7;

		}

		for ( const [ st, name ] of SNAPS ) if ( this.crossed( st ) ) {

			const p = strings.snap( name );
			if ( p ) { sparks.burst( p[ 0 ], p[ 1 ], name === 'head' ? 140 : 70 ); score.snap(); this.shake += 0.5; }
			figure.kick( ( Math.random() - 0.5 ) * 0.25, - 0.08, ( Math.random() - 0.5 ) * 0.6 );
			if ( name === 'head' ) { figure.kick( 0, - 0.55, 0 ); this.dropped = true; }

		}

		for ( const jt of JERKS ) if ( this.crossed( jt ) ) { this.jerk = 1; strings.pluck( 0.8 ); score.twang( 0.6 ); figure.kick( 0, 0.18, 0 ); }
		for ( const [ ct, f ] of CHORDS ) if ( this.crossed( ct ) ) score.chord( f, ct === 0 ? 0.1 : 3 );
		if ( this.crossed( 26.5 ) ) score.hit( 0.8 );
		if ( this.crossed( 59.6 ) ) score.hit( 1.3 );
		if ( this.crossed( 61.5 ) ) this.freed = true;
		if ( this.crossed( 63 ) ) score.musicBox( MOTIF_A );
		if ( this.crossed( 70.2 ) ) score.musicBox( MOTIF_B );
		if ( this.crossed( 77.5 ) ) score.fadeOut( 4 );

		// —— 光 ——
		let flash = 0;
		for ( const [ ft, power ] of FLASHES ) flash = Math.max( flash, flashEnvelope( t - ft, power ) );
		for ( const [ ft, power ] of this.userFlashes ) flash = Math.max( flash, flashEnvelope( t - ft, power ) );
		U.flash.value = flash;
		U.whiteout.value = track( WHITEOUT, t );
		// 黑暗中也能被闪电照见
		U.exposure.value = Math.max( track( EXPOSURE, t ), Math.min( 1, flash * 0.75 ) * ( t < 82 ? 1 : 0 ) );
		U.lantern.value = 1 + ( Math.sin( t * 13 ) * 0.5 + Math.sin( t * 7.3 + 1 ) * 0.3 + Math.sin( t * 23.1 ) * 0.2 ) * 0.12;
		U.blur.value = track( BLUR, t );
		U.dust.value = track( DUST, t );
		U.threadAlpha.value = track( THREAD_ALPHA, t );
		U.figOpacity.value = track( FIG_OPACITY, t );
		U.rain.value = track( RAIN, t ) * 1.25;
		U.ca.value = 0.08 + flash * 0.18 + U.whiteout.value * 0.3;
		U.flutter.value = t < 28 ? 1.6 : this.freed ? 0.75 : 1;
		strings.threadLen = track( THREAD_GROW, t );
		score.setLevels( track( RAIN, t ), track( DRONE, t ), track( BRIGHT, t ) );

		// —— 互动 ——
		const interactive = t > 28 && t < 54;
		if ( input.moved ) this.lastMove = t;
		const want = interactive && ( t - this.lastMove < 2.5 || input.down ) ? 1 : 0;
		this.engage = damp( this.engage, want, 2.5, dt );
		const e = this.engage;
		if ( interactive && input.speed > 1.6 && this.twangCool <= 0 ) {

			strings.pluck( Math.min( 1, input.speed * 0.25 ) );
			score.twang( Math.min( 1, input.speed * 0.2 ) );
			this.twangCool = 0.35;

		}

		this.jerk = Math.max( 0, this.jerk - dt * 1.4 );
		const jerkEnv = Math.sin( Math.min( 1, ( 1 - this.jerk ) ) * Math.PI ) * ( this.jerk > 0 ? 1 : 0 );

		// —— 傀儡的表演 ——
		const target = { x: 0, y: 0, aL: 0, aR: 0, aH: 0, stiff: 16 };
		const snapped = ( n ) => strings.lines.find( ( l ) => l.name === n ).snapped;

		if ( t < 28 ) {

			const desc = track( DESCENT, t, expoOut );
			target.y = desc; target.stiff = 30;
			target.x = Math.sin( t * 0.8 ) * 0.02 * Math.min( 1, desc * 3 );
			target.aL = - 0.08 + Math.sin( t * 1.3 ) * 0.04; target.aR = 0.08 + Math.sin( t * 1.1 ) * 0.04;

		} else if ( t < 54 ) {

			const idle = Math.sin( t * 0.33 ) * 0.03 + Math.sin( t * 0.71 ) * 0.01;
			target.x = lerp( idle, input.x * 0.13, e );
			target.y = lerp( 0, input.y * 0.05, e ) + jerkEnv * 0.03;
			const lift = jerkEnv * 0.55 + e * Math.max( input.y, 0 ) * 0.45 + ( input.down ? 0.12 * e : 0 ) + Math.sin( t * 0.6 ) * 0.03;
			target.aL = - ( lift + e * Math.max( - input.x, 0 ) * 0.35 );
			target.aR = lift + e * Math.max( input.x, 0 ) * 0.35;
			target.aH = Math.sin( t * 0.45 ) * 0.05 + jerkEnv * 0.12;

		} else if ( ! this.dropped ) {

			// 挣扎：丝线一根根崩断
			const k = clamp( ( t - 54 ) / 5, 0, 1 );
			target.x = Math.sin( t * 4.7 ) * 0.012 * ( 0.5 + k ) + Math.sin( t * 2.3 ) * 0.01;
			target.y = Math.sin( t * 6.1 ) * 0.006;
			target.aL = snapped( 'handL' ) ? 0.38 : - 0.25 - Math.sin( t * 5 ) * 0.12;
			target.aR = snapped( 'handR' ) ? - 0.38 : 0.25 + Math.sin( t * 5.4 ) * 0.12;
			target.aH = Math.sin( t * 3.1 ) * 0.1;
			if ( Math.random() < dt * 3 ) strings.pluck( 0.4 );

		} else if ( ! this.freed ) {

			// 坠落半尺，然后停住 —— 不再需要丝线
			target.y = - 0.05; target.stiff = 6;
			target.aL = 0.4; target.aR = - 0.4; target.aH = 0.05;

		} else {

			const k = clamp( ( t - 61.5 ) / 16, 0, 1 );
			target.y = lerp( - 0.05, 0.035, k * k * ( 3 - 2 * k ) ); target.stiff = 5;
			target.x = Math.sin( t * 0.25 ) * 0.01;
			target.aL = lerp( 0.4, 0.12, k ) + Math.sin( t * 0.5 ) * 0.03;
			target.aR = lerp( - 0.4, - 0.12, k ) - Math.sin( t * 0.55 ) * 0.03;
			target.aH = Math.sin( t * 0.3 ) * 0.04;

		}

		figure.update( dt, target );
		strings.bar.x = target.x * 0.9;
		strings.bar.y = t < 28 ? 0 : target.y * 0.6;

		// —— 镜头 ——
		const [ cx, cy, zoom ] = track( CAMERA, t );
		this.shake = Math.max( 0, this.shake - dt * 1.6 );
		const sh = this.shake * this.shake * 0.006;
		const hx = Math.sin( t * 0.37 ) * 0.003 + Math.sin( t * 31 ) * sh + input.x * 0.008 / zoom;
		const hy = Math.sin( t * 0.29 + 1 ) * 0.002 + Math.cos( t * 27 ) * sh + input.y * 0.005 / zoom;
		this.cam.x = cx + hx; this.cam.y = cy + hy; this.cam.zoom = zoom;

		const px = - this.cam.x * 0.05 - input.x * 0.01, py = - this.cam.y * 0.05 - input.y * 0.006;
		U.parallax.value.set( px, py );
		figure.offset = [ - px * 0.25 * ASPECT, - py * 0.25 ];

		strings.update( dt, t, zoom, figure.offset );
		sparks.update( dt );

		this.last = t;
		return t >= DURATION;

	}

}
