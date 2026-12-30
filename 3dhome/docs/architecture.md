# 代码结构

本文用于定位当前实现，不规定任务顺序或修改边界。模块索引依据当前源码整理；具体调用关系以源码为准。

## 入口与模块

`index.html` 分别加载 `js/main.js` 和 `js/mobile-ui.js`。以下路径均相对于项目根目录。

| 文件 | 职责 |
| --- | --- |
| `js/main.js` | 应用启动、跨模块回调接线、全局 UI 与渲染循环 |
| `js/mobile-ui.js` | 移动面板折叠、工具栏、控件可访问性与可视视口适配 |
| `js/constants.js` / `js/state.js` / `js/utils.js` | 常量、共享状态及 UI 工具 |
| `js/scene.js` / `js/view.js` / `js/daylight.js` | Three.js 场景、平面与 3D 相机、日照 |
| `js/weather.js` / `js/weather-animation.js` / `js/weather-physics.js` / `js/weather-icons.js` / `js/weather-model.js` / `css/weather.css` | 仅预览态「环境」分类右侧显示的 clock-weather-card 天气时钟卡（卡片内 Canvas 官方物理/绘制背景动画 + 内嵌 Meteocons 图标）、和风实况与 7 天预报弹窗、脱敏设置表单；不进入场景 |
| `js/light-balance.js` | 密集点光源的局部柔性压缩、通用渲染强度与统一渐变曲线，不修改设备状态 |
| `js/light-occlusion.js` | 按楼层局部坐标缓存灯具到实墙的方向距离，地板、墙体和模型共用一张纹理数组，只衰减被墙挡住的点光源直射光 |
| `js/entities.js` / `js/furniture.js` | 墙体、家具、楼板几何及家具动画 |
| `js/floor-geometry.js` / `js/furniture-geometry.js` | 编辑器与 AI 预览复用的纯几何；不注册实体、不生成 ID、不操作撤销栈 |
| `js/model-parts.js` | 款式共用的几何构件和模板缓存。按材质合并静态零件；实例共享几何，但独立持有变换和发光材质 |
| `js/white-*.js` / `js/furniture-geometry.js` | 基础白模按用途拆分，复用四种无纹理灰白材质；淋浴房和鱼缸额外使用半透明玻璃。窗帘帘片、卷帘帘布与下杆、落地扇扇叶单独装配以支持动画 |
| `js/ai-entry.js` / `js/ai-wizard.js` / `js/ai-studio.js` | 懒加载侧栏入口、上传与预览向导、分层任务恢复和新增楼层 |
| `js/ai-image.js` / `js/ai-plan-crop.js` | 自动定位图纸、原文件裁切旋转、本地 PDF.js 按区域重绘 |
| `js/ai-plan-canvas.js` / `js/ai-inspector.js` / `js/ai-review.js` | 图纸叠加、问题定位、属性编辑和未匹配家具批量指定 |
| `js/ai-floor-plan.js` / `js/ai-repair.js` / `js/ai-wall-profile.js` / `js/ai-preview.js` | 比例标定、墙线修复与校验、墙厚估算、模型尺寸换算和独立预览 |
| `js/furniture-facing.js` / `js/furniture-orientation.js` / `js/furniture-facing-edit.js` | 正面轴与图示角度、保留占地的朝向推断和墙体相交检查；普通编辑器只在显式操作时转换选中对象，经 `editEntity` 记录历史 |
| `js/ai-api.js` / `server/ai-service.mjs` / `server/ai-geometry.mjs` | 相对路径网关、凭据与异步任务、数据校验和原子追加楼层 |
| `js/furniture-controls.js` / `js/furniture-labels.js` | 模型 HA 控制与绑定后顶部标签；标签使用运行时模型 ID，不生成独立设备记录 |
| `js/binding-highlight.js` | 单层预览的「设备」入口为已绑定的窗帘和设备显示与点选一致的静态黄色高亮，点选时不重复叠加。只给模型可见表面着色，不参与拾取和存档，不持续触发重绘。与开关、在线状态、标签显隐无关，排除未绑定、仅电源指示或无模型的对象 |
| `js/editor.js` / `js/context-menu.js` | 编辑工具、指针选择、变换与上下文菜单 |
| `js/editor-menu.js` / `js/editor-layers.js` | 户型绘制与实体放置分类、编辑图层和选择资格 |
| `js/floor-order.js` / `js/all-floor-devices.js` | 楼层按钮拖动排序、All 预览设备的楼层命名空间及高度投影 |
| `js/floor-callouts.js` | All 预览中投影楼板边缘，绘制 SVG 引线并排列楼层名按钮。点名称查看场景，点模型按实际命中的可见网格识别楼层 |
| `js/draw-geom.js` / `js/xform-snap.js` | 绘制几何与变换吸附计算 |
| `js/undo.js` / `js/edit-history.js` | 撤销重做栈及楼层快照事务 |
| `js/floors.js` / `js/floor-data.js` | 楼层切换、序列化、保存调度及快照提交逻辑 |
| `js/overlays.js` / `js/areas.js` / `js/zones.js` | 编辑与预览共用设备标签、阻尼避让、统一区域面板、区域网格、常态填色与安防联动 |
| `js/zone-bindings.js` / `js/zone-environment-panel.js` / `js/zone-environment.js` / `js/zone-heating.js` | 区域只读 HA 引用校验、属性选择器、环境读数和实际供暖状态。可选的 `zone.environment` 只保存 temperature、humidity、pm25、co2、floorHeating 对应的实体 ID；安防仍独占 `zone.entityId`。手动绑定按项优先，未绑定的项沿用区域自动匹配。|
| `js/device-catalog.js` | 灯光/传感器固定模型目录，独立搜索与滚动记忆，无模型始终排末尾 |
| `js/device-presentation.js` / `js/device-models.js` | 设备可选呈现字段、兼容模型与安装约束，直接从 devices 记录生成内置几何 |
| `js/device-runtime.js` / `js/device-placeholders.js` | 设备与智能家具的逐模型运行时映射及仅编辑显示的圆形设备标记 |
| `js/entity-bindings.js` / `js/light-distribution.js` | 本层共享绑定、跨类型转移与撤销；线性灯光采样与回收 |
| `js/plan-device-layout.js` / `css/plan-device-layout.css` | 平面编辑的共用占位投影、模型屏幕边界和短名称布局，选中优先、稳定避让及空间不足时收起文字 |
| `js/device-inspector.js` / `js/device-label-fields.js` | 设备模型、安装与标签属性，家具复用标签控件，字段草稿与历史边界 |
| `js/canvas-layers.js` / `js/canvas-layer-ui.js` / `js/freeze-layers.js` | 编辑顶栏「图层」：按类别显示与冻结、辅助标注密度、会话内按任务自动精简 |
| `js/device-organization.js` / `js/device-organization-history.js` | 预览分类、显式合集与仅捕获编辑字段的事务 |
| `js/device-drag.js` / `js/collection-position.js` | 模型安装面、无模型地面及已选合集标签平面的拖放与取消；合集标签可恢复成员中心，拖放不隐式合并 |
| `js/device-collection-create.js` / `js/collection-canvas.js` / `js/collection-members.js` | 新建与编辑共用的成员草稿、画布点选及平面框选。右栏成员定位框按标注避让后的实际屏幕位置绘制，不操作相机。按最终归属计算转移和解散影响，确认后通过单次设备组织历史事务提交 |
| `js/placement-space.js` / `js/selection-actions.js` | 可见画布区域投射、中心放置及轻量选中操作条 |
| `js/selection-frame.js` / `js/selection-resize.js` | 无坐标轴的虚线选择框、旋转环与实时角度、边角缩放手势及模型/门窗/墙体尺寸约束 |
| `js/entity-picker.js` | 设备、家具、本层场景和区域安防、环境与地暖共享的搜索式 HA 绑定选择器，复用原绑定事务 |
| `js/editor-shell.js` / `js/editor-menu.js` / `css/editor-navigation.css` | 编辑顶栏、工作区导航、楼层管理和多楼层快捷条。重命名按当前楼层 ID 校验，以独立的名称历史更新元数据，不重建场景 |
| `js/editor-favorites.js` | 宽屏编辑左栏的本层常用对象，复用实体选中和图层保护，不新增存档或缩略图渲染器 |
| `js/editor-workbench.js` / `css/editor-workbench.css` / `css/spatial-view.css` | 右侧素材库与共用右栏「属性／本层设备／本层场景／全屋调色」与顶部小预览、居中设置及响应式布局 |
| `js/editor-floor-devices.js` / `js/editor-device-locate.js` | 从 `currentDeviceRecords()` 读取本层已放置的设备与智能家具。与合集共用临时定位框，跟随实际标签或图标，缺少标注时回退到模型投影 |
| `js/ui-presentation.js` / `css/ui-proposal-theme.css` | 基础界面、控件位置和实时楼层与设备摘要 |
| `js/room-power.js` | 单层预览按区域 ID 和当前分类批量控制，沿用设备和智能家具的权限、能力判断和失败回滚 |
| `js/room-deck.js` / `css/room-deck.css` / `css/spatial-view.css` | 单层 3D 预览的设备栏、标注显隐和偏轴取景；手动收展与户型同步，切层时卡片淡入淡出。设备、合集及展开成员标签使用 1px 细边框和半透明底色。见[夜景与区域控制](spatial-view.md) |
| `js/scene-deck.js` / `js/floor-scene-logic.js` | 右侧双列场景栏、楼层筛选和 HA 场景／脚本执行；与「设备状态」共用请求状态 |
| `js/floor-finish.js` | 按楼板轮廓生成预览底座，单层另生成接触阴影和底座投影；材质透明度同步到底座和投影 |
| `js/model-palette.js` / `js/preview-palette.js` | 右栏「全屋调色」。布局顶层可选字段 `modelPalette` 保存墙体与底板的 HEX 色值和透明度百分比；全楼层共享，未配置时使用默认值。由 `js/scene.js` 同步编辑与预览材质 |
| `js/device-glyphs.js` | 区域卡片、编辑占位和目录的共享线条图标 |
| `js/device-cards.js` / `js/device-card-art.js` / `css/device-cards.css` | 展示态实体详情的原生对话框、状态插图和响应式控制布局。复用已有设备与家具控件，不新建 HA 连接 |
| `js/preview-orbit.js` | 编辑和展示各自保留 3D 平移量，通过投影移动画面和旋转轴，世界空间中轴不变。平面和临时模型聚焦仍使用原相机平移 |
| `js/label-motion.js` / `js/collection-layout.js` | 标签阻尼、目标位置分配与整组避让。动效在现有投影循环中更新，停止后休眠 |
| `js/editor-selection.js` / `js/editor-categories.js` | 统一运行时选择上下文，以及家具与电器的目录分类 |
| `js/editor-preview.js` / `js/editor-surfaces.js` | 平面编辑中的独立 3D 预览，以及跨画布触摸取消 |
| `js/catalog-groups.js` / `js/furniture-catalog.js` | 四个目录共享的分组搜索、直接选款与各分类滚动位置恢复；家具、电器的尺寸和按需缩略图 |
| `js/editor-drafts.js` | 输入草稿和行内错误恢复 |
| `js/touch-controls.js` | 触摸或触控笔在有效松手时转发一次点击，拦截后续兼容点击；鼠标、键盘保留原生点击 |
| `js/device-press.js` | 设备标签和左侧卡片共用短按与 500ms 长按判断。短按只通过 `click` 激活；长按打开详情或手势取消后，拦截本次松手产生的点击 |
| `js/collection-panel.js` / `js/device-list.js` | 编辑态的合集属性、左侧「设备合集」及其「查找设备」入口与独立场景控制点列表 |
| `js/layout-schema.js` | 客户端与服务端共享 v5 格式、对象标识、坐标和字段校验；文件导入要求至少一个楼层 |
| `js/layout-transfer.js` | 全楼层 JSON 导入导出、替换确认与导入前备份恢复 |
| `js/device-state.js` | 设备状态更新、删除及关联视图刷新 |
| `js/devices-panel.js` / `js/ha-client.js` | 设备控制与连接设置 UI、HA WebSocket 协议及状态映射 |
| `js/scenes.js` / `js/home-logic.js` | 灯光预设执行与状态更新、情景与过滤等纯逻辑 |
| `js/floor-scene-tags.js` / `js/floor-scene-icons.js` / `css/floor-scene-tags.css` | 本层场景按区域排列双列图块，选中后行下编辑 |
| `js/defaults.js` / `js/templates.js` | 家具目录及户型模板 |
| `js/demo-home.js` | 虚构的「南风里」户型、家具、设备与本地场景，空库、重置和新增示例楼层共用 |
| `js/plan-4f.js` | 虚构示例公寓；不含个人恢复数据 |
| `js/storage.js` / `server.mjs` / `server/database.mjs` | 通过 Node HTTP 和内置 SQLite 将项目持久化到 `data/home.sqlite`；仅加载 v5 户型 |
| `server/weather-service.mjs` | 和风天气服务端网关：`weather_settings` 表保存 API 主机、密钥、位置与刷新间隔（密钥写-only，读取只报 `hasApiKey`），启动时对已启用且配置完整的服务自动刷新一轮，此后按 `refreshMinutes` 定时刷新并把 current/daily 聚合进内存缓存；密钥仅经 `X-QW-Api-Key` 头发往已配置的 HTTPS `*.qweatherapi.com` 主机，拒绝重定向与超限响应，上游失败时保留最近一次成功数据并给出固定安全提示 |

