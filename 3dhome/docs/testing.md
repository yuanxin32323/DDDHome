# 测试与验收

编辑模式面向桌面和平板，AI 建模向导遵循同一范围。不做手机编辑布局适配或验收；手机预览和设备控制仍在测试范围内。

手动操作路径见 [编辑工作台手动验收](editor-workbench-manual.md)。自动化检查只覆盖所列路径，不能替代真机验收。

## 按变更影响选择

测试覆盖当前任务影响的行为，不以固定阶段顺序作为前置条件。纯文档变更检查内容、链接和差异即可；未修改运行行为时无需运行应用回归。

| 变更范围 | 对应验证 |
|---|---|
| 纯逻辑、几何、历史记录 | 相关单元测试 |
| 首次体验与示例楼层 | `npm run test:demo`：户型几何、模拟读数隔离、首次引导、本地场景、区域读数、另建示例楼层及保存重载，使用独立内存 SQLite 和 Chromium |
| 存储、楼层保存、冲突处理 | 相关单元测试、SQLite API 测试及受影响的保存/恢复流程 |
| 编辑、操作或 HA 交互 | 相关单元测试和浏览器用户流程，包括受影响的失败与恢复路径 |
| 布局、响应式或无障碍 | 受影响视口的截图、控件可达性和键盘行为 |
| Three.js 渲染或视图 | canvas 非空、构图正确、交互后正常渲染；覆盖受影响视口 |
| 共享行为或跨模块接口 | 扩大到相关回归；影响广泛时运行完整单元与 E2E 套件 |

环境故障或无关失败单独记录，不阻止独立工作推进。涉及当前改动的失败需要修复或明确报告为未解决，不能因缩小测试范围而隐藏。

## 命令与前置条件

- `npm run test:mounts`：核对家具和设备输入角度、跨零旋转、回显、历史和持久化，并验证台灯与顶装灯双向换型及热水器安装高度的精度。
- `npm run test:heaters`：使用独立 SQLite 与模拟 HA，核对热水器详情、能力位、温度范围和单独启停。房间、合集和灯光预设不得通过同层共享实体操作热水器。插件指令格式另由 `npm run test:ingress` 覆盖。

- `npm run test:kitchen`：蒸烤箱、洗碗机、吊柜的检索、放置、尺寸、离地高度和重载；使用模拟 HA 核验七项绑定、读数更新、断线恢复、复制隔离、洗碗机电源与原有只读指示灯。
- `npm run test:purifier`：空气净化器贴地拖动、缩放、旧模型高度恢复、撤销和保存重载；检查贴顶和贴地边界。
- `npm run test:relay`：模拟 HA，验证灯具绑定 switch、开关回读、指令失败回退、共享回路、混合合集与场景去重。包含手机预览触摸开关，不涉及手机编辑。

- `npm run test:zone-alarms` 使用模拟 HA、独立 SQLite 与 Chromium 验证区域安防：多源触发及解除、设备移动、手动指定优先、断线与恢复。普通区域归属和安防判定单测包含在 `npm run test:draw`。

