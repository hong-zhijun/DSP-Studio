# AGENTS.md — DSP-Studio 开发与 UI 工程规范总纲

> 本文件为所有参与本项目的 AI Agent 提供**强制性架构约束与 UI 视觉/组件规范**。在编写、修改任何前端界面、画布节点或交互功能前，必须完整遵循以下准则。
>
> - **底层技术架构参考**：`docs/技术栈规划.md`
> - **定稿视觉原型参考**：`docs/ui-demos/方案定稿-三栏精密工程工作台.html`（**经典三栏工作台布局 × 精密工程量化终端视觉**）

---

## 1. Agent 开发最高优先级铁律（强制执行）

### 1.1 通用组件与样式「绝对复用优先」原则
1. **先查后写，严禁重复造轮子**：开发任何业务界面、面板或节点时，**必须优先使用 `src/components/ui/`（基础 UI 库）、`src/canvas/components/`（画布通用外壳）及全局语义 CSS 类**。
2. **禁止局部私有 UI**：严禁在具体业务模块内私自手写一次性按钮、输入框、键值行、标签徽章、卡片表头或进度条。
3. **受控扩展机制**：仅当现有通用组件库**确实无法满足**新增交互场景时，才允许新增组件；且新增组件**必须剥离具体业务逻辑、支持 Light/Dark 双主题与标准 Props，沉淀到 `src/components/ui/` 中注册复用**，严禁写成某个页面独享的零散样式。

### 1.2 弹窗、浮层与消息反馈「全局唯一组件」原则
1. **严禁原生与手搓浮层**：
   - **绝对禁止**调用浏览器原生 `window.alert()`、`window.confirm()`、`window.prompt()`。
   - **绝对禁止**在业务组件里手写 `<div className="fixed inset-0 z-50 ...">` 遮罩层、自定义绝对定位菜单或临时悬浮提示框。
2. **所有弹出层与通知必须统一走以下标准组件**（基于 Radix UI / shadcn 原语与 `sonner` 深度定制为精密工程终端风）：

| 交互场景 | 唯一指定组件 / API | 典型业务用途与视觉规范 |
| :--- | :--- | :--- |
| **模态弹窗 (Modal)** | `<AppDialog />` | 科技树面板、存档导入导出、子模块封装设置、戴森球详细星图。统一带 `TITLE // SUBTITLE` 表头与 `[ESC]` 关闭键。 |
| **确认弹窗 (Confirm)** | `<ConfirmDialog />` / `useConfirm()` | 删除关键产线、清空画布、覆盖本地存档等破坏性操作。左侧带 `2px` 橙/红警示竖条。 |
| **侧滑抽屉 (Drawer)** | `<AppDrawer />` | 全星系物流 Pub/Sub 供需大表、全局吞吐瓶颈分析报告。贴边滑出，不打断画布上下文。 |
| **点选弹出层 (Popover)** | `<AppPopover />` | 节点内快速切换合成配方、修改增产剂模式、调节传送带等级、顶栏倍速面板。 |
| **下拉与右键菜单** | `<AppDropdownMenu />` / `<AppContextMenu />` | 画布空白处右键新建节点、节点右键（复制/禁用/打包/删除）、顶栏更多操作菜单，右侧统一展示等宽快捷键提示。 |
| **悬浮提示 (Tooltip)** | `<AppTooltip />` | 悬停查看物品配方公式、建筑功耗明细、状态异常原因说明（延迟 `150ms`，紧凑等宽排版）。 |
| **全局轻提示 (Toast)** | `<AppToaster />` + `toast.*()` | 自动保存成功、研究解锁、电网过载警告、副产物堵塞提醒。固定于右下角堆叠，`bg-panel` 底色 + 左侧 `2px` 状态竖条，严禁自造横幅。 |

---

## 2. 视觉风格定位与核心度量规范

本项目采用 **「方案一经典三栏工作台布局 × 方案三精密工程量化终端质感」**，原生支持 **Light（清爽工程白灰）/ Dark（深邃工业蓝黑）** 一键无闪烁切换。