重构前的单体历史备份已在确认无运行时或测试引用后移除；当前实现以 `js/main.js` 及其导入模块为准，历史版本可通过 Git 查看。

## 协作方式

`main.js` 通过 `registerFloorHooks`、`registerOverlayHooks`、`registerSceneHooks` 和 `registerContextMenuHooks` 等入口连接模块回调。这减少了部分直接导入，但不代表所有模块都形成单向依赖树。

- 编辑操作由 `editor.js` 协调实体、吸附、设备目录、楼层快照及撤销重做。
- 编辑入口依次为户型、AI 建模、家具、电器、灯光、传感器和设备合集；左下为 Home Assistant 和「引导」。顶栏左侧为楼层管理、撤销、重做，中间为图层、平面/3D，右侧为更多（含导入、导出与版本）、保存状态、保存和完成。多楼层快捷条复用楼层顺序和切换逻辑。图层菜单可关闭自动精简；临时的显示策略不写入布局，不改变图层配置、报警、小预览和设备状态。家具与电器、灯光与传感器分别记忆各自目录状态。灯光/传感器目录使用本地模型，不随 HA 连接切成实体列表；绑定在右侧详情完成。
- 「设备合集」每次从左栏打开时只列出本层合集。进入「查找设备」可按名称、房间或实体 ID 查找本层设备与智能家具，点左上角箭头返回合集。从右侧属性返回列表保留筛选、搜索与滚动位置。右栏「本层场景」中的本层场景控制点复用该面板，只列 scene 设备，独立筛选且不显示新建合集。设备和合集的「预览分类」对应 `layerId`，与编辑画布图层无关；修改合集分类会同步成员，单独改设备分类则解除其合集归属。
- 编辑模式只配置：设备、家具、合集和场景的控制入口均隔离，切换模式取消未发送的控制请求，HA 服务调用边界也检查当前模式，避免异步重试越过模式切换。HA 事件仍刷新实时状态，但保留设备名称和安装高度输入草稿；无效输入可行内还原，显式撤销重做同步恢复字段。修改设备类型时，同一历史事务解除不兼容绑定；重新加载后同样禁止控制不兼容的绑定。设置与布局只有收到 SQLite 写入确认才提示成功，不在浏览器中保存副本。
- 右栏「属性」「本层设备」「本层场景」「全屋调色」互斥。属性页未选中时显示楼层属性，选中其他对象会切回属性。「本层设备」的名称按钮复用列表选择逻辑；定位按钮不改变相机、选择、历史或列表位置，冻结但可见的设备仍能定位。切层重置搜索，操作前重新校验当前楼层、记录及图层范围。目录、属性与设置使用独立面板域，预览模式仍沿用单活动面板。桌面和平板的素材库与属性共用同宽右栏，设备合集列表和属性联动例外。计算落点时扣除实际可见面板和楼层条，面板变化仅在对象被遮挡时补偿位置。
- 家具、电器、灯光、传感器目录不设分类下拉框。桌面和平板在右栏中按组展示两至三列缩略图，悬停或键盘聚焦看名称及尺寸；点击具体模型收起目录，在无遮挡画布中心新增一次并选中，也可用鼠标拖到指定位置。右侧自动显示属性，继续添加保留各目录搜索和滚动。家具造型与尺寸沿用 `type` 和 `scale`，设备沿用 `modelId` 和 `scale`。家具及无模型占位投射到地面，有模型设备投射到安装平面；无模型的高度单独保存在设备记录中，不改变布局版本。
- 家具、电器、灯光、传感器目录分别有 15、12、4、4 个分组。`FURNITURE_GROUPS` 定义展示分组，款式的 `key` 选择几何，`group` 保留朝向和控制所需的基础类型。搜索直接展示匹配款，「无模型」控制点排在末尾且不计入款数。家具与前八组电器使用以 `White` 结尾的 `type`；其余四组电器、灯具与传感器使用以 `-white` 结尾的 `modelId`。
- 对开窗帘和卷帘同属「窗帘」，均绑定 `cover`。卷帘固定顶部，按开度垂直收放。洗衣机、烘干机、洗烘分体机为独立静态白模，叠放款整体编辑。电器中的浴霸（顶装）、智能插座（墙装，默认高 0.3 m）绑定 `switch` 或 `input_boolean`；空气净化器（落地）、换气扇（顶装）绑定 `fan`，按实体能力显示风量控制。切换同类电器模型时跟随默认安装高度，保留有效的自定义高度。
- 原始分组、旧造型和原木款 ID 在渲染时映射到同组白模，读取和保存不批量改写旧 ID、变换或绑定。AI 识别仍使用原分组词表。控制、动画和图层按分组识别；浏览器和 SQLite 服务共用 `js/device-presentation.js` 校验设备型号与类型，未知型号不作为别名接受。
- 实体选择使用投影到主画布的薄荷绿虚线包围框，旧三维坐标轴保持分离和禁用。家具角点等比缩放并固定底面中心，边点沿与屏幕拖动方向最接近的模型轴拉伸并固定对侧；结构对象写回长度、厚度、洞口宽高等原有字段，保持门窗与所属墙体的尺寸约束。选框最小为 96×96px，非旋转模式显示四角和四边共八个控制点，使 44px 触控区域彼此分开；没有合法缩放轴的结构边点保持显示但禁用，墙和门底部仍固定，禁用点不穿透触发移动。最小选框仅影响操作界面，不改变物体尺寸或保存数据。框内部拦截穿透，按下和滚轮复用主画布输入路径，后续原生指针事件由画布捕获，保留多指导航；实体射线拾取前优先检查当前框的可见矩形，框内空白、镂空或重叠区域均操作当前实体。旋转继续通过操作条、属性或旋转模式完成。缩放由编辑器统一提交一条实体历史；多指、失焦、切工具/楼层/视图或取消时回滚未提交尺寸，不产生额外历史。
- 平面编辑的右栏顶部「3D 预览」默认折叠，手动收展写入 SQLite 偏好 `editorPreviewExpanded`，不随布局导出。初次创建、切换楼层或点击重置视角时从上方 45° 展示整层；选中、取消选择、移动或修改对象尺寸只更新画面，不改变小窗镜头。手动旋转缩放后保留镜头，面板尺寸变化只更新投影比例。独立 renderer、相机、OrbitControls 复用主场景几何，通过现有循环按需刷新（最多 20fps、DPR 1、无阴影）。共享材质/环境与辅助对象可见性在绘制后恢复；独立 PMREM、位置标记和 GPU 缓存在退出编辑时释放。切到 3D、收起右栏、软键盘弹出或页面隐藏时暂停，不改偏好。`floor-scene-ready` 通知与场景就绪判断避免切层时渲染旧楼层。
- 清空仅删除当前层的墙体、门窗、模型、设备、合集、区域及场景标签，保留楼层身份、层高、顺序与空白楼板范围；使用一条 `floorTransaction` 支持撤销/重做，不触及 HA 设置和其他楼层。“删除本层”经确认后移除楼层及其内容，切到显示顺序中相邻的楼层并自动保存；不支持撤销，仅剩一层、全楼层预览及切层期间禁用。恢复演示布局的实现保留，但不再出现在“更多”菜单中。
- 户型绘制自动进入平面；墙线有完成、闭合、撤点和取消操作，原 3D 视角可恢复。绘制期间非目标标签不拦截指针；第二指进入时取消未提交的编辑手势，保留已确认的墙线，双指只导航。
- 编辑主画布的实体拾取先区分点击与视角拖动：选中框外的未选中模型、墙和门窗只在同一指针完成点击后选中，直接拖动交给视角控制（3D 旋转、平面平移），并保留此前选择。已选中实体才进入变换手势，新添加且自动选中的模型仍可直接调整；网格、平面／触屏辅助拾取、无模型设备及家具图标、3D 灯泡共用此规则。
- 选中操作条直接提供移动、旋转和模型的转 90°，模式按钮互斥高亮；不再使用“更多”展开旧变换工具条。移动模式下拖动框内移动、拖动边角控制点缩放；旋转模式下整个选框（含边角）只响应左右拖动旋转，同一设备模型重新按下及状态刷新保留旋转模式。吸附、正交仅保留户型绘制入口，不约束已有物体的移动、旋转、缩放或属性输入；X/Z 锁定及临时正交快捷操作移除。门窗沿墙及尺寸边界、设备安装高度等几何约束仍生效，旋转复用原实体／设备历史事务。
- 平面编辑的门窗沿墙移动；在 3D 中拖动窗户选框内部时，按下点和当前位置投影到所属墙面。横向位移沿墙约束，竖向位移只调整 `sillHeight`，保持窗宽、窗高和根节点 Y 不变；窗台不能低于地面，窗顶不能高过墙顶。
- 旋转模式为家具、设备模型和墙体显示薄荷绿旋转环、朝向及实时角度；环以世界 Y 轴所在水平面投影到主画布，平面与 3D 共用，角度保留原对象的正负值。指示器仅显示，不接收指针或新增拖动路径，旋转时隐藏并禁用缩放点及其触控区域，切回移动时恢复。轻点后松手恢复镜头控制；双指平移和捏合调整视角，不对模型做旋转或缩放。切回移动、取消选择、退出编辑或所属图层不可编辑时不显示；沿用选框更新和原渲染循环，不写入布局。
- 搜索绑定选择器展示兼容实体名称、ID、状态及本层绑定数量，失效候选禁止确认，离线保留绑定。选择已占用实体需明确共享或转移；转移原子解绑本层所有原模型，不写入冻结或隐藏图层。传感器仍根据 sensor/binary_sensor 主实体显示状态；编辑不发送 HA 控制指令。
- v5 布局仍按模型存储 entityId、尺寸和位置。场景、批量操作及预览按楼层和实体合并，未绑定模型保持独立。灯带沿局部 X 轴分配 1、3、5 或 7 个采样点，共享单条灯带的光强；额外光点全场最多 24 个，不限制普通灯数量。
- 单层 3D 编辑、预览共用两处投影。设备、智能家具和所有合集的标签以当前层高为基准，未设层高时取默认墙高，已开启的自定义高度仍生效。引线指向模型包围盒顶部中心，无模型时指向实际安装点；展开合集按标签基准排布、按真实端点检查交叉。遇到贴近层高的模型、控件或其他标注，标签仅在屏幕上避让，不回写设备坐标或户型。
- 编辑中的区域名称由 `zones.js` 生成淡灰色文字贴图，随区域网格贴地显示，不进入标签避让或射线拾取。`areaNameBox` 根据区域边界定位文字并限制尺寸，忽略历史标注偏移，不回写区域坐标。主画布隐藏区域或标签时同步隐藏文字。
- `js/label-motion.js` 仅对避让偏移做阻尼过渡。转动视角时锚点立即跟随，停稳后平滑移动到新位置；拖动设备和系统要求减少动态效果时直接定位。预览「折线引标」只使用标签自身的折线和圆点，不生成额外引线。普通设备、合集及展开与收起中的成员均按当前显示位置更新折线，圆点保持在投影点上。
- 编辑 3D 使用整张标签作为选择目标，精简标注显示短名，选中或切换完整标注显示状态；合集显示名称、总设备数和开合方向。默认预览智能微标视觉圆盘 32px，按钮仍至少 48px。
- 平面编辑使用独立的名称按钮层，将普通设备和智能家具的完整状态标签替换为 12px、最长 112px 的单行名称。无模型占位保留 48×48px 命中区，名称与占位共用投影；有模型按其屏幕边界布局。名称至少间隔 8px，先右、左、上、下尝试，优先沿用缓存方向，按选中对象优先和稳定 ID 排序，避开图标、设备模型、其它名称及编辑面板；无位置时只隐藏文字。名称可点按和键盘激活，遵守设备标签／名称设置和所属实体图层；合集沿用原成员显示关系，合集控制仍可展开，成员只显示短名称。切回 3D／预览恢复对应样式与投影，不写入布局。名称尺寸仅在内容或字体变化时测量，方向与几何缓存仅存在运行时。
- `floors.js` 使用 `floor-data.js` 处理快照提交，并调用 `storage.js` 持久化；还协调场景实体和相机切换。启动只读 SQLite；仅空库显示示例，加载失败阻止编辑与自动保存。布局 PUT 串行发送，以最近确认的 revision 作为 If-Match；超时（5 秒）释放队列，未确认的修改只在页面内存中。409 后停止写入，提示导出后刷新。
- 导入和恢复通过 `/api/layout/import` 在同一事务中写入布局及替换前快照。HA 连接设置使用 `/api/settings`；首次引导和界面偏好通过 `/api/preferences` 分字段写入，不随户型 JSON 导出。
- 天气前端只请求相对路径 `./api/weather`（GET）、`./api/weather/settings`（PUT）与 `./api/weather/refresh`（POST，固定 JSON 体 `{}`），绝不从浏览器直连和风主机。服务端温湿度/风/降水为 `{value,unit}` 等结构体、`humidity/cloudCover` 为 0–1 小数、`attribution` 为 URL 数组，`weather-model.js` 统一解出标量并把湿度/云量转为 0–100、渲染 attribution 链接。API Host 仅接受 `https://*.qweatherapi.com`，刷新间隔 10–1440，位置名 ≤64 字。密钥只在 PUT 新填时提交，GET/卡片/弹窗/DOM 均脱敏；保存成功后强制重读脱敏 GET，已配置且启用时自动 refresh 一次。原生 `<dialog id="weather-dialog">` 独立于 `#panel-dock`，7 张预报卡只展示、点击预报不改卡片当前天气，保留和风 attribution。
- 天气时钟卡为 `.stage` 直属原生 `<button id="weather-panel-card">`（信息层级参考 clock-weather-card，图标与背景物理/绘制均适配官方实现），**仅在非家庭屏预览态且当前分类 `state.currentMode === 'env'`（环境）且场景栏未打开时显示**，放在视口右半区右侧环境区域；切到照明、设备、安防、场景（场景栏打开或 `scene-deck-toggle.active`）、编辑态、家庭屏（`state.familyMode/controlOnly` 或 `body.family-mode`）时一律 `hidden=true` 彻底隐藏（无布局占位）。显隐切换由分类按钮冒泡点击、`device-layer-change`、`scene-deck-toggle`/`scene-deck` 与 `body` 类名观察器同步驱动，只切 `hidden` 不重建卡片内容，切回环境不重复请求天气 API。卡片含大时钟 `HH:MM`、日期星期、温度°C+状态、动态 Meteocons 主图标、位置湿度与 4 列每日温度趋势横条（无 AQI、无场景 canvas）；点击或键盘打开 7 天预报与设置弹窗。时钟用 1s interval 仅在文本变化时写入；隐藏、页面 `document.hidden` 或编辑态停表并加 `is-paused`（同时调用 `svg.pauseAnimations()` 暂停 SMIL），恢复环境显示后重启时钟并 `unpauseAnimations()`；`prefers-reduced-motion: reduce` 同样暂停 SMIL。位置固定在右侧（`right` 定位、宽度约束保证 `left ≥ 50vw` 右半区）并夹取在顶部控件下方、底部导航上方，同时列入 `overlays.js` 标注避让障碍；无 `--weather-deck-top` 或左侧卡片定位逻辑，`overlays.js` 障碍表含 `#weather-panel-card`。
- **不提供任何 3D/2D 场景天气效果**（注意区分：卡片内部允许存在自己的 `.weather-bg-canvas` 背景层，但它不进入场景画布区域）：`js/weather-scene.js` 已删除且不加载，房屋场景/主画布仍只有 `#scene` 一个 canvas（场景内无天气 canvas、无天气场景组、无地面环、云/光束/雨雪粒子），其中 `weather.js` 与 `main.js` 不直接拥有或发起任何 `requestAnimationFrame`（也不调用 `requestRender`/`requestFrame`），项目天气功能唯一的动画 `requestAnimationFrame` 仅由 `js/weather-animation.js` 的卡片内背景循环持有；`main.js` 无天气逐帧 tick。`daylight.js` 保持原始日照逻辑，天气加载与刷新绝不改变房屋灯光、背景或雾距。场景之外的动态只发生在卡片内部：官方同源 Meteocons `fill` 主图标的内嵌 SMIL 动画（`<animate>`/`<animateTransform>`）与 `weather-animation.js` 的卡片内 Canvas 背景动画；预报横条小图标与弹窗图标用 `@meteocons/svg-static`（无 SMIL 节点、静态显示）。SMIL 用 `SVGSVGElement.pauseAnimations()`/`unpauseAnimations()` 随 `is-paused` 与 reduced-motion 精确暂停/恢复（CSS `animation-play-state` 对 SMIL 不生效）。卡片位置仅在右侧环境区域计算并夹取在右半区与底部导航上方。
- **图标与状态映射**（第三方许可与完整 MIT 原文见 `THIRD_PARTY_NOTICES.md`，根目录与 `3dhome/` 逐字节一致）：
  - `js/weather-icons.js` 内嵌官方 `@meteocons/svg@3.0.0-next.10` 的 `fill` 动态 SVG（SMIL）与 `@meteocons/svg-static@3.0.0-next.10` 的 `fill` 静态 SVG（MIT，Copyright (c) 2020-present Bas Milius），不从 npm 运行时依赖或外链加载 SVG，本地静态服务白名单 `js/*.js` 与 Ingress 前缀均直接适用。`mapWeatherStateToIconFileName` 直接移植官方 `src/service/icons-service.ts`（`sunny`→`clear-day/night`、`partlycloudy`→`partly-cloudy-day/night`、`cloudy`→`cloudy`、`fog`→`fog-day/night`、`hail`→`hail`、`lightning`→`thunderstorms`（雷雨图标无日月）、`lightning-rainy`→`thunderstorms-rain`、`pouring`→`extreme-rain`（compact `raindrops`）、`rainy`→`rain`（compact `raindrop`）、`snowy`→`snow`、`snowy-rainy`→`sleet`、`windy`→`wind`、`windy-exceptional`→`wind-alert`、`exceptional`→`weather-alert`、未知→`not-available`）。`meteoconIconMarkup` 注入类名并用 `idPrefix` 给 SVG `id`/`url(#…)` 加命名空间，避免主图标与小图标渐变/裁剪 ID 冲突；主图标与弹窗图标非 compact，横条小图标 `compact: true`（小雨在 22px 下用 `raindrop` 更易辨认）。
  - `js/weather-model.js` 新增独立的 `mapQWeatherToWeatherState(condition, current)`（不改动兼容旧 UI/测试的六类 `classifyWeather`：`sunny/cloudy/rain/snow/storm/fog` 仍用于 `card.dataset.weatherKind`、`icon.dataset.kind` 与 `bgAnimation.getState().kind`）：和风 `100/150`→`sunny`；`101–103/151–153`→`partlycloudy`；`104`（及 `154`/阴）→`cloudy`；普通雨（3xx 非雷暴非暴雨、`雨`）→`rainy`；暴雨（`310/311/312/316/317/318` 或暴雨文本）→`pouring`；雷暴有雨（`302/303` 或 雷+雨/降水量>0）→`lightning-rainy`，无雨雷电→`lightning`；雨夹雪（`404/405/406`）→`snowy-rainy`；冰雹→`hail`；纯雪（`4xx` 非雨夹雪）→`snowy`；雾/霾/沙尘（`5xx`）→`fog`；大风/狂风→`windy`、台风/飓风/暴风→`windy-exceptional`；未知码按 `cloudCover`（≥65 `cloudy`、≥30 `partlycloudy`、否则 `sunny`）降级。日夜由 `isNightForWeather` 判定：取 `current.validTime` 自身 ISO 字符串的 `HH:mm`（不受浏览器容器时区偏移影响）与同日期 `forecast[]` 项的 `astro.sunrise/sunset` 比较（无匹配日期则用 `forecast[0]`），无 astro 时回退 06:00–18:00 日间（夜间专用码 `150–153` 收紧为 08:00–17:00）。