- `npm run test:weather-ui` 运行 `scripts/test-weather.mjs`（共 9 个测试，保留原 7 个场景并扩充官方物理移植单测与官方图标/风/日夜浏览器测试），覆盖「仅环境分类右侧天气卡 + 卡片内官方物理/绘制背景动画 + 官方 Meteocons 图标」与现有 API/弹窗契约：
  - 纯 Node 单测（直接 import `js/weather-physics.js`、`weather-model.js`、`weather-icons.js`）：移植上游 `weather-scene.test.ts` 关键断言（`effectsFor` 白天太阳/夜间星空及固定效果表、`windDrift` m/s/km·h⁻¹/mph 换算与 ±400 上限及非法输入 0、`seededRandom` 可复现、`twinkle` 0.25–0.85、粒子数量按 400px 卡宽缩放且云/雾固定数、雨滴重力加速至终端速度并随风偏移/溅落/小水滴单次反弹后移除/寿命到期清除、冰雹两次弹跳横向踢出后回收、雪花循环与左右风 wrap、云雾随风 wrap、gusts 风向与风速增益、太阳自转、闪电触发/闪白衰减/电弧寿命与无闪电不触发），以及 QWeather→官方 weather state 映射（晴/多云/阴/普通雨/暴雨/雷暴两类/雨夹雪/冰雹/纯雪/雾/风两类）、`validTime` 对当日 `astro` 日出日落的日夜判断（含无 astro 夜间码回退）、官方 Meteocons 文件名映射（含 compact `raindrop/raindrops`）、内嵌 `fill` SMIL 与 `svg-static` 差异与 `idPrefix` 命名空间隔离。
  - 浏览器 Playwright 交互（模拟 `/api/weather`、隔离内存 SQLite、随机回环端口）：验证主图标为内嵌 Meteocons `fill` SVG（`viewBox 0 0 128 128`、真实 `<animate>`/`<animateTransform>` SMIL 节点、`getCurrentTime()` 前进且 `animationsPaused()===false`）、横条与弹窗小图标全部为无 SMIL 的 `svg-static`、零 `<img>` 外链 SVG 请求；切照明/隐藏时 SMIL 暂停且 `getCurrentTime()` 冻结、回环境恢复，全程零天气 API 增量请求；`current.wind.speed` 经 `windDrift` 进入 `bgAnimation.scene.wind`（含强风 400 px/s 封顶与仅风变原地更新）；晴日白天太阳柔光场景与 `clear-day` 图标、晴夜 `validTime`/astro 判夜后星空与 `clear-night`、多云夜 4 云+星空与 `partly-cloudy-night`、冰雹 `hail` 粒子、暴雨 `pouring`（90/400px 宽缩放雨与终端速度 950）大于普通 `rainy`、`snowy-rainy` 雨雪同场景、`windy`/`windy-exceptional` 阵风粒子与图标 `wind`/`wind-alert`；以及原有背景动画专项（六类像素 hash 两两不同且随时间变化、持久单 canvas 不被 `replaceChildren` 重建、`pendingRafs ≤1`、天气预报弹窗 `#weather-dialog` 打开像素冻结停帧/关闭恢复单循环、快速分类往返 `startCount` 精确增量、`document.hidden` 停启、reduced-motion 下背景 `running=false` 且像素/`frameCount` 静止且 SMIL 暂停静止、DPR=2 backing 与 resize）。
  - 分类显隐与契约保持原覆盖：静态断言无 `weather-scene.js`、`weather.js` 无 `--weather-deck-top`/rAF/场景引用、`weather-physics.js` 无 DOM 引用、`daylight.js` SHA-256 与原文一致、根目录与 `3dhome/` `THIRD_PARTY_NOTICES.md` 逐字节一致且含 Patrick Kissling/Bas Milius MIT 版权、未新增 Meteocons npm 依赖。Playwright 逐一验证照明、设备、安防、场景栏打开、编辑态、家庭屏隐藏不占布局，切回环境不重复请求；右半区与设备卡/顶部控件/底部导航无重叠；无配置引导、密钥脱敏、点击 7 天预报弹窗、预报不覆盖当前、无 AQI、场景与日照完全不受影响、多视口（1492×1440、390×844、768×1024、1024×768、1440×900 及 DPR=2）与错误态显示，全程 `pageerror` 与外网请求均为空。

- `npm run test:metrics` 覆盖专用设备读数、燃气二元报警优先级与单位校验、跨月账单、图标和净水器主电源隔离。`npm run test:cards` 同时验证角色共享与转移、撤销重做、无主电源时的独立加热和冲洗、拒绝重试、断线恢复、摄像头快照恢复，以及复制设备或楼层后保存重载不再控制原设备。均使用虚构实体，不代表真实 HA 硬件验收。

- `node --test scripts/test-shared-bindings.mjs`：隔离 SQLite 与模拟 HA，覆盖同层共享、转移、冻结、复制、撤销重做、持久化、逐模型拾取、标签与批量控制去重、失败回滚、灯带分布与清理。运行 `node scripts/test-shared-bindings.mjs --screenshots` 可输出 `tmp/shared-lights/` 对照图。

日常编辑与控制可运行 `npm run test:workflows`。它用随机本机端口、临时 SQLite 和隔离 Chromium 检查非法尺寸、新建无外墙楼层、闭合墙线、家具旋转与撤销重做、添加灯具、取消清空、保存后确认浏览器存储为空、刷新后从 SQLite 恢复。随后验证打开详情不会误开灯、快捷调光、切换楼层和传感器标签避让。此流程不会连接真实 HA。

展示态卡片、旋转与合集动画均有专项，采用隔离浏览器和合成布局。以下命令不接触真实 HA。测量逐帧位移时建议单独运行，避免其他 WebGL 测试争用 GPU。

