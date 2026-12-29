import type { RobotModelId } from '@yq-edu/shared';

export interface SecondarySimTrack {
  track_id: 'track_junior_foundation' | 'track_junior_control' | 'track_senior_engineering';
  title: string;
  grade_band: string;
  hardware_requirement: string;
  python_default: boolean;
  core_goal: string;
  subject_links: string[];
  recommended_unit_ids: string[];
  key_experiments: string[];
}

export interface VirtualRobotSpec {
  model_id: RobotModelId;
  name: string;
  form_factor: string;
  dof: string;
  virtual_sensors: string[];
  sim_capabilities: string[];
  physics_links: string[];
  ideal_for: string;
}

/**
 * 面向初高中无真机实训教室的三大纯 3D 虚拟仿真实验轨道。
 */
export const SECONDARY_SIM_TRACKS: SecondarySimTrack[] = [
  {
    track_id: 'track_junior_foundation',
    title: '初中零硬件入门轨 · 3D 感知与控制闭环',
    grade_band: '初中 7–8 年级（无需实体机器人）',
    hardware_requirement: '纯浏览器 3D 虚拟实验台（零硬件）',
    python_default: true,
    core_goal: '通过 3D 场景坐标系、LiDAR 距离扇面与机械臂激光对准，理解「感知—判断—行动—反馈」闭环与单变量对照法。',
    subject_links: ['数学：平面/空间直角坐标系', '物理：速度、路程与惯性制动', '信息科技：《物联网实践与探索》'],
    recommended_unit_ids: ['BASE-XQ-01', 'BASE-XQ-02', 'BASE-XQ-03', 'BASE-XY-01', 'BASE-CC-01', 'BASE-CC-02'],
    key_experiments: [
      '直线路径碰撞复现与绕行点坐标规划',
      '速度与安全距离单变量对照实验',
      '六轴机械臂抓取高度有效区间（1–3 cm）阈值测试',
    ],
  },
  {
    track_id: 'track_junior_control',
    title: '初中算法与 Python 衔接轨 · 状态机与多模态感知',
    grade_band: '初中 8–9 年级（竞赛与信息素养衔接）',
    hardware_requirement: '纯浏览器 3D 虚拟实验台 + Python 实时对照',
    python_default: true,
    core_goal: '掌握循环调度、颜色/仪表/标识数字化识别与 if/else 条件分支，从图形化积木平稳过渡到 Python 控制流。',
    subject_links: ['信息科技：《身边的算法》与分支/循环结构', '物理：光学颜色特征与压力仪表读数', '赛事衔接：蓝桥杯青少组 / 信息素养大赛'],
    recommended_unit_ids: ['BASE-XY-03', 'BASE-XQ-04', 'BASE-XQ-05', 'BASE-XY-05', 'BASE-CC-04', 'BASE-CC-05', 'BASE-KT-05'],
    key_experiments: [
      '指定装卸工位协议验证与循环往返效率对比',
      '消防栓仪表读数异常检测与条件响应分支',
      '单步调试追踪 blockId 与 Python 代码行同步高亮',
    ],
  },
  {
    track_id: 'track_senior_engineering',
    title: '高中系统建模与多目标优化轨 · 安全护栏与工程权衡',
    grade_band: '高中 高一–高二（通用技术 / 信息技术 / 课题研究）',
    hardware_requirement: '纯浏览器 3D 虚拟实验台 + 双屏轨迹对比 + 指标加权',
    python_default: true,
    core_goal: '在动态障碍与多约束条件下，用加权评分模型权衡效率与零碰撞安全，设计确定性安全护栏并养成负责任的 AI 工程意识。',
    subject_links: ['高中信息技术：《数据与计算》《人工智能初步》', '数学：多目标加权模型与统筹规划', '通用技术：系统分析、控制与工程伦理'],
    recommended_unit_ids: ['BASE-XQ-06', 'BASE-XY-06', 'BASE-CC-06', 'BASE-KT-06', 'PARK-01', 'PARK-04'],
    key_experiments: [
      '动态行人穿越场景下停等礼让与超时边界测试',
      '完成度 / 用时 / 无碰撞三权重组合对策略的影响',
      '对比双屏参考轨迹与自建方案的耗时及碰撞数据，并导出定量复盘报告',
    ],
  },
];

/**
 * 平台内置 4 类纯虚拟机器人数字孪生本体规格说明，供无真机学校替代硬件认知课使用。
 */
export const VIRTUAL_ROBOT_SPECS: VirtualRobotSpec[] = [
  {
    model_id: 'QUAD-GO2',
    name: '四足巡检机器狗',
    form_factor: '四足仿生移动平台（数字孪生模型）',
    dof: '12 关节等价步态运动学（4 腿 × 髋/膝联动）',
    virtual_sensors: ['前向 2D 激光雷达扇面（实时测距与锁定）', '前置视觉拍照相机（巡检取证）', '仪表与安全标识识别模块'],
    sim_capabilities: ['地面导航与动态航向控制', '静态绕行与动态行人停等礼让', '装卸工位协议约束校验'],
    physics_links: ['步态周期与推进速度', '制动距离与惯性安全余量', '非结构化地形构型优势'],
    ideal_for: '小区巡检、校园安防、公园绿道与综合多目标优化实验',
  },
  {
    model_id: 'ARM-SO101',
    name: '六轴桌面协作机械臂',
    form_factor: '固定基座串联多关节机械臂',
    dof: '4 轴核心教学联动（基座/大臂/小臂/腕部）+ 夹爪',
    virtual_sensors: ['末端垂直激光对准器（实时高度 cm 遥测）', '颜色视觉分类传感器', '可达工作空间边界检测'],
    sim_capabilities: ['逆运动学（IK）目标解算', '有效高度区间（1–3 cm）抓空/碰台判定', '红蓝双色条件分拣'],
    physics_links: ['极坐标/三维空间坐标映射', '力矩与活动半径约束', '阈值区间判断与容错设计'],
    ideal_for: '仓储包裹分拣、居家桌面收纳与视觉条件分支实验',
  },
  {
    model_id: 'BIPED-MICRODUCK',
    name: '双足仿生互动机器人',
    form_factor: '小型双足人形/仿生平台（扩展包）',
    dof: '双腿交替步态 + 头部俯仰 + 双翼摆动',
    virtual_sensors: ['前向安全距离检测', '视觉目标识别与场景巡检'],
    sim_capabilities: ['点头、拍翼、打招呼动作原语', '校园与家庭互动导览编排', '人机协同礼让节奏控制'],
    physics_links: ['质心投影与支撑面稳定性', '动作节奏时序编排', '人机交互安全与伦理'],
    ideal_for: '校园导览、无障碍陪护与服务机器人伦理思辨',
  },
  {
    model_id: 'WHEEL-FHL',
    name: '双轮平衡自主导航车',
    form_factor: '差速双轮高速机动平台（扩展包）',
    dof: '双轮差速驱动 + 原地转向 + 警示灯反馈',
    virtual_sensors: ['激光测距安全扇面', '工位停靠与里程估计'],
    sim_capabilities: ['原地转向、巡航与警示闪灯控制', '仓储高效往返调度', '速度与转弯半径效率对照'],
    physics_links: ['差速转向几何学', '轮速、角速度与摩擦力约束', '高效物流路径规划'],
    ideal_for: '智能仓储搬运、循环算法效率与动态避障对照实验',
  },
];