- 卡片内部背景天气动画由 `js/weather-animation.js` 的 `createWeatherCardAnimation({ card, isVisible })` 负责，粒子物理与 Canvas 绘制忠实适配上游 `clock-weather-card` v3.2.2（commit `ba33e2cff1f63fff7eb8fb6e69cd418e48eee2a1`，MIT，Patrick Kissling）的 `src/utils/weather-scene.ts`（移植在纯 JS 模块 `js/weather-physics.js`，Node 与浏览器共用、无 DOM 依赖）与 `src/components/clock-weather-card-weather-animation.ts`（绘制/prewarm/soften/太阳）：
  - 官方 `effectsFor(state, isNight)`：`sunny` 白天 `{sun:true}`、夜间 `{stars:60}`；`partlycloudy` 白天 `{sun:true,clouds:4}`、夜间 `{stars:40,clouds:4}`；固定映射 `cloudy {clouds:10}`、`fog {fog:14}`、`hail {hail:30}`、`lightning {lightning:true}`、`lightning-rainy {rain:55,terminal:800,lightning:true}`、`pouring {rain:90,terminal:950}`、`rainy {rain:40,terminal:700}`、`snowy {snow:60}`、`snowy-rainy {rain:20,terminal:650,snow:35}`、`windy {gusts:10}`、`windy-variant {gusts:10}`、`windy-exceptional {gusts:22}`；`exceptional`/未知无背景粒子。雨/雪/星/冰雹/阵风数量按每 400px 卡宽缩放，云团与雾带数量固定（窄屏不空、宽屏不过载）。
  - 物理细节：重力 `GRAVITY=1800` px/s²，雨滴加速至各状态终端速度（`windDrift` 把风速按 `m/s`×25 px/s、`km/h`÷3.6、`mph`×0.44704、`kn`×0.514444、`ft/s`×0.3048 换算并夹取 ±400 px/s，未知单位/非有限值返回 0；`windDriftForWind` 从 `current.wind.speed {value,unit}` 提取并兼容常见中文单位别名），雨丝沿速度方向倾斜、底部 60% 概率溅起 2–4 个小水滴（`BOUNCE=0.35` 只反弹 1 次、寿命 `0.6s` 后移除）；冰雹终端速度 850、`HAIL_BOUNCE=0.45`、带随机横向踢出（±60 px/s）共弹 `2` 次后从顶部循环；雪花受 `wind*0.5` 与正弦摆动并左右 wrap；云/雾以自身速度+`wind*0.2` 随风移动（无风默认左→右）；阵风 `gusts` 曲线沿风向高速扫过并按 `|wind|` 加速；太阳自转角速度 `0.08` rad/s；闪电初始倒计时 0.5–3s、间隔 3–8s，闪白 `flash` 以 4/s 线性衰减，电弧寿命 `BOLT_LIFE=0.3s`。`current.wind.speed` 变化经 `setWeather` 只原地更新 `scene.wind` 不重置粒子，状态或日夜变化才重建场景。
  - 绘制细节：场景创建/尺寸变化后先以 1/60s 步长 `prewarm` 2 秒再绘制（首帧即为进行中的雨/雪/云/雾而不是空天）；柔边云团（保留官方 puff 几何与单路径合成防叠暗、alpha 0.14）与太阳光束用 `soften` 把内容画到 `SOFT_CELL=3` 的低分辨率离屏 canvas（针对 ~278px 窄卡从上游 6 降为 3，避免块状糊边；不挂载到 DOM）再放大拉伸借浏览器平滑模糊，主 ctx 与离屏 `soft` ctx 在绘制/drawImage 前均显式设置 `imageSmoothingEnabled=true`、`imageSmoothingQuality='high'`（仍不依赖 `ctx.filter` 或阴影模糊，保留 Safari 兼容；`getState().softCell` 与 `getState().smoothing` 暴露供测试断言）；官方太阳位于卡片左上角外 `(-30,-30)`（径向暖色 `[253,184,19]` 光晕 alpha 0.2 + 12 道径向渐弱光束）；夜间星点的粒子数、随机序列与无下落物理保持官方原样（`step` 不改 `x/y`），渲染层将绘制 `y` 映射为 `star.y × 0.7` 使星点集中在卡片上部约 70% 天空区，并按官方 `twinkle`（0.25–0.85）调明暗：约 80% 绘制为 `#a9cfff` 冷色微点（半径 `max(0.42, r×0.52)`、alpha `0.72×twinkle`，比雪花更小更暗），约 20%（`index % 5 === 0`）绘制为四角十字星芒（8 顶点细腰菱形路径，臂长与 alpha 随 twinkle 缩放）；`isNight` 且有星时另在星点下方叠加克制的深蓝夜空线性渐染（alpha ≤0.2）与右上角月光径向晕（中心 alpha 0.16、半径约 0.42×短边），卡片文字与 Meteocons 月亮位于内容层上方保持清晰；雪天 `snowy` 场景无星点、无夜空光晕，仍是白色下落圆点；雾带用椭圆径向渐变 alpha 0.3；雨丝速度方向单位向量×`DROP_LENGTH=18`、alpha 0.35；溅起小水滴为 1.5px 方块按剩余寿命调 alpha；雪花与冰雹圆点 alpha 0.6；阵风二次贝塞尔曲线 alpha 0.3；闪电折线 2px 宽按电弧寿命调透明度 + 整卡闪白 `0.18*flash`。粒子颜色取 CSS `--weather-particle-color`（默认浅蓝白 `#dcebf7`，适配深色卡片）。每帧 `dt` 上限 0.05s（后台/卡顿后不瞬移粒子）。`setKind(legacyKind)` 保留六类兼容入口供 demo/独立调用，生产 `weather.js` 调用 `setWeather({ state, isNight, wind, kind })`；`getState()` 额外返回 `officialState/isNight/effects/wind/scene`（各粒子数、`sun/sunAngle/flash/hasBolt/terminal` 与星点 `starSkyRatio/starMaxDrawnY/starXyHash` 等摘要）。canvas backing 尺寸按 `card.clientWidth/Height × min(devicePixelRatio,2)` 由 `ResizeObserver` 调整。
  - 背景动画使用唯一 `requestAnimationFrame` 循环，`rafPending` 布尔守卫保证任意时刻最多 1 个 pending 回调（`getState().pendingRafs` 恒 ≤1）；循环在 `isVisible()`（卡片未 `hidden`、满足右侧环境分类显隐条件且 `document.hidden === false`）且非 `prefers-reduced-motion: reduce` 时才启动。针对天气预报/设置弹窗（`#weather-dialog`）的已验证开关生命周期为：弹窗打开（`showModal`/`renderAll` 同步与 `open` 属性变化触发 `bgAnim.sync`）时立即 `cancelAnimationFrame` 停帧并冻结像素，弹窗关闭（`close` 事件调用 `syncWeatherCard`/`syncCardVisibility`）后重启且仅一个循环；切到非环境分类/场景栏/编辑态/家庭屏或页面隐藏时同样立即停帧，回到环境/恢复可见时重启且仅启动一个循环（测试亦只针对该天气弹窗开关断言停帧与像素冻结）。reduced-motion 下只绘制一帧经 prewarm 的静态画面、绝不运行 rAF（`frameCount` 不增长）；`getState()` 暴露 `running/pendingRafs/startCount/frameCount/dpr/pixelHash/inCard` 供确定性测试。天气 API 请求仍只发生在首次加载、设置保存、手动刷新与弹窗打开缓存读取，显隐/生命周期切换零额外请求。