- `npm run test:cards` 检查设备栏和详情卡的切换、八种设备类型及四种智能家具的控制、触摸穿透和编辑隔离。用模拟 HA 核对 RGB/RGBW/RGBWW、HS/XY、灯效、温控上下限、风扇档位、百叶开度等指令及离线/拒绝回退；另验卷帘垂直升降、四款电器的专属卡片与开关指令、净化器风量。用 `node scripts/test-device-cards.mjs --screenshots` 或 `node scripts/test-light-card.mjs --screenshots` 另存截图；前者可加 `--viewport=844` 单独测试横屏手机控制。
- `node scripts/test-touch-controls.mjs` 检查触摸和触控笔的兼容点击去重。`node --test scripts/test-device-press.mjs` 用模拟 HA 核对设备标签每次轻点只发一条指令，长按、拖动、取消和多指不误切电源，并检查失败回滚和未绑定设备的本地控制。
- `node --test scripts/test-smart-labels.mjs` 使用独立内存 SQLite、未绑定的合成灯具和 Chromium 模拟 iPad Air 横竖屏（1180×820、820×1180）。检查缩放时图标、短名和完整状态的切换，以及密集投影下的点按范围至少 48 × 48 像素、互不重叠、中心及边缘可命中。临时聚合展开不切换电源，长按展开的单灯只打开对应详情；另核对轻点开关、切换样式和分类后清除临时聚合、模拟窗帘微标打开控制卡。示例户型和聚合前后截图写入系统临时目录。模拟触摸不能替代真机 Safari。
- `node --test scripts/test-room-deck.mjs` 检查宽屏手动收展时户型同步移动、快速反向、分区及偏好恢复；竖屏和窄屏检查全屏模糊遮罩、列表滚动、固定关闭按钮、区域控制返回及转屏后恢复侧栏偏好。验证卡片轻点开关、长按或 Shift+Enter 打开详情，滚动取消长按。可用 `UI_REGRESSION_SCREENSHOTS` 指定截图目录。
- `node --test scripts/test-environment-deck.mjs`（已纳入 `npm run test:cards`）用隔离的 SQLite 布局验证无传感器时空调和地暖的环境栏、标签、详情与计数，空栏收起、窄屏预览入口，从电器目录添加恒温器、手动改分类并保存重载；另覆盖净水器/空气净化器/新风换气旧 `layerId: devices` 模型归入环境、新放置默认 `env`、区域分组成卡、合集不拆散不重复计数、滤芯与风扇详情控制、无批量改写存档及手动改分类持久化。桌面与手机预览另用真实鼠标/触摸点击净水器标签和房间卡打开详情，实际点击新旧换气扇卡片并验证控制，点击空气质量后在动画连续帧断言风扇中心与 SVG 容器边界。
- `node --test scripts/test-zone-bindings.mjs` 用模拟 HA 和隔离 SQLite 检查区域温湿度、PM2.5、CO₂ 和地暖的实体筛选、绑定、历史、保存重载与离线解绑；验证桌面和窄屏的区域读数只读且不覆盖地面，检查手动来源失效、地暖待机和安防报警。截图写入系统临时目录。
- `node --test --test-concurrency=1 scripts/test-appliance-motion.mjs scripts/test-floor-heating.mjs scripts/test-power-feedback.mjs` 检查 3D 空调和风扇的运行、待机、离线恢复、减少动效和拾取，排气扇与净化器的气流方向、风量和启停，地暖区域去重、局部暖光和资源释放，以及电源来源的只读指示、撤销、保存重载与复制。使用模拟 HA 和隔离 SQLite。
- `node --test scripts/test-binding-highlight.mjs` 用隔离 SQLite 检查预览底栏「设备」中的绑定筛选、帘片同步、拾取和编辑／全楼隔离。对比 WebGL 像素，验证静态黄色高亮覆盖窗帘、卷帘、风扇、吸顶灯、浴霸、空气净化器、换气扇和智能插座的可见表面且不超出轮廓，点选时不重复叠加，状态不变时不触发额外重绘。桌面 3D、平面与窄屏预览截图保存在系统临时目录。
- `node --test scripts/test-floor-deck-motion.mjs` 使用三个中心不同的合成楼层，逐帧检查楼板的上下滑动和水平偏移、灯光跟随、楼层名称与卡片同步淡入淡出。覆盖过渡期禁用、快速反向及连续跨层、空层、保持收起、减少动态效果，以及切层后的灯光和同 ID 窗帘控制。
- `node --test scripts/test-scene-deck.mjs` 检查场景栏与设备栏的互斥、模型同步移动和收展过渡。使用隔离布局与模拟 HA 核对场景执行及不同楼层的请求状态隔离。
- `node --test --test-concurrency=1 scripts/test-all-floor-motion.mjs scripts/test-view-motion.mjs` 在桌面、平板和手机预览逐帧检查 All 进出、3D 与平面往返、半途反向、提前切平面、标签及设备栏过渡、相机恢复和减少动态效果。
- `node --test --test-concurrency=1 scripts/test-quick-draw.mjs scripts/test-wall-openings.mjs scripts/test-plan-underlay.mjs` 用桌面和平板横竖屏检查点选与拖画、矩形、取消与撤销、选墙加门窗及底图两点标定与描墙。
- `node --test --test-concurrency=1 scripts/test-draw-toolbar.mjs scripts/test-draw-constraints.mjs scripts/test-quick-draw.mjs scripts/test-editor-snap-ui.mjs scripts/test-zone-boundary.mjs` 检查工具栏、横竖吸附、预览和落点一致、区域交点收口与边界拖动、固定墙厚、家具与门窗定位。覆盖桌面与平板横竖屏，使用隔离 SQLite。
- `node --test scripts/test-opening-appearance.mjs` 检查桌面和平板上门窗与实墙的平面对比度、点选和视图切换，保存编辑、预览及全楼层截图到临时目录。配合 `--flow=openingdimensions` 核对改尺寸和拆墙后的 3D 描边。
- `npm run test:draw` 包含底板轮廓和三角面面积回归。`node --test scripts/test-floor-outline-ui.mjs` 用隔离 SQLite 和阶梯凹角户型检查平面、3D、全楼层及重载后的漏铺、越界和面积，核对保存前后的墙体 ID 与端点；截图写入系统临时目录。
- `node --test scripts/test-preview-pivot.mjs` 检查偏心户型平移后旋转、缩放、侧栏和卡片开合、转屏、聚焦返回及切层，比较中轴和轴脚的屏幕坐标。
- `node scripts/test-browser-e2e.mjs --flow=rightdrag` 验证编辑主画布 3D 右拖中轴、旋转、缩放、平面往返、适应画布、编辑／预览独立偏移、绘图草稿与原地右击取消。
- `node --test scripts/test-editor-navigation.mjs` 使用独立的内存 SQLite，检查桌面和平板顶部文字按钮与命中、本层常用对象、楼层改名与撤销重做、列表删除本层和其他楼层、取消和冻结保护、保存反馈及刷新恢复。
- `node --test --test-concurrency=1 scripts/test-editor-floor-devices.mjs scripts/test-collection-locate.mjs` 验证右栏本层设备、搜索与跨层隔离、属性与图层限制，以及平面和 3D 中两处定位框的锚点、替换、自动消失和减少动态效果。定位不改变选择、相机或历史。桌面和平板横竖屏截图写入系统临时目录。
- `node --test scripts/test-preview-palette.mjs` 检查右栏「属性／全屋调色」切换、选墙高亮恢复、透明度、重置、撤销重做、顶部 3D 预览位置、键盘顺序、默认折叠及 SQLite 偏好、自动保存和重载；桌面另检查多楼层及未设置调色时的默认值。
- `node --test scripts/test-light-occlusion.mjs` 在隔离户型中采样开关灯前后的地面亮度，比较有墙与无墙的同侧和邻室，检查移动灯具及切出门洞后遮光更新。平面和 3D 对照截图保存在系统临时目录。多灯和夜景回归用 `node scripts/test-browser-e2e.mjs --flow=unlimitedlights,night`。
- `node --test scripts/test-freeze-layers.mjs` 检查顶部唯一的「图层」入口、六行独立显示与冻结、墙体和门窗描边分离、解冻保留隐藏状态，切层计数、选中清理、历史保护及预览隔离。
- `node --test scripts/test-editor-lightweight.mjs` 使用隔离示例的 46 个设备检查平面和 3D 主画布标注、热区和图层恢复，验证底部切层、竖屏收起面板后连续添加、投影稳定、工具避让和无模型设备。
- `node --test scripts/test-catalog-groups.mjs` 检查编辑态四类目录的分组平铺、画布净宽、缩略图懒加载、旧款搜索无结果、键盘聚焦、模型点选与拖放、撤销重做和 SQLite 重载。桌面和平板截图保存到系统临时目录。
- `node --test scripts/test-legacy-models.mjs` 检查历史型号到同组白模的映射、设备安装范围、v5 户型属性回显，以及隔离 SQLite 保存重载保留原有编号、变换和绑定。
- `node --test scripts/test-white-models.mjs` 检查 81 款基础白模的分组、几何、安装高度、玻璃投影、缓存与发光材质隔离。桌面逐件放置，平板抽测四类共 26 件，验证搜索结果与缩略图、撤销重做、切换电器模型时的安装高度、旧款和原木款混合保存重载、窗帘开合、卷帘升降及风扇转动。使用内存 SQLite 与本地模拟控制，不连接真实 HA。
- `node --test scripts/test-area-recognition.mjs` 检查 AI 标注与闭合墙线的匹配、共墙、歧义边界和设备归属。
- `node --test scripts/test-areas.mjs` 检查待确认区域补画、设备手动与自动归属、整层复制、独立填色与透明度、重置和撤销、安防报警优先及解除恢复、SQLite 重载与全楼层显示。
- `node --test --test-concurrency=1 scripts/test-ceiling-leaders.mjs scripts/test-label-selection.mjs scripts/test-light-editor.mjs scripts/test-label-height.mjs scripts/test-compact-labels.mjs scripts/test-label-avoidance.mjs` 使用隔离 SQLite 和合成设备，检查 3D 编辑和预览中设备、智能家具及合集跟随层高，引线指向真实位置，低层高时让开壁挂空调；验证整张标签优先于墙和选中框、平面名称点选、图层冻结、绘制、自定义高度、撤销和保存重载、灯泡图标拖动和地面落点。逐帧验证预览「折线引标」的单一圆点、避让和回位、合集开合以及减少动态效果。截图写入系统临时目录。
- `node --test scripts/test-collection-motion.mjs` 逐帧检查旋转和平移时合集主标签与批量按钮紧跟户型、仅子标签缓动，同时检查转屏、反向开合、减少动态效果及空闲渲染。结果写入 `UI_REGRESSION_SCREENSHOTS` 指定的目录，默认 `docs/verification/collection-motion-2026-12-18/`。另用 `node scripts/test-browser-e2e.mjs --flow=stablelabels,collapse,editorswitch` 检查成员相对位置、引导线与开合。
- `node --test scripts/test-collection-layout.mjs scripts/test-collection-leaders.mjs` 检查密集合集中子标签的布局和引线交叉。浏览器使用「02 图标双行」和 5、12 台合成设备，核对展开、旋转停稳后的引线两端、标签重叠和控件避让，截图写入系统临时目录。