### 2.1 色彩语义变量表（Design Tokens）
**严禁在任何组件或 Canvas 逻辑中硬编码颜色值（如 `#fff`、`bg-slate-900`、`rgb(...)`）**，所有样式必须绑定以下语义 Token：

| 语义变量名 | Tailwind 映射类名建议 | Dark 模式色值 | Light 模式色值 | 用途定义 |
| :--- | :--- | :--- | :--- | :--- |
| `--bg-base` | `bg-base` | `#0b0e11` | `#eef2f6` | 应用最底层底色、中央画布底色、内嵌搜索框底色 |
| `--bg-panel` | `bg-panel` | `#11161c` | `#ffffff` | 顶栏、左右侧边栏、画布节点卡片、弹窗与 Toast 主体背景 |
| `--bg-header` | `bg-header` | `#161d26` | `#f8fafc` | 节点表头、右侧遥测模块底色、侧边栏建筑条目常态底色 |
| `--bg-cell` | `bg-cell` | `#19222d` | `#f1f5f9` | 数据槽位、激活态 Tab、按钮常态背景、分段缓冲条空槽 |
| `--bg-hover` | `bg-hover` | `#212d3b` | `#e2e8f0` | 按钮、菜单项、建筑列表项悬停背景 |
| `--bg-overlay` | `bg-overlay` | `rgba(5,8,12,0.72)` | `rgba(15,23,42,0.35)` | Dialog / Drawer 统一遮罩层（配 `backdrop-blur-[2px]`） |
| `--border-subtle` | `border-subtle` | `#243040` | `#cbd5e1` | 栏位分割线、表头下划线、常规容器细边框 |
| `--border-strong` | `border-strong` | `#364960` | `#94a3b8` | 画布节点外边框、按钮与输入框强化边框 |
| `--fg-primary` | `text-fg-primary` | `#e2e8f0` | `#0f172a` | 核心标题、重点数值、主文本 |
| `--fg-secondary` | `text-fg-secondary` | `#94a3b8` | `#475569` | 键值表左侧字段名、次级说明文本 |
| `--fg-muted` | `text-fg-muted` | `#64748b` | `#64748b` | 编号前缀（`01 //`）、占位符、辅助单位与禁用态文本 |
| `--accent-teal` | `text-teal` / `bg-teal-soft` | `#2dd4bf` | `#0d9488` | **主品牌色**：正常运行（`RUN`）、电网充裕、节点选中态边框与光晕 |
| `--accent-blue` | `text-sky` / `bg-sky-soft` | `#38bdf8` | `#0284c7` | **物流与科研色**：原料采集、跨画布同步（`SYNC`）、基础矩阵、信息类提示 |
| `--accent-orange` | `text-amber` / `bg-amber-soft` | `#fb923c` | `#ea580c` | **高能与预警色**：增产喷涂加成、火箭/太阳帆发射（`FIRING`）、带宽接近满载或库存偏紧 |
| `--accent-red` | `text-danger` / `bg-danger-soft` | `#f87171` | `#dc2626` | **故障与危险色**：缺料停机（`STARVED`）、副产物死锁堵塞（`BLOCKED`）、停电告警、删除确认 |
| `--accent-purple` | `text-quantum` / `bg-quantum-soft` | `#a78bfa` | `#7c3aed` | **高阶与封装色**：封装子模块（黑盒蓝图节点）、反物质/高阶矩阵专属标识 |

> 注：所有 `--accent-*` 状态色均需同步定义对应的 `-soft` 低透明度背景变量（Dark 下透明度 `14%`，Light 下透明度 `12%`），专门用于 `<StateTag />` 徽章底色与选中光晕。

### 2.2 字体与数字排版规范
1. **全局工程等宽优先**：界面主字体统一采用等宽字体栈：
   `"JetBrains Mono", "SFMono-Regular", Consolas, "PingFang SC", "Microsoft YaHei", monospace`。