- 预览底栏依次为照明、设备、环境、安防、场景和编辑。「设备」合并展示并统计 `curtains` 与 `devices`，保留编辑器中的窗帘分类和存档中的原始 `layerId`。净水器（`water-purifier`）、空气净化器（`air-purifier`）、新风/换气扇（`exhaust-fan`）纳入环境体验：新放置默认保存 `layerId: 'env'`（可直接加入环境合集）；预览中单设备/合集的有效分类统一由 `device-organization.js` 的 `devicePreviewLayer(device)`（与 `matchesDevicePreviewLayer`）在运行时给出，绝不批量改写 v5 的 `layerId`：合集成员始终跟随其合集 `layerId`（不拆散合集、不跨类重复出现）；未入合集的这三类模型若 `layerId === 'devices'`（switch/fan 历史默认值，存档无法区分它是默认还是旧手动选择，按此可解释规则处理）预览归入 `env`；其余显式分类（`env`、`lighting`、`security` 及 `curtains`→`devices`）严格按用户选择生效。设备标签（`isDeviceVisibleForMode`）、房间设备栏筛选与点击路由、底栏计数/副标题计数、区域电源弹窗全部使用该统一规则；换到照明/安防等非 `devices` 分类的手动覆盖在保存与重载后完整保留。单层预览通过设备标签、模型和宽屏左侧设备栏控制设备，保留单个场景设备的操作。设备栏中净水器等主要多指标设备的标签和卡片轻点直接打开详情；其他可开关设备保留轻点切换、长按或 Shift+Enter 打开详情，不另设调节按钮。预览不提供右侧设备列表和标签溢出列表入口。
- 「场景」打开右侧双列卡片，临时收起设备栏并同步移动模型，不改设备栏偏好。单层按 `sceneTags[].zoneId` 在本层分组，未设置或区域缺失的归「本层场景」，组内保留原顺序。All 从 `state.floorsStore` 按楼层显示顺序汇总各层的 `sceneTags`。打开和筛选不调用 HA；点卡片才执行绑定的场景或脚本，按楼层、场景标签和绑定实体隔离执行状态。点击波纹为一次性反馈，不把执行成功记为设备开启。
- 编辑态的绑定、设备/合集、家具/电器和灯光/传感器目录共用 `list-theme.css` 的连续深灰行、细分隔、半透明交互和薄荷绿选中反馈；家具缩略图、搜索和拖入行为保留。
- 单层 3D 预览在设备栏展开时切层，过渡期间保留设备栏占位，避免设备记录重建时户型短暂居中。楼层在右侧上下滑动，左侧卡片先淡出再淡入。切换时禁用卡片，操作前核对楼层与场景就绪状态，避免误操作其他楼层的设备。
- 右栏「本层场景」按区域分组，可折叠。双列图块用图标和文字显示绑定类型，选中后在该行下方编辑名称、区域及 HA 场景或脚本。拖动右上角手柄按目标左右半区插入，方向键和上移／下移按钮也可排序，只交换组内数据槽位。更改归属需使用区域选择框，不改变 HA 动作；删除区域和撤销会同步场景归属，复制楼层时映射到副本的区域。
- 设备面板使用 `device-state.js` 更新设备及刷新关联视图；HA 协议处理在 `ha-client.js`，先订阅事件再取状态快照；合并初始化期间的变更和删除后才报告已连接。
- 设备模型使用安装高度平面直接拖动，3D 编辑下无模型灯具通过上方标签的灯泡图标在标签高度平面拖动，保留安装高度。选中或拖动单灯时，`js/light-drop-guide.js` 将未避让的灯位连到地面。无模型灯具隐藏标签时用小点，平面或其他设备仍使用地面标记；移动不改变合集归属，也不因落在标签上自动合并。标签文字仅展示及选择关联对象，不再拖动设备。新增、模型变换、换模型、绑定、标签配置各自进入 deviceOrganization 历史；撤销快照仅保存可编辑字段，HA 状态从最新缓存刷新。既有智能家具沿用实体事务与 furniture 保存记录。
- 楼层只保存 `zones[]`。绘制区域、闭合墙线、AI 建模共用多边形和标注坐标；编辑操作使用 `areaTransaction`，随墙体变化时合入楼层事务。SQLite、历史版本、备份和导入只接受 v5 `floors[]`，拒绝旧单层字段和 `rooms[]`。AI v1 识别标注单独由 `buildRecognizedZones` 根据闭合墙线生成区域，歧义时保留 `points: []` 待确认。
- 设备可跟随位置或手动指定本层区域。手动引用 `zoneId`，`room` 只作显示，`roomAuto` 为真或没有 `zoneId` 时跟随位置，不根据名称推断归属。设备分区、区域自动安防、环境和地暖共用 `deviceArea`。删除区域时关联设备恢复按位置分配，撤销恢复原引用；整层复制会重映射引用并移除 HA 绑定。
- `overlays.js` 与 `zones.js` 将状态投影到标签、面板和区域网格，相关显示判断复用 `home-logic.js`。
- `workspace-ui.js` 在预览中维护单一活动面板，在编辑中交由 workbench 分别管理目录、属性和模态设置；画布保持全视口，投影为常驻侧栏留出操作空间。展开的合集标签避开当前顶栏、目录、面板与选中操作条。
- 每楼层 version 5 快照继续保存 `devices[].layerId/collectionId` 和 `deviceCollections[]`；设备新增可选 `modelId/rotY/scale/label`，label 包含 visible/showName/showState/offsetY。开启自定义高度时，设备和智能家具使用 `label.useModelHeight` 按模型顶部（无模型按安装高度）加间距，合集使用 `useAnchorHeight` 按保存的 Y 加 0.15m。关闭时省略对应布尔字段，保留原数值。未选型号时默认无模型、标签开启、顶部间距 0.3m。智能家具的 label/modelHidden 保留在 furniture 中。SQLite 仍保存完整对象 JSON，无表结构或接口变更，导入和服务端验证新增可选字段。
- 顶栏「图层」按楼层记录墙体、门窗、区域、家具与电器、设备与合集、标签的显示和冻结状态，仅当前编辑会话生效。「全部解冻」不会改变显示状态。冻结实体时禁用清空、删除本层，阻止涉及冻结类别的直接编辑及历史回放；仅冻结标签不限制楼层操作。主画布按类别临时隐藏几何（门窗描边独立于墙体），绘制后恢复，小预览保留完整场景及原镜头。
- 右侧「楼层属性」与楼层菜单共用 `renameCurrentFloor` 和 `floorName` 历史。统一层高和对应的撤销、重做允许调整已冻结墙体的高度，不能改其平面位置、厚度等属性。仅下移超过目标墙顶的窗户，窗体本身放不下时再缩短；门高、设备安装及冻结门窗或设备的保护仍有效。
- 「辅助标注」只切换编辑文字密度。仅冻结标签不妨碍选中其所属对象。使用选择工具时，轻点可见的设备名称优先选中对应的可编辑设备，拖动文字只调整视角；无模型灯具选中后可拖动灯泡图标。点击可编辑的合集控制点可打开合集属性并清除其他选择。仅冻结标签不会取消合集选择；隐藏标签、隐藏或冻结设备与合集会清选。
- 编辑工具竖排，楼层列表位于顶部下拉中；触摸名称行可滚动列表，独立手柄用于排序，鼠标整行拖动与键盘排序保留。楼层和场景排序取消、第二指、失焦时清理手势。排序同时更新按钮的 `displayOrder` 和楼层数组。按钮从上到下对应实际楼层从高到低，楼层名称和内容随原 ID 保留。SQLite 完整 payload 和恢复元数据保留顺序。
- 编辑模式中对象选择取决于所属画布层的显示与锁定，独立于正在浏览的目录。设备模型加入现有实体拾取与虚线选择框，缩放固定安装点；无模型只生成编辑 DOM 占位，不生成可在预览中拾取的虚构模型。区域填充仍可单击选中、双击编辑，拾取优先级低于模型与墙体。右键单击返回选择，右键拖动仍用于导航。
- 区域常态填色用 `zones[].fillColor`、`fillTransparency` 保存，默认值 `#3A4A5C`、84% 透明度可省略。未手动绑定安防时，按本层设备的「所属区域」合并人体感应、燃气、水浸和烟雾信号；自动归属随位置变化，手动归属跟随区域 ID。燃气安全模型与详情卡共用浓度和报警角色，不把非零浓度直接当作触发。任一触发即标红；无触发但信号未知时安防预览标黄，全部解除后恢复原填色。仅在运行时计算，不改写布局绑定。
- 区域手动绑定的 `binary_sensor` 或 `switch` 是独占来源，不需要放置设备。显式绑定实体关闭或失联时不回退到附近传感器，解绑后恢复自动判定。
- All 隐藏设备与合集标签、设备引导线和溢出入口，保留各楼层灯光与发光反馈。楼层引线独立于设备标注，随视角更新。点击引线旁的楼层名只筛选该层场景，不改变 `activeFloorId` 和 `showAllFloors`。点击顶部楼层按钮或画布上的楼层模型才调用 `switchToFloor`；拖动不切层，点中设备也只进入对应楼层。灯光使用楼层限定的运行时 ID，保持原快照 ID 不变。HA 事件只更新显示副本，不把 All 设备写回当前楼层。
- 多指标专用模型由 `js/metric-device.js` 统一定义：电费、燃气费、空气质量、燃气安全、温湿度一体与净水器在设备上保存可选 `metricBindings`（角色 → 实体 ID），绑定优先角色（净水器为电源开关）同时派生为经典 `entityId`，绑定编辑在 `js/metric-bindings-panel.js` 中按角色选择实体并进入 deviceOrganization 历史。账单类解析燃气实体的 `records/summary/arrears_amount/tier_pricing` 属性，默认展示当月记录；空气质量和燃气安全按代码中集中可调的阈值给出 优/良/注意/差 与 正常/注意/警报 评级，缺失实体或未知单位安全降级。净水器为通用模型：滤芯槽位 1–5 只渲染已绑定项，热罐温度/出热水/加热控制仅在绑定后出现，冲洗与加热走标准 `switch` 服务，不虚构能力。空气净化器（`air-purifier`）与新风/换气扇（`exhaust-fan`）为辅助指标规格（`auxiliary: true`）：保留经典 `fan` 实体 `entityId` 负责开关、风量、摇头/方向与名称状态，`metricBindings` 只绑定滤芯 1–3 的独立寿命传感器，编辑面板显示「滤芯绑定」，不派生或改写 `entityId`；HA 事件中辅助角色实体只刷新 `metricView`，绝不覆盖主 `fan` 实体状态、friendly_name、写版本或取消进行中的风扇写入。专用卡片在 `js/device-cards.js` 的 `.card-metric-body` 直接可见地渲染多区域内容（指标瓷砖、空气 CO₂/PM2.5 彩色阈值刻度与湿度 40–60% 舒适带、滤芯寿命条、电费月/年对比条、次级读数行、净水器开关按钮与燃气历史账单表），不再把主体读数塞进折叠「扩展属性」；风扇方向等扩展字段仍留在 `.card-extra`，辅助风扇主视觉与标签保持风扇开关/风量读数。运行时视图缓存在 `device.metricView`，与 HA 事件同步刷新，但快照、导出与 SQLite 永不保存该字段。摄像头为独立 `camera` 域设备（白模 + 快照卡片），卡片在运行时读取 `entity_picture` 并按 HA 地址解析，加载失败或无快照时显示占位；带签名的时间戳 URL 只存在于当前 `<img>`，不写入设备、布局或测试夹具，也不发起云台等不存在的能力调用。水浸为落地 `binary_sensor` 白模，按 `moisture` 类或模型给出「未检测到水／检测到漏水」。
- 自定义传感器的可选图标保存为设备字段 `sensorIcon`（合法键白名单见 `js/glyph-paths.js` 的 `SENSOR_ICON_KEYS`，导入校验拒绝未知键）。`js/sensor-icon-panel.js` 在编辑模式提供可搜索、分组的图标选择器（空气/PM2.5/CO₂、水/水浸/净水、照度、噪音、电/功率/电池及温湿度、烟雾、燃气、人体、门磁等），选择与恢复默认均进入 deviceOrganization 撤销历史。`deviceGlyph` 的优先级为：用户选择 → 温湿度传感器/温湿度一体专用模型（`temperature-sensor` / `climate-sensor`）固定默认温湿度组合图标 `glyphs.sensor`（温度计 + 水滴）→ 其他传感器按 device_class/单位/名称的建议（`defaultSensorIconKey`）→ 电费/燃气/空气/水等模型默认 → 类型默认；所有消费点（标签、列表、设备栏、合集、占位图）共用该函数，保证各区显示一致；未显式选择的旧布局按同一优先级得到默认图标，不影响已持久化的 `sensorIcon`。

