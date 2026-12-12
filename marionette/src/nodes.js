// 共享的 TSL 节点工具与全局 uniform
import { Fn, uniform, vec2, float, fract, sin, cos, dot, smoothstep } from 'three/tsl';
import { Vector2 } from 'three/webgpu';

/** 全局 uniform：导演脚本每帧写入，所有着色器共享 */
export const U = {
	time: uniform( 0 ),
	flash: uniform( 0 ), // 闪电亮度
	parallax: uniform( new Vector2() ), // 景深视差（uv 偏移）
	blur: uniform( 0 ), // 背景虚化（mip 级别）
	rain: uniform( 1 ),
	lantern: uniform( 1 ), // 壁灯闪烁
	figExpo: uniform( 1 ),
	figOpacity: uniform( 0 ),
	flutter: uniform( 1 ),
	aL: uniform( 0 ), aR: uniform( 0 ), aH: uniform( 0 ), aLeg: uniform( 0 ),
	stringGlow: uniform( 1 ),
	threadAlpha: uniform( 0 ),
	dust: uniform( 0 ),
	fog: uniform( 1 ),
	// 后期
	exposure: uniform( 0 ),
	whiteout: uniform( 0 ),
	bar: uniform( 0.12 ),
	ca: uniform( 0.6 ),
	bloomMul: uniform( 1 ),
	res: uniform( new Vector2( 1920, 1080 ) ),
};

export const hash21 = Fn( ( [ p ] ) => fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ).mul( 43758.5453 ) ) );

/** 反向 smoothstep：x 从 a 增到 b 时由 1 降到 0（避免 edge0 > edge1 的未定义行为） */
export const fall = ( a, b, x ) => float( 1 ).sub( smoothstep( a, b, x ) );

/** 绕 pivot 旋转二维点 */
export const rot2 = ( p, pivot, a ) => {

	const d = p.sub( pivot );
	const c = cos( a ), s = sin( a );
	return pivot.add( vec2( d.x.mul( c ).sub( d.y.mul( s ) ), d.x.mul( s ).add( d.y.mul( c ) ) ) );

};
