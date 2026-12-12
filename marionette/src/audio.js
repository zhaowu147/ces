// 声音：全部由 Web Audio 实时合成 —— 雨、雷、低音弦乐铺底、丝线拨响与崩断、八音盒尾声
export class Score {

	start() {

		const ctx = this.ctx = new ( window.AudioContext || window.webkitAudioContext )();
		this.master = ctx.createGain(); this.master.gain.value = 0;
		const comp = ctx.createDynamicsCompressor();
		comp.threshold.value = - 16; comp.ratio.value = 3.5; comp.attack.value = 0.01; comp.release.value = 0.4;
		this.master.connect( comp ).connect( ctx.destination );

		this.verb = ctx.createConvolver(); this.verb.buffer = this.impulse( 5.5, 2.4 );
		const wet = ctx.createGain(); wet.gain.value = 0.55;
		this.verb.connect( wet ).connect( this.master );

		this.noise = this.makeNoise( 6 );
		this.buildRain();
		this.buildDrone();
		this.master.gain.setTargetAtTime( 0.95, ctx.currentTime, 1.2 );

	}

	get now() { return this.ctx ? this.ctx.currentTime : 0; }

	makeNoise( sec ) {

		const sr = this.ctx.sampleRate, b = this.ctx.createBuffer( 2, sec * sr, sr );
		for ( let ch = 0; ch < 2; ch ++ ) {

			const d = b.getChannelData( ch );
			let b0 = 0, b1 = 0, b2 = 0;
			for ( let i = 0; i < d.length; i ++ ) {

				const w = Math.random() * 2 - 1;
				b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526;
				d[ i ] = ( b0 + b1 + b2 + w * 0.1848 ) * 0.2;

			}

		}

		return b;

	}

	impulse( sec, decay ) {

		const sr = this.ctx.sampleRate, n = sec * sr, b = this.ctx.createBuffer( 2, n, sr );
		for ( let ch = 0; ch < 2; ch ++ ) {

			const d = b.getChannelData( ch );
			for ( let i = 0; i < n; i ++ ) d[ i ] = ( Math.random() * 2 - 1 ) * Math.pow( 1 - i / n, decay );

		}

		return b;

	}

	src( loop = true ) {

		const s = this.ctx.createBufferSource(); s.buffer = this.noise; s.loop = loop;
		s.loopStart = Math.random() * 2; s.loopEnd = s.loopStart + 3.5;
		return s;

	}

	buildRain() {

		const c = this.ctx;
		this.rainGain = c.createGain(); this.rainGain.gain.value = 0;
		const hiss = this.src(), bp = c.createBiquadFilter();
		bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.5;
		const body = this.src(), lp = c.createBiquadFilter();
		lp.type = 'lowpass'; lp.frequency.value = 520;
		const hg = c.createGain(); hg.gain.value = 0.55;
		const bg = c.createGain(); bg.gain.value = 0.9;
		hiss.connect( bp ).connect( hg ).connect( this.rainGain );
		body.connect( lp ).connect( bg ).connect( this.rainGain );
		this.rainGain.connect( this.master );
		hiss.start(); body.start( 0, 1.3 );

	}

	buildDrone() {

		const c = this.ctx;
		this.droneGain = c.createGain(); this.droneGain.gain.value = 0;
		this.droneFilter = c.createBiquadFilter(); this.droneFilter.type = 'lowpass'; this.droneFilter.frequency.value = 240; this.droneFilter.Q.value = 0.7;
		const lfo = c.createOscillator(), lfoG = c.createGain();
		lfo.frequency.value = 0.07; lfoG.gain.value = 90; lfo.connect( lfoG ).connect( this.droneFilter.frequency ); lfo.start();
		this.droneFilter.connect( this.droneGain );
		this.droneGain.connect( this.master );
		const send = c.createGain(); send.gain.value = 0.35; this.droneGain.connect( send ).connect( this.verb );

		this.voices = [];
		[ 36.71, 73.42, 110.0, 174.61 ].forEach( ( f, i ) => {

			for ( const det of [ - 6, 5 ] ) {

				const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det + i;
				const g = c.createGain(); g.gain.value = i === 0 ? 0.32 : 0.2;
				o.connect( g ).connect( this.droneFilter ); o.start();
				this.voices.push( { o, i } );

			}

		} );

	}

	setLevels( rain, drone, bright ) {

		if ( ! this.ctx ) return;
		const t = this.now;
		this.rainGain.gain.setTargetAtTime( rain, t, 0.4 );
		this.droneGain.gain.setTargetAtTime( drone * 0.5, t, 0.6 );
		this.droneFilter.frequency.setTargetAtTime( 200 + bright * 900, t, 0.8 );

	}

	/** 和声切换（各声部滑音） */
	chord( freqs, glide = 3 ) {

		if ( ! this.ctx ) return;
		for ( const v of this.voices ) v.o.frequency.setTargetAtTime( freqs[ v.i ], this.now, glide / 3 );

	}