从项目根目录运行；依赖安装见 [README](../README.md)。所有测试使用 Node.js 24+，无需 Python。浏览器工具使用 Playwright Chromium，缺少浏览器时可运行 `npx playwright install chromium`。

| 命令 | 范围及副作用 |
|---|---|
| `npm test` | Node.js 逻辑、存储、几何、楼层、历史、结构、预览触屏与 HA 检查，包含 SQLite、服务端安全、AI 几何和模拟 API 回归；只用内存或临时数据库 |
| `npm run test:ai` | 墙线修复、墙厚估算、几何校验、家具朝向与占地、单件锁定、保存并发/恢复、墙长双向覆盖和原始/校正朝向评分、分层任务模拟网关，不调用真实 AI |
| `npm run test:weather` | 和风天气后端：设置校验与密钥掩码、API 主机白名单（HTTPS `*.qweatherapi.com`）、聚合字段过滤与敌意载荷中和、上游失败保留旧数据、启动轮自动刷新（未配置/禁用静默、与手动刷新单轮去重、失败后可手动恢复）、认证/family 只读/Ingress 边界与静态白名单；全部通过注入的模拟网关完成，不请求真实和风服务 |
| `npm run test:ai:e2e` | 隔离 Node 服务 + 模拟 AI；图片/PDF 原图裁切、整页回退，桌面和平板的分层识别、跳过家具、仅结构、日志、缩放标定、预览校正、断网重试、刷新恢复、浏览器存储为空与原子新增楼层；桌面额外核对柜门箭头、换模型、手动锁定及正式楼层翻转/校正/撤销 |
| `npm run test:collections` | 模拟 HA 的合集预览控制：点画布合集开左侧群控卡、设备栏无合集列表、成员卡切换、键盘/触摸、混合灯组亮度与原生颜色指令、风量、窗帘、温控、只读成员、离线与部分失败；手机只检查预览，不进入编辑 |
| `npm run test:collection-editor` | 隔离 SQLite 的桌面、平板模拟触摸：先减后加、搜索与房间筛选、归属转移确认、画布点选和框选、标签拖动回中、切层取消、单步撤销及保存重载。定位专项逐帧核对相机、选择和历史不变，检查标签／图标亮框、重复定位、超时消失及减少动态效果。截图写入系统临时目录 |
| `npm run ai:fixtures` | 生成完全虚构的户型图片、PDF 和评分参考，不调用 AI；真实评估命令见 [AI 建模](ai-modeling.md) |
| `npm run test:logic`、`npm run test:devices`、`npm run test:editor`、`npm run test:layout`、`npm run test:draw`、`npm run test:floors`、`npm run test:structure` | 分别运行相应命名脚本 |
| `node scripts/test-sqlite-api.mjs` | SQLite API 单测，使用临时数据库验证 v5 读写、冲突、损坏恢复及旧格式拒绝，不读取业务数据 |
| `npm run test:e2e` | 每个浏览器上下文独立启动随机本机端口的 Node 服务和内存 SQLite；不写业务数据，HA 使用模拟通信 |
| `git diff --check` | 检查已跟踪改动的空白错误；新增未跟踪文档另行检查 |

