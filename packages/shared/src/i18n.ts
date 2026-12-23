/**
 * NF-11 / PRD V2.0：界面文案与多语言框架（支持简体中文 / 繁體中文 / Português / English）
 */
export type Locale = 'zh-CN' | 'zh-TW' | 'pt-PT' | 'en-US';

export interface LocaleMeta {
  code: Locale;
  /** BCP 47 tag for <html lang="..."> and per-option lang attributes */
  htmlLang: string;
  /** Native-script language name shown in language switchers */
  nativeLabel: string;
  /** Compact 1–2 char badge for dense toolbars */
  shortLabel: string;
  /** Preferred SpeechSynthesis language tag */
  speechLang: string;
}

export const SUPPORTED_LOCALES: readonly LocaleMeta[] = [
  { code: 'zh-CN', htmlLang: 'zh-Hans', nativeLabel: '简体中文', shortLabel: '简', speechLang: 'zh-CN' },
  { code: 'zh-TW', htmlLang: 'zh-Hant', nativeLabel: '繁體中文', shortLabel: '繁', speechLang: 'zh-TW' },
  { code: 'pt-PT', htmlLang: 'pt', nativeLabel: 'Português', shortLabel: 'PT', speechLang: 'pt-PT' },
  { code: 'en-US', htmlLang: 'en', nativeLabel: 'English', shortLabel: 'EN', speechLang: 'en-US' },
] as const;

export function normalizeLocale(input: string | null | undefined): Locale {
  if (!input) return 'zh-CN';
  const raw = input.trim().toLowerCase().replace('_', '-');
  if (raw === 'zh-tw' || raw === 'zh-hk' || raw === 'zh-mo' || raw.startsWith('zh-hant')) {
    return 'zh-TW';
  }
  if (raw === 'pt' || raw.startsWith('pt-')) {
    return 'pt-PT';
  }
  if (raw === 'en' || raw.startsWith('en-')) {
    return 'en-US';
  }
  return 'zh-CN';
}

export function getLocaleMeta(locale: Locale): LocaleMeta {
  return SUPPORTED_LOCALES.find((item) => item.code === locale) ?? SUPPORTED_LOCALES[0];
}

export const APP_VERSION = '2.0.0';
export const RUNTIME_VERSION = '2.0.0';
export const CURRICULUM_VERSION_DEFAULT = '课程库 2027 春季 V2.0';
export const DEFAULT_STUDENT_SEATS = 45;
export const MAX_STUDENT_SEATS = 120;