2. **防抖动等宽数字**：所有展示吞吐速率（`360.0 /m`）、功率（`12.84 GW`）、库存水位、Tick 耗时的元素必须应用 `font-variant-numeric: tabular-nums`（Tailwind `tabular-nums`），严禁数字跳动导致布局左右晃动。
3. **克制紧凑字号体系**：
   - `10px`：状态徽章（`RUN`、`SYNC`、`SRC`）、分组编号前缀（`01 //`）、连线带宽角标。
   - `11px ~ 11.5px`：节点键值表正文、左右侧栏列表项、面板次级指标、Toast 与 Tooltip 文本。
   - `12px ~ 13px`：顶栏导航、模块表头、表单控件文字。
   - `14px ~ 16px`：Dialog 弹窗标题、核心遥测大数字。

### 2.3 硬朗几何圆角与边框规范（严禁大圆角气泡感）
1. **严格限制圆角半径**（禁止在项目中出现 `rounded-lg`、`rounded-xl`、`rounded-2xl`、`rounded-full` 胶囊按钮）：
   - `2px`（`rounded-[2px]`）：状态标签徽章、分段进度格、建筑三字母代号块。
   - `3px`（`rounded-[3px]`）：所有按钮、输入框、下拉框、星球切换 Tab、侧边栏建筑卡片。
   - `4px`（`rounded-[4px]`）：画布节点卡片、右侧遥测模块框、Dialog 弹窗、Popover、ContextMenu、Toast。
2. **标志性工程装饰语言**：
   - 面板表头统一采用 `MODULE // 中文标题` 格式（如 `DYSON SHELL // 戴森球遥测`、`INSPECTOR // 节点参数配置`）。
   - 建筑列表条目、Toast 卡片、告警提示统一使用 **`2px` 左侧强调竖条（`border-l-2`）**。
   - 文字按钮可适度采用方括号工程记号（如 `[+] 新建画布`、`[1:1]`），保持终端精密感。

---

## 3. 工作台全局三栏布局规范

主界面锁定视口 `h-screen w-screen overflow-hidden select-none flex flex-col`，严禁外层页面出现滚动条：

1. **顶部工作栏（`<Topbar />`，固定高度 `44px`）**：
   - **左区**：`DSP//STUDIO` 线框徽标 + Worker 仿真帧率/耗时遥测（如 `60.0Hz`）+ 左右侧栏折叠切换按钮。
   - **中区**：多星球 / 多画布切换栏（`<PlanetTabs />`，格式 `[01] 母星·核心产线`、`[+]`）。
   - **右区**：全局电网胶囊（`⚡ GRID`）、核心科研矩阵速率、倍速/暂停控制组、存档管理入口、深浅色切换按钮。
2. **左侧建筑组件抽屉（`<LeftPaletteSidebar />`，默认宽 `224px`，可折叠）**：
   - 顶部固定过滤框 `<AppInput placeholder="FILTER // 搜索建筑或配方..." />`。
   - 下方按两位数编号分组（`01 // 资源采集`、`02 // 冶炼与制造`、`03 // 物流与戴森球`、`04 // 封装子模块`），统一渲染 `<PaletteUnitItem />`（左名称 + 右三字母代码徽章）。
3. **中央 CAD 工程画布区（`<CanvasStage />`，`flex-1 relative`）**：
   - 背景采用双层正交 CAD 方格（`20px` 次网格 `--cad-grid-minor` + `100px` 主网格 `--cad-grid-major`）。
   - 左下角固定悬浮紧凑控制条 `<CanvasToolbar />`（放大、缩小、1:1、自适应视口、封装子模块）。
4. **右侧常驻遥测与检视栏（`<RightTelemetrySidebar />`，默认宽 `286px`，可折叠）**：
   - 内部仅允许使用统一的 `<ModuleBox title="EN // 中文" status={...}>` 容器垂直排列：
     1. `DYSON SHELL // 戴森球遥测`（左 `112×112` CAD 十字准星旋转线框戴森球 Canvas + 右侧核心指标键值列）。
     2. `POWER GRID // 电网实时波形`（发电上限虚线 + 实时负载波形 Canvas）。
     3. `INSPECTOR // 节点参数配置`（选中节点时展示参数编辑与缓冲详情；未选中时展示当前画布概览或物流总线水位）。

