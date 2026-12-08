/**
 * CL-01 / 表 4-2　低年级常用字表（依据《义务教育语文课程标准（2022年版）》一、二年级识字要求）
 * 配合图标展示的科创专业词单独白名单列出，供校验器逐字检查。
 */

const COMMON_GRADE_1_2_CHARS =
  '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严' +
  '龙飞雨雪风雷云雾霜露花草树木竹松柏梅兰菊桃杏李梨瓜豆菜米麦禾苗田园村舍楼房门窗桌椅床灯钟表杯碗盘筷笔纸墨砚书包课本作业同学老师朋友爸妈爷爷奶奶哥哥姐姐弟弟妹妹孩童宝宝男女老少早晚午夜春夏秋冬东西南北左右前后上下里外远近高低长短大小多少快慢冷热温凉轻重软硬干湿新旧好坏美丑真假善恶对错是非有无买卖借还来去进出开关坐立行走跑跳爬游飞唱笑哭喊叫听说读写画拍拿抓放推拉提抱背扛搬运送递接扔捡扫擦洗刷煮吃喝睡醒穿戴脱换' +
  '红橙黄绿青蓝紫黑白灰粉棕金银彩亮暗明清圆方尖扁直弯斜平正' +
  '狗猫鸭鸡鹅鸟鱼虫牛羊马猪兔熊虎狮象猴鼠鹿龟蛙蝶蜂蚁' +
  '停等避绕挡撞碰摔落掉破损危险安全防保护救帮扶让礼貌安静文明整洁爱护遵守规则' +
  '厅厨卧卫阳台廊操旗室馆园棚岗站巷道桥街亭湖池塘草坪广场书柜沙发茶几玄关篮盒箱袋瓶罐桶架台座垫毯' +
  '积木拼搭拖点按选试改测比查找寻看懂完成啦哦呀呢吧吗啊嘿喂哈加油棒赞厉害太棒' +
  '一二三四五六七八九十百千万零两半双单第几初末首尾次遍趟回轮步秒分时天周月年岁' +
  '请举告再换调离差还先刚已正将就才又也都很太最更非常特别比较稍微一点慢慢轻轻稳稳' +
  '拍翼翅点头挥微笑招呼闪灯旋转巡逻检视查读压表仪卡牌志签货递物包裹件套橡皮魔方玩具文具绘本球杯水' +
  '校升圈留矮坛距仓库卸执缘限驶警';

/** 配有专属图标的科创词汇（表 4-2：专业词配图标） */
export const ICON_PAIRED_TECH_TERMS = new Set([
  '四足',
  '机械臂',
  '夹爪',
  '姿态',
  '障碍',
  '传感器',
  '仿真',
  '轨迹',
  '像素',
  '蓝牙',
  '消防栓',
  '灭火器',
  '压力表',
  '充电桩',
  '雪糕筒',
  '托盘',
  '冷链',
  '驿站',
  '棚',
  '巡检',
  '巡航',
  '迎宾',
  '播报',
  '微调',
  '参数',
  '权重',
  '容差',
  '误识别',
  '闭环',
  '分支',
  '变量',
  '逆运动学',
  'MicroDuck',
  '风火轮',
  'Python',
  'YQ',
  'Go2',
  'SO-101',
  'AQI',
  'MPa',
  'm/s',
  'cm',
]);

const ALLOWED_CHAR_SET = new Set<string>(COMMON_GRADE_1_2_CHARS.split(''));
// 同步把带图标的专业词拆字加入（校验器会先剥离完整专业词再逐字检）
for (const term of ICON_PAIRED_TECH_TERMS) {
  for (const ch of term) ALLOWED_CHAR_SET.add(ch);
}

const CJK_REGEX = /[\u4e00-\u9fff]/;

export interface CharCheckResult {
  passed: boolean;
  unknownChars: string[];
  tooLongSentences: string[];
}

/**
 * 检查一段面向学生的文本是否符合表 4-2 低龄规范：
 * 1. 逐字核对低年级常用字表（剥离已配图标的专业词）
 * 2. 检查单句长度是否超过 maxSentenceLen（提示语为 20 字）
 */
export function checkLowAgeText(text: string, maxSentenceLen = 20): CharCheckResult {
  let cleaned = text;
  for (const term of ICON_PAIRED_TECH_TERMS) {
    cleaned = cleaned.replaceAll(term, '');
  }
  const unknown = new Set<string>();
  for (const ch of cleaned) {
    if (CJK_REGEX.test(ch) && !ALLOWED_CHAR_SET.has(ch)) {
      unknown.add(ch);
    }
  }

  const sentences = text
    .split(/[。！？；\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const tooLongSentences = sentences.filter((s) => s.length > maxSentenceLen);

  return {
    passed: unknown.size === 0 && tooLongSentences.length === 0,
    unknownChars: Array.from(unknown),
    tooLongSentences,
  };
}