export const MESSAGES_ZH_CN = {
  brand: {
    name: 'YQ Arena 具身智能教育实训平台',
    shortName: 'YQ Arena',
    subtitle: '具身智能教育实训平台',
    company: '珠海元企科技有限公司',
    tagline: '45 席实训教室 · 校内局域网部署',
    tierMaker: '科创教室',
    modeGuided: '引导模式',
  },
  roles: {
    student: '学生端',
    teacher: '教师端',
    admin: '管理员',
    showcase: '大屏展演',
  },
  licenseTypes: {
    perpetual: '永久版（EDU-H1）',
    subscription: '年租版（EDU-S1）',
    metered: '计次版（EDU-Y1）',
    demo: '演示版（DEMO-KIT）',
  },
  billingModes: {
    study_tour: '研学体验（1 点 = 1 人·次，10 分钟内退座免扣）',
    afterschool_430: '430 课后社团（1 点 = 1 生·4 课时）',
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
  levels: {
    1: { title: '第一档', grades: '三、四年级', summary: '基础顺序积木，最多开放 1 个参数' },
    2: { title: '第二档', grades: '五、六年级', summary: '感知、搬运与重复，开放 1 至 2 个参数' },
    3: { title: '第三档', grades: '初中', summary: '条件判断与变量，可开启 Python 对照' },
    4: { title: '第四档', grades: '高中', summary: '完整控制流、自动得分与权重调节' },
  },
} as const;

export type SharedMessages = {
  brand: { [K in keyof typeof MESSAGES_ZH_CN.brand]: string };
  roles: { [K in keyof typeof MESSAGES_ZH_CN.roles]: string };
  licenseTypes: { [K in keyof typeof MESSAGES_ZH_CN.licenseTypes]: string };
  billingModes: { [K in keyof typeof MESSAGES_ZH_CN.billingModes]: string };
  student: { [K in keyof typeof MESSAGES_ZH_CN.student]: string };
  teacher: { [K in keyof typeof MESSAGES_ZH_CN.teacher]: string };
  admin: { [K in keyof typeof MESSAGES_ZH_CN.admin]: string };
  grades: { [K in keyof typeof MESSAGES_ZH_CN.grades]: string };
  outcomes: { [K in keyof typeof MESSAGES_ZH_CN.outcomes]: string };
  workStatus: { [K in keyof typeof MESSAGES_ZH_CN.workStatus]: string };
  levels: Record<1 | 2 | 3 | 4, { title: string; grades: string; summary: string }>;
};

export const MESSAGES_ZH_TW: SharedMessages = {
  brand: {
    name: 'YQ Arena 具身智能教育實訓平台',
    shortName: 'YQ Arena',
    subtitle: '具身智能教育實訓平台',
    company: '珠海元企科技有限公司',
    tagline: '45 席實訓教室 · 校內區域網部署',
    tierMaker: '科創教室',
    modeGuided: '引導模式',
  },
  roles: {
    student: '學生端',
    teacher: '教師端',
    admin: '管理員',
    showcase: '大屏展演',
  },
  licenseTypes: {
    perpetual: '永久版（EDU-H1）',
    subscription: '年租版（EDU-S1）',
    metered: '計次版（EDU-Y1）',
    demo: '演示版（DEMO-KIT）',
  },
  billingModes: {
    study_tour: '研學體驗（1 點 = 1 人·次，10 分鐘內退座免扣）',
    afterschool_430: '430 課後社團（1 點 = 1 生·4 課時）',
  },
  student: {
    confirmStart: '是我，開始',
    notMeHint: '不是我？請舉手告訴老師',
    enterByCode: '用班級碼進入',
    raiseHand: '舉手求助',
    cancelHand: '已舉手（點此取消）',
    understood: '我看懂了',
    taskCard: '任務卡',
    submitWork: '提交作品',
    submittedWork: '已提交',
    run: '執行',
    pause: '暫停',
    resume: '繼續',
    reset: '重設',
    undo: '復原',
    redo: '重做',
    clear: '清空',
    readAloud: '點讀',
    pauseOverlayTitle: '請看老師',
    pauseOverlaySub: '老師暫停了課堂，等老師說開始再繼續',
    retry: '再試一次',
    watchReplay: '看回放',
    encourageHint: '試試改一個數字，看看會怎樣',
    changedParamLegend: '橙色為這次改的參數',
  },
  teacher: {
    navClasses: '班級與排座',
    navLibrary: '課程庫',
    navPrep: '備課與課標',
    navClassroom: '課堂總控',
    navPortfolio: '學習檔案',
    navBatch: '研學 / 430 計次',
    navSettings: '設定與授權',
  },
  admin: {
    navLicense: '授權與點卡',
    navTeachers: '教師帳號',
    navSeats: '機位與認座',
    navPacks: '課程包與更新',
    navBackup: '備份與恢復',
    navData: '數據與刪除',
    navLogs: '日誌與診斷',
  },
  grades: {
    excellent: '優秀',
    good: '良好',
    keep_going: '加油',
  },
  outcomes: {
    completed: '完成',
    incomplete: '未完成',
    collision: '碰撞',
    timeout: '逾時',
    aborted: '中止',
  },
  workStatus: {
    not_started: '未開始',
    editing: '編輯中',
    running: '執行中',
    completed: '已完成',
    submitted: '已提交',
    returned: '已退回',
    pending_sync: '待補傳',
  },
  levels: {
    1: { title: '第一檔', grades: '三、四年級', summary: '基礎順序積木，最多開放 1 個參數' },
    2: { title: '第二檔', grades: '五、六年級', summary: '感知、搬運與重複，開放 1 至 2 個參數' },
    3: { title: '第三檔', grades: '初中', summary: '條件判斷與變數，可開啟 Python 對照' },
    4: { title: '第四檔', grades: '高中', summary: '完整控制流、自動得分與權重調節' },
  },
};

export const MESSAGES_PT_PT: SharedMessages = {
  brand: {
    name: 'YQ Arena Plataforma de Robótica Incorporada (Educação)',
    shortName: 'YQ Arena',
    subtitle: 'Plataforma de Robótica Incorporada',
    company: 'Zhuhai YuanQee Technology Co., Ltd.',
    tagline: 'Sala de 45 Lugares · Rede Local Escolar',
    tierMaker: 'Sala Maker',
    modeGuided: 'Modo Guiado',
  },
  roles: {
    student: 'Aluno',
    teacher: 'Professor',
    admin: 'Administrador',
    showcase: 'Ecrã da Sala',
  },
  licenseTypes: {
    perpetual: 'Perpétua (EDU-H1)',
    subscription: 'Subscrição Anual (EDU-S1)',
    metered: 'Por Créditos (EDU-Y1)',
    demo: 'Demonstração (DEMO-KIT)',
  },
  billingModes: {
    study_tour: 'Visita de Estudo (1 pt = 1 sessão/aluno, 10 min de tolerância)',
    afterschool_430: 'Clube Extracurricular (1 pt = 4 aulas/aluno)',
  },
  student: {
    confirmStart: 'Sou eu, começar',
    notMeHint: 'Não és tu? Levanta a mão e chama o professor',
    enterByCode: 'Entrar com Código da Turma',
    raiseHand: 'Pedir Ajuda',
    cancelHand: 'Mão Levantada (Cancelar)',
    understood: 'Percebi',
    taskCard: 'Ficha de Tarefa',
    submitWork: 'Submeter',
    submittedWork: 'Submetido',
    run: 'Executar',
    pause: 'Pausar',
    resume: 'Retomar',
    reset: 'Repor',
    undo: 'Desfazer',
    redo: 'Refazer',
    clear: 'Limpar',
    readAloud: 'Ler em Voz Alta',
    pauseOverlayTitle: 'Atenção ao Professor',
    pauseOverlaySub: 'O professor pausou a aula. Aguarda indicação para continuar.',
    retry: 'Tentar Novamente',
    watchReplay: 'Ver Repetição',
    encourageHint: 'Experimenta alterar um número e vê o que acontece',
    changedParamLegend: 'Laranja indica o parâmetro alterado nesta execução',
  },
  teacher: {
    navClasses: 'Turmas e Lugares',
    navLibrary: 'Currículo',
    navPrep: 'Planificação',
    navClassroom: 'Controlo de Aula',
    navPortfolio: 'Portefólios',
    navBatch: 'Sessões / Créditos',
    navSettings: 'Definições e Licença',
  },
  admin: {
    navLicense: 'Licença e Créditos',
    navTeachers: 'Docentes',
    navSeats: 'Postos e Lugares',
    navPacks: 'Pacotes e Atualizações',
    navBackup: 'Cópias e Restauro',
    navData: 'Gestão de Dados',
    navLogs: 'Registos e Diagnóstico',
  },
  grades: {
    excellent: 'Excelente',
    good: 'Bom',
    keep_going: 'Continua',
  },
  outcomes: {
    completed: 'Concluído',
    incomplete: 'Incompleto',
    collision: 'Colisão',
    timeout: 'Tempo Esgotado',
    aborted: 'Interrompido',
  },
  workStatus: {
    not_started: 'Não Iniciado',
    editing: 'Em Edição',
    running: 'Em Execução',
    completed: 'Concluído',
    submitted: 'Submetido',
    returned: 'Devolvido',
    pending_sync: 'Sinc. Pendente',
  },
  levels: {
    1: { title: 'Nível 1', grades: '3.º–4.º ano', summary: 'Blocos sequenciais básicos, até 1 parâmetro aberto' },
    2: { title: 'Nível 2', grades: '5.º–6.º ano', summary: 'Perceção, transporte e ciclos, 1 a 2 parâmetros abertos' },
    3: { title: 'Nível 3', grades: 'Ensino Básico (7.º–9.º)', summary: 'Condicionais e variáveis, com vista Python paralela' },
    4: { title: 'Nível 4', grades: 'Ensino Secundário', summary: 'Fluxo completo, pontuação automática e pesos ajustáveis' },
  },
};

export const MESSAGES_EN_US: SharedMessages = {
  brand: {
    name: 'YQ Arena Embodied Robotics Platform (Education Edition)',
    shortName: 'YQ Arena',
    subtitle: 'Embodied Robotics Platform (Edu)',
    company: 'Zhuhai YuanQee Technology Co., Ltd.',
    tagline: '45-Seat Classroom · Local Campus LAN',
    tierMaker: 'Maker Classroom',
    modeGuided: 'Guided Mode',
  },
  roles: {
    student: 'Student',
    teacher: 'Teacher',
    admin: 'Admin',
    showcase: 'Classroom Display',
  },
  licenseTypes: {
    perpetual: 'Perpetual (EDU-H1)',
    subscription: 'Annual Subscription (EDU-S1)',
    metered: 'Metered (EDU-Y1)',
    demo: 'Demo Kit (DEMO-KIT)',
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
    navClasses: 'Classes & Seats',
    navLibrary: 'Curriculum',
    navPrep: 'Lesson Prep',
    navClassroom: 'Classroom',
    navPortfolio: 'Portfolios',
    navBatch: 'Metered Batches',
    navSettings: 'Settings & License',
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
  levels: {
    1: { title: 'Level 1', grades: 'Grades 3–4', summary: 'Basic sequential blocks, up to 1 open parameter' },
    2: { title: 'Level 2', grades: 'Grades 5–6', summary: 'Perception, transport & loops, 1–2 open parameters' },
    3: { title: 'Level 3', grades: 'Middle School', summary: 'Conditionals & variables, optional Python view' },
    4: { title: 'Level 4', grades: 'High School', summary: 'Full control flow, auto-scoring & weight tuning' },
  },
};

const MESSAGE_TABLE: Record<Locale, SharedMessages> = {
  'zh-CN': MESSAGES_ZH_CN,
  'zh-TW': MESSAGES_ZH_TW,
  'pt-PT': MESSAGES_PT_PT,
  'en-US': MESSAGES_EN_US,
};

export function getMessages(locale: Locale = 'zh-CN'): SharedMessages {
  return MESSAGE_TABLE[locale] ?? MESSAGES_ZH_CN;
}

export function getLevelLabel(level: 1 | 2 | 3 | 4, locale: Locale = 'zh-CN') {
  return getMessages(locale).levels[level];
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