E2E 无需预先启动 28256 业务服务。设置 `LIGHTING_SCREENSHOT` 时会向指定路径写截图，使用不会覆盖既有成果的输出路径。

触屏编辑专项运行 `node scripts/test-browser-e2e.mjs --flow=touch`，覆盖 768×1024、1024×768、1280×800 触摸模拟及桌面鼠标，包含中心添加、拖动、多指取消、墙线事务、门窗、搜索绑定和保存刷新。测试使用临时布局和模拟 HA，截图写入系统临时目录。浏览器模拟不替代真实平板的多指、系统软键盘和 Safari 验收。

目录实时更新可单独运行 `node scripts/test-browser-e2e.mjs --flow=catalogstate`，也包含在 `touch` 中。它在按下添加、名称及拖动目标后注入 HA 状态事件，再松手，检查节点与落点保留、使用最新实体名称、只创建一件；实体消失或已被放置时应取消新增。

手势与楼层边界专项运行 `node scripts/test-browser-e2e.mjs --flow=floorgesture`，覆盖拖动过程中切层、切到 All、新建楼层、退出编辑和保存，以及未完成绘制的清理。两项专项均包含在完整 E2E 中。

该专项也验证从 All 进入编辑后立即添加家具或设备，楼层收尾不得覆盖新增对象及历史。可使用 `--flow=alleditentry` 单独运行。浏览器 `waitForFunction` 的轮询谓词必须同步返回布尔值；动态模块先通过 `evaluate` 导入，再建立同步检测函数，避免 Promise 被误判为条件已经满足。视图与楼层动画分别检查其实际完成状态，不以固定延迟代替。

