# HOLO-DECK 09

离线手势交互与音频联动 **3D 全息空间操控台**（Tauri 2 + React 19 + Three.js + GLSL + MediaPipe + Rust WASAPI）。

## 核心特性

### 四大内置全息模块 + 通用 3D 模型拆解器
- **01 TERRA-INTEL — 实时地球情报墙**
  - NASA 2K 高清卫星地貌、1px 发光海岸线、动态云层、实时 UTC 晨昏线与夜光城市带。
  - **7 项可自由开关的实时情报图层（`INTEL LAYERS`）**，支持单项切换、`全开` 与 `精简`，避免地图杂乱并自动按需拉取在线接口：
    - `ISS`：国际空间站实时遥测（`api.wheretheiss.at`，断网自动 51.6° 轨道推演）
    - `地震`：USGS 过去 24 小时全球 M2.5+ 地震尖刺与双圈波纹
    - `枢纽`：8 个全球战术城市节点与 3D 测控弧光连线
    - `航班`：OpenSky Network 实时航班追踪（离线降级为 48 条大圆国际干线仿真）
    - `气象台风`：NASA EONET v3 实时气旋与旋转对数螺旋云带（南北半球准确反向自转）
    - `极光`：NOAA SWPC 实时地磁 Kp 指数驱动的南北极绿-青-紫极光帘幕
    - `卫星群`：CelesTrak 站点校时 + 180 颗多壳层星座（LEO 星链 / 极轨气象 / MEO 导航）
- **02 SINGULARITY — 音乐引力黑洞**
  - `35K / 75K / 120K` GPU 开普勒粒子吸积盘 + 单 draw call 螺旋等离子盘 + 永远朝向镜头的卡冈图雅引力透镜双拱 + 体积相对论喷流 + 超新星炸裂重组。
- **03 CORE-09 — 全息能量反应堆**
  - 45+ 独立子网格与棱面全息方舟晶体核心，支持点选零件检视参数与爆炸拆解。
- **04 HELIOS-SYS — 3D 太阳系**
  - J2000.0 真实 UTC 行星历表、沸腾太阳光球、8 大行星、土星卡西尼光环、小行星带/柯伊伯带，`TIME WARP` 时间倍速与行星 C 位特写。
- **05+ 外部 GLB/GLTF 隔空拆解器**
  - 支持直接拖入任意 `.glb` / `.gltf` 模型或放入同级 `extensions/models/` 目录自动识别，一键切换 `HOLO / PBR` 材质。

### 离屏 MediaPipe 6 大隔空手势
- **FIST（握拳）**：磁吸重组锁死
- **PINCH（捏合）**：360° 丝滑旋转 + 电弧反馈
- **PALM（五指张开）**：连续驱动爆炸拆解 / 超新星炸裂
- **SWIPE（凌空横挥）**：扫描切换全息模块
- **POINT（单指指向）**：全息准星悬停 0.5s 自动锁定检视
- **TWO_HAND_ZOOM（双手拉扯）**：无级缩放 `0.45× ~ 3.2×`

（手势模型与 WASM 运行时 100% 本地打包，在独立 Web Worker 后台线程 `320×240` 运行，开摄像头不掉帧。）

### 三源合一音频引擎
- **Windows WASAPI Loopback** 系统音频内录（Rust `rustfft` 实时频谱，切换音频设备自动重连）
- 内置 **124 BPM** 合成器电音引擎 + 麦克风输入
- **12 种** 程序化空间微交互音效

### 快捷键
| 按键 | 功能 |
| :--- | :--- |
| `Space` | 爆炸拆解 / 磁吸重组 |
| `Q` / `E` 或 `1`~`6` | 切换全息模块 |
| `X` | 切换配色（青 / 金 / 赤） |
| `H` | 纯净录屏模式（隐藏 HUD） |
| 鼠标拖拽 / 滚轮 | 旋转与缩放（打开详情卡自动暂停自转） |

## 技术栈
- Frontend: `React 19`, `TypeScript`, `Vite 6`, `Tailwind CSS 4`, `Zustand`, `Three.js 0.172`, custom `GLSL`, `@mediapipe/tasks-vision`
- Desktop: `Tauri 2`, `Rust`, `Windows WASAPI`, `rustfft`
- Testing: `Vitest`

## 开发与构建

```bash
npm install
npm run dev          # 本地开发调试
npm run test         # 运行单元测试
npm run build        # 类型检查 + 前端生产打包
npm run tauri build  # 编译 Windows .exe 与 NSIS 安装包
```

> 预编译好的 Windows 便携版 `HOLO-DECK-09.exe` 与安装版 `HOLO-DECK-09_Setup.exe` 请在仓库的 **Releases** 页面下载。
