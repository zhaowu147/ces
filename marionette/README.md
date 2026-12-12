# 悬丝 · Marionette

three.js（WebGPURenderer + TSL）实时短片，约 82 秒。不支持 WebGPU 的浏览器自动回退 WebGL2。

- 打开页面，点中央金色菱形开演（有声音，建议戴耳机）
- 中段（约 28–54 秒）移动鼠标/手指牵动控制杆，傀儡随之摆动；快速甩动会拨响丝线
- 任意时刻轻点画面，召来一道闪电
- 调试：`?t=45` 直接跳到第 45 秒定格；`?gl` 强制 WebGL2

## 结构
- `src/director.js` 时间轴：镜头、光、表演、声音
- `src/stage.js` 底图 + 深度视差 + 雨幕 + 闪电
- `src/figure.js` 傀儡贴片、着色器骨骼形变、弹簧摆动、倒影
- `src/strings.js` 悬丝与环境丝线（振动、崩断）
- `src/particles.js` 浮尘、火花、地雾
- `src/post.js` 辉光、色差、调色、颗粒、遮幅
- `src/audio.js` Web Audio 实时合成配乐与音效

## 构建
`npm i && npm run build` 生成 `app.js`（已提交，可直接部署）。