层高专项运行 `node scripts/test-browser-e2e.mjs --flow=floorheight`，从新版右侧楼层属性进入，覆盖桌面、平板横竖屏的冻结墙体时修改层高、降低层高时适配窗户、冻结门窗保护、历史、默认墙高、保存刷新及视口收缩。旧层高模态辅助函数只供历史测试参考。

`node --test --test-concurrency=1 scripts/test-editor-navigation.mjs scripts/test-select-before-drag.mjs scripts/test-wall-openings.mjs` 分别检查两处楼层改名与保存、鼠标和触屏先选中再移动、3D 斜墙窗户的平移与高度限制、取消和保存重载。区域贴地文字的布局、选择和显隐用 `node --test --test-concurrency=1 scripts/test-areas.mjs scripts/test-freeze-layers.mjs` 和 `--flow=selectionui` 检查。

平板工作区专项运行 `node scripts/test-browser-e2e.mjs --flow=tabletui`，覆盖新版导航、常驻历史、目录搜索与缩略图、自动属性栏、横竖屏保留草稿、模拟键盘视口、区域闭合/撤点、HA 更新时的输入草稿、无效输入恢复、编辑控制隔离、服务端保存反馈和导出。门窗尺寸专项 `--flow=openingdimensions` 覆盖宽高/窗台约束、历史、保存刷新，以及拆墙后的所属墙体迁移。

预览界面专项运行 `node scripts/test-browser-e2e.mjs --flow=previewui`，覆盖桌面、平板横竖屏及 390/360 像素手机预览。核对底栏顺序（照明、设备、环境、安防、场景、编辑）、六项等宽、触控区至少 44 × 44 像素及读屏名称。检查场景栏开合，核对 10 款标签预览、「11 智能微标」首项及默认选中、键盘和触摸选款、新旧样式刷新保留、隐藏后重显、Esc 收起和视图隔离。验证单灯、合集和展开成员标签，长按灯光标签、隐藏标注后长按宽屏设备卡均只打开详情，检查本地开关和薄荷绿开启状态。确认编辑态设备列表及标签溢出入口不会出现。

该专项还通过 WebGL 角落像素透明度及 CSS 验证预览与编辑共用 3D 斜网格、平面正网格和背景渐变。桌面和平板另验证设置入口和反复进入/退出编辑后控件归位；对比模型变换与全视口 canvas 尺寸，确保界面导航不改户型。截图写入系统临时目录，检查结束关闭独立浏览器上下文；不测试手机编辑或真实 HA。`--flow=night` 另比较两种模式的墙体、墙顶、底板、楼板投影和灯光参数，验证昼夜及开关灯效果。