### 安装高度与开关型灯光

- 台灯以底座为安装点，默认离地 0.75 米。跨灯具换型时，默认高度跟随新模型；合法自定义高度保留。手输和按钮旋转统一回显为 [0°, 360°)，不为仅显示旧角度而改写已有存档。
- 燃气和电热水器仍保存为开关模型，可绑定普通开关（只启停）或 HA `water_heater`。点按打开详情；根据实体实际提供的开关、单目标温度、范围与步长显示控制。房间、合集和灯光预设在操作前排除本层热水器及共享同一实体的模型；不改变 HA 端用户自建场景或自动化。

- 吊柜、蒸烤箱和洗碗机用 `furniture.y` 保存底部离地高度，`js/furniture-mount.js` 负责默认值、尺寸与层高限制。其他家具保留原来的模型原点。贴地/贴顶设备的缩放边界取自 `DEVICE_MODEL_Y_BOUNDS`，避免浮点误差把零间距误算为零高度。
- 灯具可绑定 `light.*` 或 `switch.*`。通断器仍按灯具显示和归组，开关状态对应渲染亮度 100/0，不提供调光、色温、颜色或灯效控制。合集和场景按实体去重，只向通断器发送不携带属性的开、关指令。普通开关与灯具共享同一实体时同步电源状态。

