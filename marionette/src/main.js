// 入口：渲染器、镜头取景、输入与主循环
import * as THREE from 'three/webgpu';
import { U } from './nodes.js';
import { ASPECT, clamp } from './util.js';
import { createStage } from './stage.js';
import { Figure } from './figure.js';
import { Strings } from './strings.js';
import { createDust, createFog, Sparks } from './particles.js';
import { createPipeline } from './post.js';
import { Score } from './audio.js';
import { Director, DURATION } from './director.js';

const $ = ( s ) => document.querySelector( s );
const gate = $( '#gate' ), replay = $( '#replay' ), ring = $( '#cursor' );
const params = new URLSearchParams( location.search );

async function loadTextures() {

	const loader = new THREE.TextureLoader();
	const urls = [ 'assets/stage.webp', 'assets/figure.webp', 'assets/depth.png' ];
	let done = 0;
	const texs = await Promise.all( urls.map( ( u ) => loader.loadAsync( u ).then( ( t ) => {

		done ++;
		gate.style.setProperty( '--p', done / urls.length );
		return t;

	} ) ) );
	const [ stage, figure, depth ] = texs;
	stage.colorSpace = figure.colorSpace = THREE.SRGBColorSpace;
	for ( const t of texs ) { t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; }
	depth.wrapS = depth.wrapT = stage.wrapS = stage.wrapT = THREE.ClampToEdgeWrapping;
	return { stage, figure, depth };

}