---

## 4. 画布节点与工程连线统一规范

1. **所有业务节点必须包裹于 `<EngineeringNodeShell />`**：
   - 标准宽度 `220px`（多端口物流塔/复合子模块上限 `256px`），严禁各节点自定义奇异形状或花哨背景渐变。
   - **固定三段结构**：
     - **表头**：`[代号] 节点标题 (×并联数)` + 右侧 `<StateTag />`。
     - **主体**：统一使用 `<KvRow />` 排列配方、吞吐速率、功耗或增产加成。
     - **底栏**：统一使用 `10` 格 `<SegmentedBar />` 展示节点内部缓冲水位或工作负载。
   - **选中反馈**：节点选中时边框切换为 `--accent-teal`，外围叠加 `2px` `--teal-soft` 轮廓环。
2. **方形工程接线端子（`<EngineeringHandle />`）**：
   - 严禁使用圆点 Handle！统一使用 `8px × 8px` 方形端子（`border-2 bg-panel`），输入在左（`border-sky`），输出在右（`border-teal`）。
3. **直角工程连线与脉冲方块粒子**：
   - React Flow 连线统一采用正交折线 / 微倒角折线（`smoothstep`，拐角半径 `4px`），禁止使用大弧度面条贝塞尔曲线。
   - 视口同步 Canvas 2D 动效层绘制的流动货物统一为 **`5px ~ 6px` 实心正方形脉冲块（`ctx.fillRect`）**，颜色跟随传输物品类别或效率状态；超载/死锁连线同步切换为橙色或红色警示线。

---

## 5. 标准通用组件目录契约（开发查表清单）

在初始化底座阶段，应在 `src/components/ui/` 与 `src/canvas/components/` 中建立并维护以下标准组件，后续所有业务开发直接按名引入：

- **通用基础控件 (`src/components/ui/`)**：
  - `AppButton`（支持 `variant: 'default' | 'primary' | 'danger' | 'ghost'`，`size: 'xs' | 'sm' | 'md'`）
  - `IconButton`（紧凑方形图标按钮，内置可选 `tooltip` 属性）
  - `AppInput` / `SearchFilterInput`（带工程前缀的紧凑输入框）
  - `NumberStepper`（用于并联建筑台数 `×1 ~ ×64`、轨道半径等数值调节）
  - `AppSelect`（统一下拉选择器）
  - `AppSwitch` & `AppTabs`（工程方格风开关与分段页签）
  - `StateTag`（`teal | blue | orange | red | purple | muted` 六色状态小徽章）
  - `KvRow`（左右对齐等宽键值对行组件）
  - `SegmentedBar`（10 格分段式工业缓冲/进度条组件）
  - `ModuleBox`（带 `EN // 中文` 标题栏与右上角状态位的通用面板容器）
- **全局浮层与反馈组件 (`src/components/ui/`)**：
  - `AppDialog`、`ConfirmDialog`（含 `confirm()` 命令式调用）
  - `AppDrawer`
  - `AppPopover`
  - `AppDropdownMenu`、`AppContextMenu`
  - `AppTooltip`
  - `AppToaster` + `toast` 工具函数
- **画布专属通用组件 (`src/canvas/components/`)**：
  - `EngineeringNodeShell`、`EngineeringHandle`、`CanvasToolbar`

---

## 6. 性能与代码分层红线（继承自技术栈规划）

1. **严禁高频数据污染拓扑状态**：每秒跳动的实时库存、效率、功率严禁写入 React Flow 的 `nodes` / `edges` 对象，必须存放于 `useRuntimeStore` 中由节点内部通过 `nodeId` 细粒度订阅。
2. **自定义节点强制 `React.memo`**：所有画布节点组件必须包裹 `React.memo`，并开启 React Flow 的 `onlyRenderVisibleElements`。
3. **仿真核心零 UI 依赖**：`src/engine/` 目录下严禁引入任何 `react`、`@xyflow/react` 或 `window` / `document` API，确保计算逻辑 100% 可在 Web Worker 与 Vitest 无头测试中独立运行。