### 多指标绑定的隔离规则

- 蒸烤箱和洗碗机保持 `furniture` 记录，用 `metricBindings` 按角色保存 HA 实体 ID。角色校验、实时读数和摘要由 `js/kitchen-bindings.js` 提供，工作状态、炉门、剩余时间和缺水提醒均不落盘。只有洗碗机的 `power` 能派生 `entityId`，必须是 `switch`。通电指示来源 `feedbackDeviceId` 只读，绝不回退为控制目标。两款厨电都不参加房间批量开关。
- 净水器只有明确绑定的 `power` 可以用于普通开关、房间或合集批控。冲洗、加热各自检查对应开关的实时状态，不替代主电源。仅有读数或辅助开关时，联网标识仍跟随相应实体。
- 角色绑定和普通绑定共用本层实体归属与共享、转移确认，撤销和重做同步恢复相关角色。普通复制和楼层复制移除所有 HA 角色；仅显式共享复制保留。更换到不同用途的模型时清理旧绑定和读数。
- 对燃气类二元传感器，触发态优先于浓度；故障、无效单位或无法确认的状态不得判定正常。卡片仅作设备读数展示。

## 改功能时看哪里

HA 插件模式下，`server/ha-bridge.mjs` 仅接受通过 Ingress 来源校验的同源 WebSocket。服务端使用 Supervisor 注入的令牌认证 Core，并通过 `auth/current_user` 确认插件身份；浏览器只接收状态和限定的请求结果。`homeassistant_api` 提供 Core 访问，`auth_api` 允许校验用户名密码；已有 Ingress 会话不需要再次提交密码或调用 `/auth` 来换取令牌。独立部署仍由浏览器直接连接 HA。