全楼层专项运行 `node scripts/test-browser-e2e.mjs --flow=allpreview`，覆盖桌面和手机横竖屏。检查旋转时引线跟随楼板且不误切层，点击楼层模型可直达单层，不自动打开设备卡。核对底栏「场景」按层汇总、点击引线旁的名称仅显示该层场景且保持 All、场景按配置顺序分两列排列。另验证「设备」计入窗帘、四个设备分类下标签保持隐藏、跨层同 ID 灯光与模拟 HA 反馈互不干扰、切层时灯光连续且不改写楼层快照。可用 `UI_REGRESSION_SCREENSHOTS` 指定截图目录。

完整 E2E 还包含 `--flow=reliability,touchorder,selectionui` 三项回归：保存失败与重试、HA 草稿及历史恢复、修改设备类型时解除不兼容绑定、切入编辑后禁止异步控制重试；长楼层列表原生滚动与独立排序手柄、场景排序的取消/双指清理；模型、区域、设备与合集之间的选择隔离及实际拖动/删除。布局存储单测使用短时模拟请求验证 PUT 的超时策略和保存队列恢复。

设备合集与选择专项使用 `node scripts/test-browser-e2e.mjs --flow=selectionui,collectionui`。它使用隔离布局验证左栏默认打开本层合集、「查找设备」搜索与返回、属性返回列表、预览分类、场景控制点列表不显示合集创建、鼠标与模拟触摸选中合集、属性及历史联动，以及标签默认冻结和设备类别独立限制；截图写入系统临时目录。该专项不替代其他工作台流程或真实平板验收。

楼层菜单和合集开合使用 `node scripts/test-browser-e2e.mjs --flow=editorswitch,touchorder`。前者在五层隔离户型中验证顶栏按钮尺寸、下拉间隔、目录遮挡与键盘排序，以及平面与 3D 下同位置再次点击、快速开合、跨合集切换、切层和模式切换。展开时检查仅当前合集和成员标注可见，收起时恢复其他设备、智能家具和合集，快速切换不留旧引线。检查「图层」内切换辅助标注不解锁标签、不收起已展开的合集，成员实际可见、收起无残留且不修改设备、历史或调用 HA。后者覆盖长列表滚动、手柄排序与手势取消。`editorswitch` 新截图写入系统临时目录，历史截图见 `docs/verification/editor-switching-2026-12-17/`。

编辑旋转指示器专项使用 `node scripts/test-browser-e2e.mjs --flow=rotationui`，以隔离布局验证家具和设备模型在平面／3D 中的指示器显示、从边角起拖仅旋转、角度同步、撤销重做、手势取消、轻点后双指缩放视角和模式退出，覆盖鼠标与模拟触摸并保存临时截图。它不使用旧坐标轴拾取或真实 HA，不替代真机验收。

缩放控制点专项使用 `node scripts/test-browser-e2e.mjs --flow=resizehandles`，以隔离的小尺寸家具与设备模型验证平面／3D 的移动模式下始终显示八个点、各点命中区域不重叠、四边实际拖动与历史恢复；覆盖鼠标和模拟触摸并保存临时截图。改动选框尺寸或命中区域时，同时回归 `rotationui` 的框内旋转路径。

历史界面截图工具为 `--flow=uivisual`，生成截图画廊及 `metrics.json`。该脚本仍有旧编辑入口和手机编辑配置，不作为当前编辑验收入口；迁移到当前工作台并移除手机编辑场景后再使用。新 AI 专项直接生成桌面和平板截图到 `docs/verification/ai-modeling-*`；截图仍须人工审图，不能仅靠数量宣称视觉验收通过。

设备组织专项可运行 `node scripts/test-browser-e2e.mjs --flow=organizationhistory,organizationcancel,organizationtransfer`，分别覆盖属性/HA 历史、指针取消与触屏、实际 JSON 上传下载和备份恢复。它们也包含在完整 E2E 中；文件操作只针对独立浏览器上下文中的测试布局。新版标签密度检查用 `--flow=devicedisplay`，覆盖三视口、1/12/30/60 标签以及编辑/预览的位置一致性。

## 前端性能与渲染回归

在同一台机器上串行运行，关闭其他 WebGL 测试。使用独立 Chromium、内存 SQLite、默认 46 设备示例，不连接真实 HA。

- `node scripts/benchmark-frontend.mjs before 3`：改动前采样三轮；改动后将 `before` 换为 `after`。原始数据、显卡信息和首轮截图写入 `tmp/frontend-perf/<名称>/`。比较相同场景的中位数，首轮启动单列。可设置环境变量 `BENCH_SAMPLE_MS=12000` 拉长非旋转场景的采样时间，默认 3000 毫秒。定位瓶颈时可加 `--profile`，不要与未打开采样器的耗时直接比较。
- `node --test scripts/test-frame-scheduling.mjs`：检查真实动效续帧、阴影复用与日照刷新、强制绘制像素对照、静止休眠、请求合并和编辑唤醒。合集惯性用 `scripts/test-collection-motion.mjs` 检查，该用例关闭示例的地暖和风扇，保留标签动效。

