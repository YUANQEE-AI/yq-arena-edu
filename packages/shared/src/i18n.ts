/**
 * NF-11 / PRD V2.0：界面文案与国际化框架（支持 zh-CN / en-US 切换与海外出海预留）
 */
export type Locale = 'zh-CN' | 'en-US';

export const APP_VERSION = '2.0.0';
export const RUNTIME_VERSION = '2.0.0';
export const CURRICULUM_VERSION_DEFAULT = '课程库 2027 春季 V2.0';
export const DEFAULT_STUDENT_SEATS = 45;
export const MAX_STUDENT_SEATS = 120;

export const MESSAGES_ZH_CN = {
  brand: {
    name: 'YQ Arena OS 具身智能教育实训平台',
    shortName: 'YQ Arena OS',
    subtitle: '具身智能教育实训平台',
    company: '珠海元企科技有限公司',
    tagline: '纯浏览器免安装 · 45 席标准整班 · 100% 离线校内实训平台',
    tierMaker: '科创教室',
    modeGuided: '引导模式',
  },
  roles: {
    student: '学生端',
    teacher: '教师端',
    admin: '管理员',
    showcase: '大屏展演看板',
  },
  licenseTypes: {
    perpetual: '买断永久版（EDU-H1）',
    subscription: '0 押金轻量年租版（EDU-S1）',
    metered: '研学与 430 课后计次版（EDU-Y1）',
    demo: '代理商便携演示盒（DEMO-KIT）',
  },
  billingModes: {
    study_tour: '研学体验模式（1 点 = 1 人·次，10 分钟内退座免扣）',
    afterschool_430: '公办 430 课后社团模式（1 点 = 1 生·4 课时）',
  },
  student: {
    confirmStart: '是我，开始',
    notMeHint: '不是我？请举手告诉老师',
    enterByCode: '用班级码进入',
    raiseHand: '举手求助',
    cancelHand: '已举手（点此取消）',
    understood: '我看懂了',
    taskCard: '任务卡',
    submitWork: '提交作品',
    submittedWork: '已提交',
    run: '运行',
    pause: '暂停',
    resume: '继续',
    reset: '重置',
    undo: '撤销',
    redo: '重做',
    clear: '清空',
    readAloud: '点读',
    pauseOverlayTitle: '请看老师',
    pauseOverlaySub: '老师暂停了课堂，等老师说开始再继续',
    retry: '再试一次',
    watchReplay: '看回放',
    encourageHint: '试试改一个数字，看看会怎样',
    changedParamLegend: '橙色为这次改的参数',
  },
  teacher: {
    navClasses: '班级与排座',
    navLibrary: '课程库',
    navPrep: '备课与课标',
    navClassroom: '课堂总控',
    navPortfolio: '学习档案',
    navBatch: '研学 / 430 计次',
    navSettings: '设置与授权',
  },
  admin: {
    navLicense: '授权与点卡',
    navTeachers: '教师账号',
    navSeats: '机位与认座',
    navPacks: '课程包与更新',
    navBackup: '备份与恢复',
    navData: '数据与删除',
    navLogs: '日志与诊断',
  },
  grades: {
    excellent: '优秀',
    good: '良好',
    keep_going: '加油',
  },
  outcomes: {
    completed: '完成',
    incomplete: '未完成',
    collision: '碰撞',
    timeout: '超时',
    aborted: '中止',
  },
  workStatus: {
    not_started: '未开始',
    editing: '编辑中',
    running: '运行中',
    completed: '已完成',
    submitted: '已提交',
    returned: '已退回',
    pending_sync: '待补传',
  },
} as const;

