/**
 * NF-11：界面文案集中管理（一期简体中文，预留二期英文扩展结构）
 */
export type Locale = 'zh-CN';

export const APP_VERSION = '1.0.3';
export const RUNTIME_VERSION = '1.0.0';
export const CURRICULUM_VERSION_DEFAULT = '课程库 2027 春季';

export const MESSAGES_ZH_CN = {
  brand: {
    name: 'YQ Arena OS 教育版',
    company: '珠海元企科技有限公司',
    tagline: '空间智能 · 具身智能科创实训平台',
    tierMaker: '科创教室',
    modeGuided: '引导模式',
  },
  roles: {
    student: '学生端',
    teacher: '教师端',
    admin: '管理员',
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
    navClasses: '班级',
    navLibrary: '课程库',
    navPrep: '备课',
    navClassroom: '课堂',
    navPortfolio: '档案',
    navBatch: '研学批次',
    navSettings: '设置',
  },
  admin: {
    navLicense: '授权',
    navTeachers: '教师账号',
    navSeats: '机位登记',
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

export function tGrade(grade: string): string {
  return (MESSAGES_ZH_CN.grades as Record<string, string>)[grade] ?? grade;
}

export function tOutcome(outcome: string): string {
  return (MESSAGES_ZH_CN.outcomes as Record<string, string>)[outcome] ?? outcome;
}

export function tWorkStatus(status: string): string {
  return (MESSAGES_ZH_CN.workStatus as Record<string, string>)[status] ?? status;
}