async function main() {

	const renderer = new THREE.WebGPURenderer( { antialias: true, forceWebGL: params.has( 'gl' ) } );
	renderer.setPixelRatio( Math.min( devicePixelRatio, 2 ) );
	renderer.toneMapping = THREE.NeutralToneMapping;
	renderer.toneMappingExposure = 1.0;
	$( '#stage' ).appendChild( renderer.domElement );
	await renderer.init();

	const tex = await loadTextures();

	const scene = new THREE.Scene();
	scene.background = new THREE.Color( 0x000000 );
	const camera = new THREE.OrthographicCamera( - 1, 1, 1, - 1, - 10, 10 );

	const figure = new Figure( tex.figure );
	const strings = new Strings( figure );
	const sparks = new Sparks();
	scene.add( createStage( tex.stage, tex.depth ), figure.refl, figure.group, strings.mesh, createFog(), createDust(), sparks.mesh );

	const score = new Score();
	const director = new Director( { figure, strings, sparks, score } );
	const pipeline = createPipeline( renderer, scene, camera );

	// —— 取景：铺满屏幕；竖屏时保证至少能看到傀儡全身 ——
	let cinemaBar = 0, view = { hw: 1, hh: 1 };
	function resize() {

		const w = innerWidth, h = innerHeight, s = w / h;
		renderer.setSize( w, h );
		U.res.value.set( w * renderer.getPixelRatio(), h * renderer.getPixelRatio() );
		let hw, hh;
		if ( s >= ASPECT ) { hw = ASPECT / 2; hh = hw / s; } else { hh = 0.5; hw = hh * s; }
		if ( hw < 0.5 ) { hw = 0.5; hh = hw / s; }
		view = { hw, hh };
		cinemaBar = Math.max( 0, ( 1 - s / 2.39 ) / 2 );

	}

	addEventListener( 'resize', resize );
	resize();

	function frame( cam, t ) {

		const z = cam.zoom, hw = view.hw / z, hh = view.hh / z;
		const cx = clamp( cam.x, - ASPECT / 2 + hw, ASPECT / 2 - hw );
		const hv = hh * ( 1 - 2 * cinemaBar ); // 遮幅内真正可见的半高
		const cy = hv <= 0.5 ? clamp( cam.y, - 0.5 + hv, 0.5 - hv ) : 0;
		camera.left = cx - hw; camera.right = cx + hw; camera.top = cy + hh; camera.bottom = cy - hh;
		camera.updateProjectionMatrix();
		// 竖屏时超出画面的部分用遮幅盖住；结尾遮幅合拢
		const overflow = hh > 0.5 ? ( hh - 0.5 ) / ( 2 * hh ) : 0;
		const close = clamp( ( t - ( DURATION - 3 ) ) / 3, 0, 1 );
		const bar = Math.max( cinemaBar, overflow );
		U.bar.value = bar + ( 0.5 - bar ) * close * close;

	}

	// —— 输入 ——
	const input = { x: 0, y: 0, down: false, moved: false, speed: 0 };
	let lx = 0, ly = 0, lt = performance.now(), downAt = 0, downPos = [ 0, 0 ];
	addEventListener( 'pointermove', ( e ) => {

		const nx = e.clientX / innerWidth * 2 - 1, ny = - ( e.clientY / innerHeight * 2 - 1 );
		const now = performance.now(), dt = Math.max( 1, now - lt ) / 1000;
		input.speed = Math.max( input.speed, Math.hypot( nx - lx, ny - ly ) / dt );
		input.x = nx; input.y = ny; input.moved = true;
		lx = nx; ly = ny; lt = now;
		ring.style.transform = `translate(${ e.clientX }px, ${ e.clientY }px)`;

	} );
	addEventListener( 'pointerdown', ( e ) => { input.down = true; downAt = performance.now(); downPos = [ e.clientX, e.clientY ]; ring.classList.add( 'down' ); } );
	addEventListener( 'pointerup', ( e ) => {

		input.down = false; ring.classList.remove( 'down' );
		const tap = performance.now() - downAt < 260 && Math.hypot( e.clientX - downPos[ 0 ], e.clientY - downPos[ 1 ] ) < 12;
		if ( tap && state === 'play' ) director.strike();

	} );

	// —— 状态 ——
	let state = 'gate', last = performance.now();
	const fixedT = params.has( 't' ) ? parseFloat( params.get( 't' ) ) : null; // 调试：?t=秒 直接跳到某一刻

	function begin() {

		if ( state === 'play' ) return;
		if ( ! score.ctx ) score.start(); else { score.resume(); score.fadeIn(); }
		director.reset();
		state = 'play';
		document.body.classList.add( 'playing' );
		document.body.classList.remove( 'ended' );

	}

	gate.addEventListener( 'click', ( e ) => { e.stopPropagation(); document.documentElement.requestFullscreen?.().catch( () => {} ); begin(); } );
	replay.addEventListener( 'click', ( e ) => { e.stopPropagation(); begin(); } );
	document.addEventListener( 'visibilitychange', () => { if ( document.hidden ) score.suspend(); else if ( state === 'play' ) score.resume(); } );
	gate.classList.add( 'ready' );

	if ( fixedT !== null ) {

		// 调试模式：快进到指定时间
		director.reset(); state = 'play';
		document.body.classList.add( 'playing' );
		const step = 1 / 30;
		for ( let t = 0; t < fixedT; t += step ) director.update( step, input );

	}

	renderer.setAnimationLoop( () => {

		const now = performance.now();
		const dt = Math.min( 0.05, ( now - last ) / 1000 );
		last = now;
		U.time.value += dt;

		if ( state === 'play' && fixedT === null ) {

			const ended = director.update( dt, input );
			ring.style.opacity = director.engage > 0.05 || ( director.t > 28 && director.t < 54 ) ? 0.85 : 0;
			if ( ended ) { state = 'end'; document.body.classList.add( 'ended' ); document.body.classList.remove( 'playing' ); }

		} else if ( state === 'gate' ) {

			U.exposure.value = 0;

		}

		input.moved = false;
		input.speed *= 0.85;
		frame( director.cam, director.t );
		pipeline.render();

	} );

}

main().catch( ( err ) => {

	console.error( err );
	document.body.classList.add( 'failed' );

} );
