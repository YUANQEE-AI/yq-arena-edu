export type ErrorCode =
  | 'E101' | 'E102' | 'E103' | 'E104' | 'E105' | 'E106' | 'E107' | 'E108' | 'E109' | 'E110'
  | 'E200' | 'E201' | 'E202' | 'E203' | 'E204' | 'E205' | 'E206' | 'E207' | 'E208'
  | 'E301' | 'E302'
  | 'E401' | 'E402' | 'E403' | 'E404' | 'E405' | 'E406' | 'E407' | 'E408' | 'E409'
  | 'E501';

export interface ErrorCatalogEntry {
  code: ErrorCode;
  situation: string;
  studentMessage: string | null;
  staffMessage: string | null;
  severity: 'success' | 'info' | 'warning' | 'error';
}

/**
 * 附录 E　提示文案与错误码（表 E-1）
 * 学生端提示严格遵循 4.3 节低龄规范：一句不超过 20 字，语气以鼓励为主。
 */
export const ERROR_CATALOG: Record<ErrorCode, ErrorCatalogEntry> = {
  E101: {
    code: 'E101',
    situation: '找不到服务器',
    studentMessage: '老师的电脑还没准备好，请举手告诉老师',
    staffMessage: '未找到服务器，请检查网络或手工填写地址',
    severity: 'warning',
  },
  E102: {
    code: 'E102',
    situation: '座位已被占用',
    studentMessage: '这个座位已经有同学了，请举手',
    staffMessage: '第 {n} 号座位重复进入',
    severity: 'warning',
  },
  E103: {
    code: 'E103',
    situation: '班级码错误',
    studentMessage: '号码不对，请再看看老师给的数字',
    staffMessage: null,
    severity: 'warning',
  },
  E104: {
    code: 'E104',
    situation: '席位已满',
    studentMessage: '请举手告诉老师',
    staffMessage: '同时在线的座位已达到授权的学生席位',
    severity: 'error',
  },
  E105: {
    code: 'E105',
    situation: '本座无学生',
    studentMessage: '请老师安排座位',
    staffMessage: '第 {n} 号座位未排座',
    severity: 'warning',
  },
  E106: {
    code: 'E106',
    situation: '班级码连续输错',
    studentMessage: '等一分钟再试，或举手告诉老师',
    staffMessage: '第 {n} 号座位班级码连续输错',
    severity: 'warning',
  },
  E107: {
    code: 'E107',
    situation: '教师登录失败或锁定',
    studentMessage: null,
    staffMessage: '账号或密码不对；连续输错 5 次已锁定 5 分钟',
    severity: 'error',
  },
  E108: {
    code: 'E108',
    situation: '教师账号超出授权',
    studentMessage: null,
    staffMessage: '已达到授权的教师账号数',
    severity: 'error',
  },
  E109: {
    code: 'E109',
    situation: '首次设置未完成',
    studentMessage: '请举手告诉老师',
    staffMessage: '请先完成首次设置并导入授权文件',
    severity: 'warning',
  },
  E110: {
    code: 'E110',
    situation: '花名册导入错误',
    studentMessage: null,
    staffMessage: '第 {n} 行学号重复或缺项',
    severity: 'error',
  },
  E200: {
    code: 'E200',
    situation: '完成',
    studentMessage: '完成啦！看看用了多久',
    staffMessage: null,
    severity: 'success',
  },
  E201: {
    code: 'E201',
    situation: '场景加载失败',
    studentMessage: '场景没打开，请举手告诉老师',
    staffMessage: '场景资源缺失或损坏，请重新导入课程包',
    severity: 'error',
  },
  E202: {
    code: 'E202',
    situation: '点位不可达',
    studentMessage: '这个点去不了，换一个点试试',
    staffMessage: null,
    severity: 'warning',
  },
  E203: {
    code: 'E203',
    situation: '碰撞',
    studentMessage: '撞到了，看看红圈标出的位置',
    staffMessage: null,
    severity: 'warning',
  },
  E204: {
    code: 'E204',
    situation: '超时',
    studentMessage: '时间到了，看看机器人停在哪一步',
    staffMessage: null,
    severity: 'warning',
  },
  E205: {
    code: 'E205',
    situation: '抓取失败',
    studentMessage: '没抓到，再调一调高度',
    staffMessage: null,
    severity: 'warning',
  },
  E206: {
    code: 'E206',
    situation: '未完成',
    studentMessage: '程序走完了，离目标还差一点',
    staffMessage: null,
    severity: 'info',
  },
  E207: {
    code: 'E207',
    situation: '中止',
    studentMessage: '这一次没跑完，等老师说开始再试',
    staffMessage: null,
    severity: 'info',
  },
  E208: {
    code: 'E208',
    situation: '装卸位置不对',
    studentMessage: '要先走到装货点或卸货点',
    staffMessage: null,
    severity: 'warning',
  },
  E301: {
    code: 'E301',
    situation: '作品保存失败',
    studentMessage: '先存在这台电脑上，连上后会自动保存',
    staffMessage: '第 {n} 号座位的作品暂存本机',
    severity: 'warning',
  },
  E302: {
    code: 'E302',
    situation: '版本或依赖不兼容',
    studentMessage: null,
    staffMessage: '课程包需要更高的运行环境版本，请先导入更新包',
    severity: 'error',
  },
  E401: {
    code: 'E401',
    situation: '授权无效',
    studentMessage: null,
    staffMessage: '授权文件签名错误，或与服务器序列号不符',
    severity: 'error',
  },
  E402: {
    code: 'E402',
    situation: '课程包未开通',
    studentMessage: null,
    staffMessage: '该课程包未开通，可联系元企另购',
    severity: 'warning',
  },
  E403: {
    code: 'E403',
    situation: '更新包超出年度服务期',
    studentMessage: null,
    staffMessage: '该更新包发布于年度服务期之后，续订后可导入',
    severity: 'error',
  },
  E404: {
    code: 'E404',
    situation: '升级失败已回滚',
    studentMessage: null,
    staffMessage: '升级失败，已回到升级前的版本',
    severity: 'error',
  },
  E405: {
    code: 'E405',
    situation: '授权已到期',
    studentMessage: '授权已到期，请举手告诉老师',
    staffMessage: '当前年租或演示授权已到期，新建课堂与开课已锁定（历史作品与学习档案仍可只读查看与导出），导入新离线授权文件后 1 秒恢复',
    severity: 'error',
  },
  E406: {
    code: 'E406',
    situation: '点卡余额不足',
    studentMessage: '课堂点数不足，请举手告诉老师',
    staffMessage: '离线点数余额不足，请管理员导入新的加密点卡充值包后再新建研学或 430 课后批次',
    severity: 'error',
  },
  E407: {
    code: 'E407',
    situation: '点卡无效或已核销',
    studentMessage: null,
    staffMessage: '该点卡充值包已核销过、签名无效或与本机硬件序列号不符，系统已拦截重放',
    severity: 'error',
  },
  E408: {
    code: 'E408',
    situation: '计次账本或时钟异常',
    studentMessage: '系统安全校验异常，请告诉老师',
    staffMessage: '检测到系统时钟大幅回拨或计次账本校验异常（E408），为防点卡回滚已自动锁定开班，请联系元企技术支持核验',
    severity: 'error',
  },
  E409: {
    code: 'E409',
    situation: '国家区域授权不匹配',
    studentMessage: null,
    staffMessage: '离线授权文件绑定的国家/地区代码与当前区域配置不符，已拦截跨区导入',
    severity: 'error',
  },
  E501: {
    code: 'E501',
    situation: '前端版本已更新',
    studentMessage: '请刷新浏览器获取新版本',
    staffMessage: '服务器前端资源已更新，学生机刷新浏览器即可自动静默热更新',
    severity: 'warning',
  },
};

export function formatErrorMessage(
  code: ErrorCode,
  audience: 'student' | 'staff',
  vars?: Record<string, string | number>,
): string {
  const entry = ERROR_CATALOG[code];
  const raw =
    audience === 'student'
      ? (entry.studentMessage ?? entry.staffMessage ?? entry.situation)
      : (entry.staffMessage ?? entry.studentMessage ?? entry.situation);
  if (!vars) return raw;
  return Object.entries(vars).reduce(
    (acc, [key, val]) => acc.replaceAll(`{${key}}`, String(val)),
    raw,
  );
}