主线程任务毫秒/秒来自 Chromium 的 TaskDuration，包含脚本与布局等工作，不是整机 CPU 使用率。堆内存是采样前 GC 后的 JS 活跃堆，不含显存、浏览器进程原生内存。帧请求数与 WebGL 绘制次数分开记录；旋转按相同的 120 帧相机轨迹驱动，帧请求数包含测试驱动。正常预览保留气流与地暖动画，「减少动态效果」另列。几何体和纹理是主渲染器跟踪的资源数量，不代表字节。空闲耗时接近计时噪声时，应同时看绘制及回调计数，不能外推为整体加速。

## 入口探测与专项工具

`npm run probe` 对应 `scripts/probe-entry.mjs`，需要先启动目标服务，默认地址为 `http://127.0.0.1:28256/`，可用 `PORT` 或优先级更高的 `BASE_URL` 指定。它只检查入口结构并将截图和日志写入 `SCRATCH` 或默认临时目录，不代表完整用户流程通过。

`scripts/probe-layout-load.mjs`、`scripts/probe-new-floor.mjs` 和 `scripts/probe-draw-tools.mjs` 均使用独立的内存 SQLite 与随机回环端口，不依赖 28256 业务服务。

恢复方式见 [布局恢复](layout-recovery.md)。

## HA 测试边界

合集「全开／全关」专项使用完全虚构的灯、窗帘、风扇和传感器，确认按钮不会触发展开/收起、执行中禁止重入、离线和只读成员跳过、失败成员回滚，并且编辑模式不发送控制命令。截图保存在已忽略的 `docs/verification/collection-controls-*`。

默认自动化 HA 测试使用 Fake WebSocket 或等效模拟，不连接真实 HA、不访问公网 HA，也不写入或输出真实凭据。应用首次连接仍由用户填写配置，默认不自动连接。

用户明确要求真实 HA 验证时，按已约定的环境和非破坏性范围执行；已有明确授权不重复询问，只有缺少关键目标或需要扩大操作范围时才确认。模拟通过不代表真实连接通过。此测试隔离要求不扩展为依赖安装或资料检索的联网禁令。

## 验收矩阵

整阶段或发布验收按影响范围覆盖下表；日常任务按前述分级选择，不要求每次全量执行。

| 范围 | 场景 |
|---|---|
| 编辑 | 墙、家具、设备、门、窗、区域的创建与修改 |
| 历史 | 撤销、重做、复合事务、保存后刷新 |
| 视图 | 单层、All、平面、3D 连续切换 |
| 操作 | 设备控制、标签、统计和灯光状态一致 |
| 场景 | 编辑态本层场景管理、单层与 All 场景栏、楼层筛选和请求隔离、场景设备的显式激活与防重复提交；使用模拟 HA |
| HA | pending、部分失败、回滚、断线、重连、实体删除 |
| 存储 | 只读写 SQLite、禁止浏览器存储、写入失败与重试、并发冲突、导入前备份恢复（`--flow=persistence,reliability,hasettings`） |
| 编辑适配 | 桌面 `1280x720` / `1440x900`、平板 `768x1024` / `1024x768`；不测手机编辑 |
| 预览/控制适配 | 按实际变更选择设备；手机范围不受编辑模式约定影响 |
| 无障碍 | 键盘操作、ARIA、焦点可见、reduced-motion |
| 3D | canvas 非空、构图正确、交互后仍正常渲染 |

结构测试验证稳定接口，布局与视觉效果使用行为或渲染证据验证。现有 `check-structure.mjs` 包含固定颜色和 CSS 字符串断言；用户要求改变对应设计时，应在允许修改测试的任务中同步更新断言，不添加无用字符串迎合旧检查，也不删除仍适用的功能验证。

## 发布前验证

运行 `npm test`、`npm run test:security`、`npm run test:ingress` 和对应的用户流程。Ingress 测试用本机前缀代理验证相对 URL、SQLite 和 PDF.js，并用回环 WebSocket 模拟插件登录、事件更新、同名区域隔离、断线重连和指令白名单（`scripts/test-addon.mjs`）；安全测试已包含在默认测试中，也可单独验证 Supervisor 来源限制。记录实际通过、失败及未执行的部分。完整历史 E2E 仍有未迁移的旧导航路径，专项结果不能代表整套通过。

发布包的文件清单、安装和隔离检查见 [开源发布](open-source-release.md)。