服务由 `npm start` 启动，运行在 Node.js 24+，使用内置 `node:http`、`node:sqlite` 和 `fetch`。`createHomeServer` 工厂供隔离测试使用，导入模块不会打开业务数据库。HTTP 静态白名单、密码/Ingress 认证和服务端代理保持相同接口；数据库仍保留完整 payload 与结构化楼层恢复字段。网络操作异步执行，数据库事务同步完成，事务内不等待网络。

AI 数据流为「本地裁切 → 校验并保存结构 → 可选家具识别 → 标定与预览 → v5 新楼层」。第二轮只合入家具；跳过、失败或中断时保留已校验的结构。Node 网关独占 AI 密钥；`ai_settings` 和 `ai_jobs` 与布局分开存储。草稿在浏览器内独立编译，自动修复不覆盖原识别数据，预览不引用主场景或正式对象 ID。新增时 `storage.appendAiFloor` 持有保存队列，携带已确认的 revision 和当前布局，由服务端同一事务保存修改、追加楼层并记下应用回执。迟到取消结果、重复应用、草稿冲突和丢失回包有独立处理；后者在确认提交结果前阻止旧布局写入。协议、保留时间和验证方式见 [AI 建模](ai-modeling.md)。

天气服务与 AI 网关同构：和风密钥只存服务端 `weather_settings` 表，任何 GET 或 PUT 响应只含 `hasApiKey`；上游调用只允许配置好的 HTTPS `*.qweatherapi.com` 主机（拒绝端口、路径、查询与凭据），密钥经 `X-QW-Api-Key` 头发送且不出现在 URL、日志或错误里；重定向不跟随，超限与超时响应直接丢弃。`GET /api/weather` 只读内存缓存、不发上游请求，`POST /api/weather/refresh` 主动刷新；服务启动时对已启用且配置完整的服务自动补一轮刷新（升级/重启后不依赖前端手动触发；未配置或禁用时保持静默），该启动轮与手动刷新共用同一轮上游请求，不与保存设置后的前端刷新重复。上游失败保留最近一次成功数据并附固定安全提示。实时天气与预报只在内存缓存中存在，不进 v5 布局或楼层快照；family 账号可读取聚合结果但不能修改配置或触发刷新。

