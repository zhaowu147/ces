// 通用工具：图像坐标、插值、时间轴轨道

export const IMG = { w: 1365, h: 768 };
export const ASPECT = IMG.w / IMG.h;

/** 原图像素坐标 → 世界坐标（图像宽 ASPECT、高 1，原点在中心） */
export const px2w = ( x, y ) => [ ( x / IMG.w - 0.5 ) * ASPECT, 0.5 - y / IMG.h ];
export const FLOOR = 0.5 - 668 / IMG.h; // 地面线（原图 y=668）

export const clamp = ( x, a, b ) => Math.min( b, Math.max( a, x ) );
export const lerp = ( a, b, t ) => a + ( b - a ) * t;
export const smooth = ( t ) => { t = clamp( t, 0, 1 ); return t * t * ( 3 - 2 * t ); };
export const sineInOut = ( t ) => 0.5 - 0.5 * Math.cos( Math.PI * clamp( t, 0, 1 ) );
export const expoOut = ( t ) => ( t >= 1 ? 1 : 1 - Math.pow( 2, - 10 * t ) );

/** 帧率无关的阻尼趋近 */
export const damp = ( cur, target, lambda, dt ) => lerp( cur, target, 1 - Math.exp( - lambda * dt ) );

/**
 * 关键帧轨道：keys = [[time, value | number[]], ...]
 * 每段使用 ease 缓动，值可以是数字或等长数组。
 */
export function track( keys, t, ease = sineInOut ) {

	if ( t <= keys[ 0 ][ 0 ] ) return keys[ 0 ][ 1 ];

	for ( let i = 1; i < keys.length; i ++ ) {

		const [ t1, v1 ] = keys[ i ];
		if ( t > t1 ) continue;
		const [ t0, v0 ] = keys[ i - 1 ];
		const k = ease( ( t - t0 ) / ( t1 - t0 ) );
		return Array.isArray( v0 ) ? v0.map( ( v, j ) => lerp( v, v1[ j ], k ) ) : lerp( v0, v1, k );

	}

	return keys[ keys.length - 1 ][ 1 ];

}

/** 闪电亮度包络：一次落雷有两三下明暗抖动 */
export function flashEnvelope( dt, power = 1 ) {

	if ( dt < 0 || dt > 1.6 ) return 0;
	const a = Math.exp( - dt * 9 );
	const b = dt > 0.11 ? Math.exp( - ( dt - 0.11 ) * 7 ) * 0.75 : 0;
	const c = dt > 0.3 ? Math.exp( - ( dt - 0.3 ) * 5 ) * 0.45 : 0;
	return Math.min( 1.4, ( a + b + c ) * power );

}

/** 可复现的伪随机 */
export function rng( seed ) {

	let s = seed >>> 0;
	return () => {

		s = ( s + 0x6D2B79F5 ) >>> 0;
		let t = s;
		t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
		t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	};

}
