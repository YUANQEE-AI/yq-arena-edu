import type { DifficultyLevel } from '@yq-edu/shared';

export interface SemesterPlanTemplate {
  template_id: 'junior_high_intro' | 'senior_high' | 'junior_high' | 'grade_5_6' | 'grade_3_4';
  title: string;
  grade_band: string;
  total_lessons: number;
  policy_alignment: string;
  description: string;
  lessons: Array<{
    lesson_no: number;
    title: string;
    unit_id: string;
    level: DifficultyLevel;
    enable_python_view: boolean;
    focus_point: string;
  }>;
}

/**
 * PRD V2.0 TE-21 & 初高中无真机虚拟仿真主推学期套餐。
 * 置顶初中入门轨与高中系统优化轨，并完整保留既有模板 ID 确保历史计划与测试 100% 兼容。
 */
export const SEMESTER_PLAN_TEMPLATES: SemesterPlanTemplate[] = [
  {
    template_id: 'junior_high_intro',
    title: '初中 10 课时 · 无真机具身智能入门与 3D 闭环控制',
    grade_band: '初中（7–8 年级 · 零硬件推荐）',
    total_lessons: 10,
    policy_alignment: '义务教育信息科技课程标准（第四学段）+ 初中无真机 3D 虚拟仿真实验轨',
    description: '面向没有实体机器人的初一、初二课堂，全程默认开启「积木 ↔ Python 实时对照」，内容涵盖空间坐标、激光避障、机械臂逆运动学与仪表读数状态机。',
    lessons: [
      { lesson_no: 1, title: '第 1 课时 · 3D 坐标与顺序指令：门岗到车棚', unit_id: 'BASE-XQ-01', level: 2, enable_python_view: true, focus_point: '四足构型认知与顺序执行' },
      { lesson_no: 2, title: '第 2 课时 · 激光测距与制动边界：绕开快递箱', unit_id: 'BASE-XQ-02', level: 2, enable_python_view: true, focus_point: 'LiDAR 距离编码与绕行' },
      { lesson_no: 3, title: '第 3 课时 · 安全与效率权衡：巡检三个点位', unit_id: 'BASE-XQ-03', level: 3, enable_python_view: true, focus_point: '单变量调参与闭环控制' },
      { lesson_no: 4, title: '第 4 课时 · 校园导览建模：走廊西口到旗台', unit_id: 'BASE-XY-01', level: 2, enable_python_view: true, focus_point: '航点序列与 Python 映射' },
      { lesson_no: 5, title: '第 5 课时 · 视觉标识识别与条件留证', unit_id: 'BASE-XY-03', level: 3, enable_python_view: true, focus_point: '识别特征与分支响应' },
      { lesson_no: 6, title: '第 6 课时 · 机械臂可达空间与有效高度区间', unit_id: 'BASE-CC-01', level: 2, enable_python_view: true, focus_point: 'IK 高度容差区间实测' },
      { lesson_no: 7, title: '第 7 课时 · 颜色数字化编码与双色分拣', unit_id: 'BASE-CC-02', level: 3, enable_python_view: true, focus_point: 'RGB 分类与 if/else 分流' },
      { lesson_no: 8, title: '第 8 课时 · 客厅障碍绕行与安全守卫', unit_id: 'BASE-KT-02', level: 2, enable_python_view: true, focus_point: '室内窄道安全距离实验' },
      { lesson_no: 9, title: '第 9 课时 · 视觉目标检索与状态记录', unit_id: 'BASE-KT-04', level: 3, enable_python_view: true, focus_point: '目标检测与状态反馈' },
      { lesson_no: 10, title: '第 10 课时 · 综合实战：消防栓仪表读取与告警', unit_id: 'BASE-XQ-05', level: 3, enable_python_view: true, focus_point: 'read_meter 传感判断与复盘' },
    ],
  },
  {
    template_id: 'senior_high',
    title: '高中 10 课时 · 具身智能系统建模、Python 映射与多目标优化',
    grade_band: '高中（高一–高二 · 零硬件推荐）',
    total_lessons: 10,
    policy_alignment: '普通高中信息技术课程标准（人工智能初步与通用技术）+ 高中无真机系统工程轨',
    description: '面向高中信息科技/通用技术/科创社团，全程开启 Python 实时对照与评价权重面板，涵盖工位互锁、循环调度、动态行人礼让、多目标权衡与安全伦理审查。',
    lessons: [
      { lesson_no: 1, title: '第 1 课时 · 工位互锁协议建模与 Python 映射', unit_id: 'BASE-XQ-04', level: 3, enable_python_view: true, focus_point: '状态前置校验与异常诊断' },
      { lesson_no: 2, title: '第 2 课时 · 社区仪表监测与条件状态转移', unit_id: 'BASE-XQ-05', level: 3, enable_python_view: true, focus_point: '传感阈值与状态机控制' },
      { lesson_no: 3, title: '第 3 课时 · 校园消防柜压力多点巡查系统', unit_id: 'BASE-XY-05', level: 3, enable_python_view: true, focus_point: '多点传感采样与异常响应' },
      { lesson_no: 4, title: '第 4 课时 · 仓储循环调度算法与吞吐效率分析', unit_id: 'BASE-CC-04', level: 3, enable_python_view: true, focus_point: 'for 循环重构与效率对比' },
      { lesson_no: 5, title: '第 5 课时 · 机械臂双路视觉分拣决策算法', unit_id: 'BASE-CC-05', level: 3, enable_python_view: true, focus_point: 'if_else 鲁棒性与边界测试' },
      { lesson_no: 6, title: '第 6 课时 · 居家视觉目标检索与状态变量建模', unit_id: 'BASE-KT-05', level: 3, enable_python_view: true, focus_point: '多状态变量与条件控制' },
      { lesson_no: 7, title: '第 7 课时 · 动态行人冲突消解与确定性安全护栏', unit_id: 'BASE-XQ-06', level: 4, enable_python_view: true, focus_point: '动态避险与三权重评分优化' },
      { lesson_no: 8, title: '第 8 课时 · 全校园综合巡检系统级优化实验', unit_id: 'BASE-XY-06', level: 4, enable_python_view: true, focus_point: '效率—安全帕累托权衡' },
      { lesson_no: 9, title: '第 9 课时 · 智慧仓储多任务盘点与调度优化', unit_id: 'BASE-CC-06', level: 4, enable_python_view: true, focus_point: '工业调度约束与定量复盘' },
      { lesson_no: 10, title: '第 10 课时 · 综合课题答辩：安全护栏与伦理审查', unit_id: 'BASE-KT-06', level: 4, enable_python_view: true, focus_point: '综合报告导出与伦理思辨' },
    ],
  },
  {
    template_id: 'junior_high',
    title: '初中 10 课时 · 具身智能算法、Python 衔接与多目标优化',
    grade_band: '初中（第四学段 · 7–9 年级）',
    total_lessons: 10,
    policy_alignment: '教育部义务教育信息科技新课标（第四学段·智能系统） + 广东省 AI 教育“2+1”方案初中及白名单赛事衔接',
    description: '全学期默认开启「积木 / Python 代码实时对照」，覆盖条件分支、循环变量、传感器判别、动态障碍等待与多目标评分权重优化。',
    lessons: [
      { lesson_no: 1, title: '第 1 课时 · 物流搬运建模与 Python 代码映射', unit_id: 'BASE-XQ-04', level: 2, enable_python_view: true, focus_point: '积木语句与 Python API 一一对照' },
      { lesson_no: 2, title: '第 2 课时 · 循环调度与代码结构分析', unit_id: 'BASE-CC-04', level: 3, enable_python_view: true, focus_point: 'for 循环效率与路径缩短' },
      { lesson_no: 3, title: '第 3 课时 · 传感器反馈与仪表状态判别', unit_id: 'BASE-XQ-05', level: 3, enable_python_view: true, focus_point: 'read_meter 与 if 条件分支' },
      { lesson_no: 4, title: '第 4 课时 · 校园消防柜压力自动巡查系统', unit_id: 'BASE-XY-05', level: 3, enable_python_view: true, focus_point: '多点传感采集与异常响应' },
      { lesson_no: 5, title: '第 5 课时 · 机械臂视觉分拣条件分支算法', unit_id: 'BASE-CC-05', level: 3, enable_python_view: true, focus_point: 'if_else 双路分拣控制' },
      { lesson_no: 6, title: '第 6 课时 · 居家视觉目标检索与状态变量', unit_id: 'BASE-KT-05', level: 3, enable_python_view: true, focus_point: '视觉条件检索与变量计数' },
      { lesson_no: 7, title: '第 7 课时 · 动态避障与多目标评分优化', unit_id: 'BASE-XQ-06', level: 4, enable_python_view: true, focus_point: '动态障碍等待与权重权衡' },
      { lesson_no: 8, title: '第 8 课时 · 全校园综合巡检系统级优化', unit_id: 'BASE-XY-06', level: 4, enable_python_view: true, focus_point: '速度/安全/耗时多指标权衡' },
      { lesson_no: 9, title: '第 9 课时 · 智慧仓储盘点与调度优化实战', unit_id: 'BASE-CC-06', level: 4, enable_python_view: true, focus_point: '多任务仓储物流策略' },
      { lesson_no: 10, title: '第 10 课时 · 综合项目答辩：居家收纳与安全巡护', unit_id: 'BASE-KT-06', level: 4, enable_python_view: true, focus_point: '综合系统设计与大屏展演答辩' },
    ],
  },
  {
    template_id: 'grade_5_6',
    title: '五六年级 10 课时 · 过程与控制及智能调度',
    grade_band: '五、六年级（第三学段）',
    total_lessons: 10,
    policy_alignment: '教育部义务教育信息科技新课标（第三学段·过程与控制） + 广东省 AI 教育“2+1”方案小学高段',
    description: '围绕“输入—计算—输出”闭环控制、循环搬运、视觉颜色识别与参数调优设计，高阶课时可选开启 Python 代码对照。',
    lessons: [
      { lesson_no: 1, title: '第 1 课时 · 避障参数控制：绕开快递箱', unit_id: 'BASE-XQ-02', level: 2, enable_python_view: false, focus_point: '安全距离与速度权衡' },
      { lesson_no: 2, title: '第 2 课时 · 社区巡检控制：巡检三个点位', unit_id: 'BASE-XQ-03', level: 2, enable_python_view: false, focus_point: '多点位巡检与三次参数对比' },
      { lesson_no: 3, title: '第 3 课时 · 智慧物流：驿站快递运送', unit_id: 'BASE-XQ-04', level: 2, enable_python_view: false, focus_point: '装卸点状态约束' },
      { lesson_no: 4, title: '第 4 课时 · 校园标识视觉识别巡逻', unit_id: 'BASE-XY-03', level: 2, enable_python_view: false, focus_point: '标志识别与拍照留档' },
      { lesson_no: 5, title: '第 5 课时 · 智慧校园：图书角送书到教室', unit_id: 'BASE-XY-04', level: 2, enable_python_view: false, focus_point: '校园定点搬运任务' },
      { lesson_no: 6, title: '第 6 课时 · 机械臂双色包裹智能分拣', unit_id: 'BASE-CC-02', level: 2, enable_python_view: false, focus_point: '多目标颜色分类放置' },
      { lesson_no: 7, title: '第 7 课时 · 智慧仓储：装货点到卸货点', unit_id: 'BASE-CC-03', level: 2, enable_python_view: false, focus_point: '工业仓储搬运协议' },
      { lesson_no: 8, title: '第 8 课时 · 循环算法提效：往返运货两次', unit_id: 'BASE-CC-04', level: 2, enable_python_view: true, focus_point: 'repeat 循环与 Python 对照初识' },
      { lesson_no: 9, title: '第 9 课时 · 家庭视觉搜寻：寻找客厅红皮球', unit_id: 'BASE-KT-04', level: 2, enable_python_view: true, focus_point: '颜色感知定位' },
      { lesson_no: 10, title: '第 10 课时 · 传感器读数进阶：读取消防栓仪表', unit_id: 'BASE-XQ-05', level: 3, enable_python_view: true, focus_point: '仪表读取与条件分支实战' },
    ],
  },
  {
    template_id: 'grade_3_4',
    title: '三四年级 10 课时 · 具身智能启蒙与感知控制',
    grade_band: '三、四年级（第二学段）',
    total_lessons: 10,
    policy_alignment: '教育部义务教育信息科技新课标（第二学段） + 广东省中小学 AI 教育“2+1”方案小学中段',
    description: '面向小学三四年级零基础学生，从顺序指令、坐标点位、避障规则到机械臂抓取启蒙，10 课时覆盖 4 大核心场景。',
    lessons: [
      { lesson_no: 1, title: '第 1 课时 · 初识四足机器狗：门岗到车棚', unit_id: 'BASE-XQ-01', level: 1, enable_python_view: false, focus_point: '认识起点与顺序执行' },
      { lesson_no: 2, title: '第 2 课时 · 校园导览初体验：走廊西口到旗台', unit_id: 'BASE-XY-01', level: 1, enable_python_view: false, focus_point: '多点位直线规划' },
      { lesson_no: 3, title: '第 3 课时 · 校园环线巡逻与返回起点', unit_id: 'BASE-XY-02', level: 1, enable_python_view: false, focus_point: '闭合路线与安全回航' },
      { lesson_no: 4, title: '第 4 课时 · 认识机械臂：抓取第一个包裹', unit_id: 'BASE-CC-01', level: 1, enable_python_view: false, focus_point: '三维抓取高度调参' },
      { lesson_no: 5, title: '第 5 课时 · 智慧小管家：积木放回收纳盒', unit_id: 'BASE-KT-01', level: 1, enable_python_view: false, focus_point: '桌面机械臂精准放置' },
      { lesson_no: 6, title: '第 6 课时 · 家庭安全巡视：客厅绕茶几', unit_id: 'BASE-KT-02', level: 1, enable_python_view: false, focus_point: '绕障路线规划' },
      { lesson_no: 7, title: '第 7 课时 · 避障安全距离实验：绕开快递箱', unit_id: 'BASE-XQ-02', level: 2, enable_python_view: false, focus_point: '控制变量法对比三次结果' },
      { lesson_no: 8, title: '第 8 课时 · 小区多点巡检与自动拍照', unit_id: 'BASE-XQ-03', level: 2, enable_python_view: false, focus_point: '多点巡检与自动拍照' },
      { lesson_no: 9, title: '第 9 课时 · 视觉初探：识别校园安全标识牌', unit_id: 'BASE-XY-03', level: 2, enable_python_view: false, focus_point: '图像识别积木应用' },
      { lesson_no: 10, title: '第 10 课时 · 期末综合挑战：整理书桌三件套', unit_id: 'BASE-KT-03', level: 2, enable_python_view: false, focus_point: '多物品有序分拣展示' },
    ],
  },
];

export function getSemesterPlanTemplate(templateId: string): SemesterPlanTemplate | undefined {
  return SEMESTER_PLAN_TEMPLATES.find((t) => t.template_id === templateId);
}