| 需求 | 首先查看 |
| --- | --- |
| 画墙、矩形、选择、吸附 | `js/editor.js`、`js/entities.js`、`js/draw-geom.js`、`js/xform-snap.js` |
| 撤销、重做与编辑事务 | `js/editor.js`、`js/undo.js`、`js/edit-history.js` |
| 多楼层与布局持久化 | `js/floors.js`、`js/floor-data.js`、`js/storage.js`、`server/database.mjs` |
| AI 识别、校正与新增楼层 | `js/ai-wizard.js`、`js/ai-plan-crop.js`、`js/ai-review.js`、`js/ai-floor-plan.js`、`js/ai-repair.js`、`server/ai-service.mjs`、`server/ai-geometry.mjs` |
| 平面与 3D 视图 | `js/view.js`、`js/scene.js` |
| 时钟天气卡、和风配置与 7 天预报前端 | `js/weather.js`、`js/weather-model.js`、`js/weather-animation.js`、`js/weather-physics.js`、`js/weather-icons.js`、`css/weather.css` |
| 设备目录与放置 | `js/device-catalog.js`、`js/device-drag.js`、`js/editor.js` |
| 设备预览分类、合集与组织历史 | `js/device-organization.js`、`js/device-organization-history.js`、`js/collection-panel.js` |
| 设备状态与 HA 连接 | `js/device-state.js`、`js/devices-panel.js`、`js/ha-client.js` |
| 多指标模型（电费/燃气/空气/燃气安全/温湿度）与摄像头卡片 | `js/metric-device.js`、`js/metric-bindings-panel.js`、`js/device-cards.js` |
| 和风天气后端（配置、聚合与刷新） | `server/weather-service.mjs`、`server.mjs`（`/api/weather` 路由与 family 只读放行） |
| 本层场景管理 | `js/floor-scene-tags.js`、`js/entity-picker.js` |
| 标签与区域 UI | `js/overlays.js`、`js/zones.js` |
| 家具造型与动画 | `js/furniture-geometry.js`、`js/furniture.js` |
| 移动面板与视口 | `js/mobile-ui.js`、`css/style.css` |
