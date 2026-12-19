# 初高中无真机 3D 虚拟仿真具身智能课程沉淀文档

本文档记录 `YQ Arena OS 具身智能教育实训平台` 面向 **初中（7–9 年级）与高中（10–12 年级）无实体机器人教室** 沉淀的课程体系、虚拟硬件规格、学期套餐与代码模块边界。

## 一、定位与核心支柱

在没有实体机器人硬件的条件下，依托 **纯浏览器 3D 虚拟仿真 + 确定性运动学内核（`@yq-edu/sim-engine`）** 完成完整的「感知—判断—行动—反馈」实验闭环：

1. **零真机 3D 虚拟实验台**：45–90 席机房浏览器直开，零耗损、可无限次复现（10× 确定性一致验证）。
2. **实时传感器与物理约束可视化**：内置 LiDAR 2D 扫掠扇面、障碍锁定射线、机械臂末端垂直激光对准与距离遥测。
3. **积木 ↔ Python 双向实时对照**：L3–L4 单元及初高中学期套餐默认展开 Python 对照面板，支持运行高亮与点击联动。
4. **单步调试与单变量对照复盘**：实验前预测 → 逐块单步调试 → 倍速播放 → 双屏参考轨迹对比 → PNG/A4 实训报告导出。

## 二、三大初高中无真机实训轨道（`SECONDARY_SIM_TRACKS`）

| 轨道 ID | 学段 | 核心目标 | 推荐单元 |
|---|---|---|---|
| `track_junior_foundation` | 初中 7–8 年级 | 3D 坐标、LiDAR 测距编码、机械臂 IK 高度区间与绕行闭环 | `BASE-XQ-01/02/03`, `BASE-XY-01`, `BASE-CC-01/02` |
| `track_junior_control` | 初中 8–9 年级 | 循环调度、仪表/颜色/标识识别、`if/else` 状态机与 Python 衔接 | `BASE-XY-03`, `BASE-XQ-04/05`, `BASE-XY-05`, `BASE-CC-04/05`, `BASE-KT-05` |
| `track_senior_engineering` | 高中 高一–高二 | 动态行人冲突消解、确定性安全护栏、多目标权重博弈与伦理审查 | `BASE-XQ-06`, `BASE-XY-06`, `BASE-CC-06`, `BASE-KT-06`, `PARK-01/04` |

## 三、4 类虚拟机器人数字孪生本体（`VIRTUAL_ROBOT_SPECS`）

| 模型 ID | 名称 | 核心自由度 | 虚拟传感器 | 对应中学学科知识点 |
|---|---|---|---|---|
| `QUAD-GO2` | 四足巡检机器狗 | 12 关节等价步态 | 前向 2D LiDAR 扇面、前置拍照相机、仪表/标识识别 | 速度—制动惯性、坐标系导航、闭环反馈 |
| `ARM-SO101` | 六轴桌面协作机械臂 | 4 轴联动 + 夹爪 | 末端垂直激光测高、颜色视觉分类、工作空间边界检测 | 三维坐标、逆运动学可达域、阈值区间判定 |
| `BIPED-MICRODUCK` | 双足仿生互动机器人 | 双腿 + 头部 + 双翼 | 前向安全测距、视觉目标识别 | 质心与支撑面稳定性、时序动作与人机伦理 |
| `WHEEL-FHL` | 双轮平衡自主导航车 | 差速双轮 + 警示灯 | 激光测距安全扇面、工位里程估计 | 差速几何、轮速/摩擦力约束、循环调度优化 |

## 四、一键学期套餐（`SEMESTER_PLAN_TEMPLATES`）

- **`junior_high_intro`**（新增主推）：初中 10 课时 · 无真机具身智能入门与 3D 闭环控制（全程默认 Python 对照）。
- **`senior_high`**（新增主推）：高中 10 课时 · 具身智能系统建模、Python 映射与多目标优化（全程默认 Python 对照）。
- **`junior_high`** / **`grade_5_6`** / **`grade_3_4`**：完整保留既有模板 ID，兼容已有课程计划与导出报表。

## 五、模块化源码结构

- **`packages/curriculum/src/`**：
  - `framework.ts`：`CURRICULUM_FRAMEWORK` 五维知识体系、六阶学段与无真机支柱
  - `secondary-sim-tracks.ts`：`SECONDARY_SIM_TRACKS` & `VIRTUAL_ROBOT_SPECS`
  - `semester-templates.ts`：5 套 10 课时一键学期套餐
  - `lessons/handcrafted.ts` + `lessons/builder.ts`：核心精编课例与 48 单元教案生成器
  - `units/unit-factory.ts` + `units/base-units.ts` + `units/expansion-units.ts` + `units/replay-cache.ts`
- **`apps/server/src/`**：`context.ts` + `routes/{ws,discovery-seats,auth,student,curriculum-resources,classes-plans,sessions-showcase,records-exports,admin}.ts` + 薄装配入口 `app.ts`
- **`apps/client/src/pages/student/`**：`StudentFlow.tsx` 主协调器 + 类型/工具 + 6 个流程视图 + 结果弹窗 + 课程抽屉 + 遮罩层
- **`apps/client/src/pages/teacher/`**：`TeacherPortal.tsx` 主协调器 + 类型 + 6 个标签页模块 + 课件模态框 + 通用弹窗集合