export const MESSAGES_EN_US = {
  brand: {
    name: 'YQ Arena OS Embodied AI Education Platform',
    shortName: 'YQ Arena OS',
    subtitle: 'Embodied AI Education Platform',
    company: 'Zhuhai YuanQee Technology Co., Ltd.',
    tagline: 'Zero-Install Browser WebGL · 45-Seat Classroom · 100% Offline LAN',
    tierMaker: 'Maker Classroom',
    modeGuided: 'Guided Mode',
  },
  roles: {
    student: 'Student',
    teacher: 'Teacher',
    admin: 'Admin',
    showcase: 'Big-Screen Showcase',
  },
  licenseTypes: {
    perpetual: 'Perpetual Edition (EDU-H1)',
    subscription: 'Zero-Deposit Annual Subscription (EDU-S1)',
    metered: 'Study Tour & After-School Metered (EDU-Y1)',
    demo: 'Partner Portable Demo Kit (DEMO-KIT)',
  },
  billingModes: {
    study_tour: 'Study Tour Mode (1 pt = 1 student session, 10-min grace)',
    afterschool_430: 'After-School Club Mode (1 pt = 4 student lessons)',
  },
  student: {
    confirmStart: "That's Me, Start",
    notMeHint: 'Not you? Raise your hand to ask the teacher',
    enterByCode: 'Join with Class Code',
    raiseHand: 'Raise Hand',
    cancelHand: 'Hand Raised (Cancel)',
    understood: 'Got It',
    taskCard: 'Task Card',
    submitWork: 'Submit',
    submittedWork: 'Submitted',
    run: 'Run',
    pause: 'Pause',
    resume: 'Resume',
    reset: 'Reset',
    undo: 'Undo',
    redo: 'Redo',
    clear: 'Clear',
    readAloud: 'Read Aloud',
    pauseOverlayTitle: 'Look at the Teacher',
    pauseOverlaySub: 'Class is paused. Wait for the teacher to resume.',
    retry: 'Try Again',
    watchReplay: 'Replay',
    encourageHint: 'Try changing one number and see what happens',
    changedParamLegend: 'Orange indicates the parameter changed in this run',
  },
  teacher: {
    navClasses: 'Classes',
    navLibrary: 'Curriculum',
    navPrep: 'Lesson Prep',
    navClassroom: 'Classroom',
    navPortfolio: 'Portfolios',
    navBatch: 'Metered Batches',
    navSettings: 'Settings',
  },
  admin: {
    navLicense: 'License & Points',
    navTeachers: 'Teachers',
    navSeats: 'Seat Mapping',
    navPacks: 'Packs & Updates',
    navBackup: 'Backup & Restore',
    navData: 'Data Erasure',
    navLogs: 'Logs & Diagnostics',
  },
  grades: {
    excellent: 'Excellent',
    good: 'Good',
    keep_going: 'Keep Going',
  },
  outcomes: {
    completed: 'Completed',
    incomplete: 'Incomplete',
    collision: 'Collision',
    timeout: 'Timeout',
    aborted: 'Aborted',
  },
  workStatus: {
    not_started: 'Not Started',
    editing: 'Editing',
    running: 'Running',
    completed: 'Completed',
    submitted: 'Submitted',
    returned: 'Returned',
    pending_sync: 'Pending Sync',
  },
} as const;

export function getMessages(locale: Locale = 'zh-CN') {
  return locale === 'en-US' ? MESSAGES_EN_US : MESSAGES_ZH_CN;
}

export function tGrade(grade: string, locale: Locale = 'zh-CN'): string {
  const dict = getMessages(locale).grades as Record<string, string>;
  return dict[grade] ?? grade;
}

export function tOutcome(outcome: string, locale: Locale = 'zh-CN'): string {
  const dict = getMessages(locale).outcomes as Record<string, string>;
  return dict[outcome] ?? outcome;
}

export function tWorkStatus(status: string, locale: Locale = 'zh-CN'): string {
  const dict = getMessages(locale).workStatus as Record<string, string>;
  return dict[status] ?? status;
}

export function tLicenseType(type: string, locale: Locale = 'zh-CN'): string {
  const dict = getMessages(locale).licenseTypes as Record<string, string>;
  return dict[type] ?? type;
}

export function tBillingMode(mode: string, locale: Locale = 'zh-CN'): string {
  const dict = getMessages(locale).billingModes as Record<string, string>;
  return dict[mode] ?? mode;
}