	thunder( power = 1, delay = 0.3 ) {

		if ( ! this.ctx ) return;
		const c = this.ctx, t = this.now + delay;
		const s = this.src( false ), lp = c.createBiquadFilter(), g = c.createGain();
		lp.type = 'lowpass'; lp.frequency.setValueAtTime( 700 + 600 * power, t ); lp.frequency.exponentialRampToValueAtTime( 90, t + 4.5 );
		g.gain.setValueAtTime( 0, t ); g.gain.linearRampToValueAtTime( 0.95 * power, t + 0.05 );
		g.gain.setTargetAtTime( 0.5 * power, t + 0.3, 0.4 ); g.gain.setTargetAtTime( 0, t + 1.2, 1.4 );
		s.connect( lp ).connect( g ); g.connect( this.master ); g.connect( this.verb );
		s.start( t, Math.random() * 2 ); s.stop( t + 7 );

		const k = this.src( false ), hp = c.createBiquadFilter(), kg = c.createGain();
		hp.type = 'highpass'; hp.frequency.value = 1800;
		kg.gain.setValueAtTime( 0.45 * power, t ); kg.gain.exponentialRampToValueAtTime( 0.001, t + 0.35 );
		k.connect( hp ).connect( kg ).connect( this.master ); k.start( t ); k.stop( t + 0.5 );

	}

	/** 丝线被扯动的拨响 */
	twang( strength = 0.5 ) {

		if ( ! this.ctx ) return;
		const c = this.ctx, t = this.now;
		const base = [ 293.66, 349.23, 440, 523.25, 587.33 ][ ( Math.random() * 5 ) | 0 ];
		for ( const [ m, a ] of [ [ 1, 1 ], [ 2.01, 0.35 ], [ 3.02, 0.12 ] ] ) {

			const o = c.createOscillator(), g = c.createGain();
			o.type = 'triangle'; o.frequency.value = base * m;
			g.gain.setValueAtTime( 0.0001, t ); g.gain.exponentialRampToValueAtTime( 0.09 * strength * a, t + 0.01 );
			g.gain.exponentialRampToValueAtTime( 0.0001, t + 2.2 );
			o.connect( g ); g.connect( this.verb ); g.connect( this.master );
			o.start( t ); o.stop( t + 2.3 );

		}

	}

	snap() {

		if ( ! this.ctx ) return;
		const c = this.ctx, t = this.now;
		const o = c.createOscillator(), g = c.createGain();
		o.type = 'triangle'; o.frequency.setValueAtTime( 2200, t ); o.frequency.exponentialRampToValueAtTime( 260, t + 0.18 );
		g.gain.setValueAtTime( 0.35, t ); g.gain.exponentialRampToValueAtTime( 0.001, t + 0.5 );
		o.connect( g ); g.connect( this.master ); g.connect( this.verb ); o.start( t ); o.stop( t + 0.6 );

		const n = this.src( false ), hp = c.createBiquadFilter(), ng = c.createGain();
		hp.type = 'highpass'; hp.frequency.value = 3500;
		ng.gain.setValueAtTime( 0.5, t ); ng.gain.exponentialRampToValueAtTime( 0.001, t + 0.08 );
		n.connect( hp ).connect( ng ).connect( this.master ); n.start( t ); n.stop( t + 0.1 );

		this.hit( 0.5 );

	}

	/** 低频重击 */
	hit( power = 1 ) {

		if ( ! this.ctx ) return;
		const c = this.ctx, t = this.now;
		const o = c.createOscillator(), g = c.createGain();
		o.frequency.setValueAtTime( 62, t ); o.frequency.exponentialRampToValueAtTime( 28, t + 1.6 );
		g.gain.setValueAtTime( 0.9 * power, t ); g.gain.exponentialRampToValueAtTime( 0.001, t + 2.0 );
		o.connect( g ); g.connect( this.master ); g.connect( this.verb ); o.start( t ); o.stop( t + 2.1 );

	}

	/** 八音盒：尾声旋律 */
	musicBox( notes, at = 0 ) {

		if ( ! this.ctx ) return;
		const c = this.ctx;
		let t = this.now + at;
		for ( const [ f, d ] of notes ) {

			if ( f ) for ( const [ m, a ] of [ [ 1, 1 ], [ 4.0, 0.22 ], [ 6.27, 0.08 ] ] ) {

				const o = c.createOscillator(), g = c.createGain();
				o.type = 'sine'; o.frequency.value = f * m;
				g.gain.setValueAtTime( 0.0001, t ); g.gain.exponentialRampToValueAtTime( 0.12 * a, t + 0.005 );
				g.gain.exponentialRampToValueAtTime( 0.0001, t + 3.2 / m );
				o.connect( g ); g.connect( this.verb ); g.connect( this.master );
				o.start( t ); o.stop( t + 3.3 );

			}

			t += d;

		}

	}

	fadeOut( sec = 4 ) {

		if ( this.ctx ) this.master.gain.setTargetAtTime( 0, this.now, sec / 4 );

	}

	fadeIn() {

		if ( this.ctx ) this.master.gain.setTargetAtTime( 0.95, this.now, 0.8 );

	}

	suspend() { this.ctx?.suspend(); }
	resume() { this.ctx?.resume(); }

}
