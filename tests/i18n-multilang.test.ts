import { describe, expect, it } from 'vitest';
import {
  BLOCK_CATALOG,
  BLOCK_CATEGORIES,
  ERROR_CATALOG,
  formatErrorMessage,
  getBlockCategoryLabel,
  getBlockLabel,
  getBlockOptionLabel,
  getBlockParamLabel,
  getBlockTtsText,
  getLevelLabel,
  getLocaleMeta,
  getMessages,
  getRobotLocalized,
  LicensePayloadSchema,
  normalizeLocale,
  ROBOT_SPECS,
  SUPPORTED_LOCALES,
  tBillingMode,
  tGrade,
  tLicenseType,
  tOutcome,
  tWorkStatus,
  type BlockCategory,
  type ErrorCode,
  type Locale,
} from '@yq-edu/shared';
import { ALL_UNITS, COURSE_PACK_CATALOG, SCENE_DEFINITIONS } from '@yq-edu/curriculum';
import { COMMON_DICT } from '../apps/client/src/i18n/dict-common';
import { toTraditionalChinese } from '../apps/client/src/i18n/zh-tw-converter';
import {
  localizeAnchorLabel,
  localizeDomain,
  localizeDynamicText,
  localizePackName,
  localizeSceneName,
  localizeUnitTitle,
} from '../apps/client/src/i18n/curriculum-i18n';

const LOCALES: Locale[] = ['zh-CN', 'zh-TW', 'pt-PT', 'en-US'];

describe('Multi-language i18n (zh-CN / zh-TW / pt-PT / en-US)', () => {
  it('supports all 4 required locales with proper BCP-47 tags and normalization', () => {
    expect(SUPPORTED_LOCALES.map((l) => l.code)).toEqual(LOCALES);
    expect(getLocaleMeta('zh-CN').htmlLang).toBe('zh-Hans');
    expect(getLocaleMeta('zh-TW').htmlLang).toBe('zh-Hant');
    expect(getLocaleMeta('pt-PT').htmlLang).toBe('pt');
    expect(getLocaleMeta('en-US').htmlLang).toBe('en');

    expect(normalizeLocale('zh-Hant')).toBe('zh-TW');
    expect(normalizeLocale('zh-MO')).toBe('zh-TW');
    expect(normalizeLocale('zh-HK')).toBe('zh-TW');
    expect(normalizeLocale('pt')).toBe('pt-PT');
    expect(normalizeLocale('pt-BR')).toBe('pt-PT');
    expect(normalizeLocale('en-GB')).toBe('en-US');
    expect(normalizeLocale(null)).toBe('zh-CN');
  });

  it('provides complete non-empty shared messages, levels, and domain helpers for all 4 locales', () => {
    for (const loc of LOCALES) {
      const m = getMessages(loc);
      expect(m.brand.name.length).toBeGreaterThan(3);
      expect(m.roles.teacher.length).toBeGreaterThan(1);
      expect(m.roles.student.length).toBeGreaterThan(1);
      expect(m.teacher.navClassroom.length).toBeGreaterThan(1);
      expect(m.student.submitWork.length).toBeGreaterThan(1);

      for (const lv of [1, 2, 3, 4] as const) {
        const lbl = getLevelLabel(lv, loc);
        expect(lbl.title.length).toBeGreaterThan(1);
        expect(lbl.grades.length).toBeGreaterThan(1);
        expect(lbl.summary.length).toBeGreaterThan(3);
      }

      expect(tGrade('excellent', loc)).not.toBe('excellent');
      expect(tOutcome('collision', loc).length).toBeGreaterThan(1);
      expect(tWorkStatus('submitted', loc).length).toBeGreaterThan(1);
      expect(tLicenseType('perpetual', loc).length).toBeGreaterThan(3);
      expect(tBillingMode('study_tour', loc).length).toBeGreaterThan(3);
    }

    // Distinctness across languages
    expect(getMessages('zh-CN').roles.teacher).toBe('教师端');
    expect(getMessages('zh-TW').roles.teacher).toBe('教師端');
    expect(getMessages('pt-PT').roles.teacher).toBe('Professor');
    expect(getMessages('en-US').roles.teacher).toBe('Teacher');
  });

  it('localizes all 32 ERROR_CATALOG entries across all 4 locales with variable interpolation', () => {
    const codes = Object.keys(ERROR_CATALOG) as ErrorCode[];
    expect(codes.length).toBe(32);
    for (const code of codes) {
      for (const loc of LOCALES) {
        const studentMsg = formatErrorMessage(code, 'student', { n: 12 }, loc);
        const staffMsg = formatErrorMessage(code, 'staff', { n: 12 }, loc);
        expect(studentMsg.trim().length).toBeGreaterThan(2);
        expect(staffMsg.trim().length).toBeGreaterThan(2);
        expect(studentMsg).not.toContain('{n}');
        expect(staffMsg).not.toContain('{n}');
      }
    }
    expect(formatErrorMessage('E200', 'student', undefined, 'pt-PT')).toContain('Concluído');
    expect(formatErrorMessage('E200', 'student', undefined, 'en-US')).toContain('All done');
    expect(formatErrorMessage('E102', 'staff', { n: 7 }, 'zh-TW')).toContain('第 7 號座位');
    expect(formatErrorMessage('E410', 'student', undefined, 'zh-CN')).toContain('已暂停');
    expect(formatErrorMessage('E410', 'staff', undefined, 'zh-CN')).toContain('远程锁定');
    expect(formatErrorMessage('E410', 'staff', undefined, 'zh-TW')).toContain('遠端鎖定');
    expect(formatErrorMessage('E410', 'staff', undefined, 'pt-PT')).toContain('bloqueou remotamente');
    expect(formatErrorMessage('E410', 'staff', undefined, 'en-US')).toContain('remotely locked');
    expect(formatErrorMessage('E999' as ErrorCode, 'staff', undefined, 'zh-CN')).toBe('E999');
  });

  it('localizes all 7 block categories, 34 block types, options, params, and 4 robot specs', () => {
    for (const cat of Object.keys(BLOCK_CATEGORIES) as BlockCategory[]) {
      for (const loc of LOCALES) {
        expect(getBlockCategoryLabel(cat, loc).length).toBeGreaterThan(1);
      }
    }
    for (const def of Object.values(BLOCK_CATALOG)) {
      for (const loc of LOCALES) {
        expect(getBlockLabel(def.type, loc).length).toBeGreaterThan(1);
        expect(getBlockTtsText(def.type, loc).length).toBeGreaterThan(3);
        for (const p of def.params) {
          expect(getBlockParamLabel(p.name, p.label, loc).length).toBeGreaterThan(0);
          for (const opt of p.options ?? []) {
            expect(getBlockOptionLabel(opt.value, opt.label, loc).length).toBeGreaterThan(0);
          }
        }
      }
    }
    for (const spec of Object.values(ROBOT_SPECS)) {
      for (const loc of LOCALES) {
        const r = getRobotLocalized(spec.modelId, loc);
        expect(r.name.length).toBeGreaterThan(2);
        expect(r.shortName.length).toBeGreaterThan(1);
        expect(r.description.length).toBeGreaterThan(10);
      }
    }
  });

  it('accepts all 4 locales in LicensePayloadSchema', () => {
    for (const loc of LOCALES) {
      const parsed = LicensePayloadSchema.safeParse({
        license_id: 'LIC-TEST',
        school_name: 'Test School',
        venue_name: 'Lab 1',
        server_serial: 'YQSRV-0001-0001',
        tier: 'maker_classroom',
        tier_label: 'Maker Classroom',
        modes: ['guided'],
        student_seats: 45,
        teacher_accounts: 5,
        packs: [],
        service_start_date: '2026-01-01',
        service_end_date: '2027-01-01',
        issued_at: '2026-01-01T00:00:00Z',
        locale: loc,
      });
      expect(parsed.success).toBe(true);
    }
  });

  it('ensures COMMON_DICT has complete 4-locale entries with matching placeholders and zero redline terms', () => {
    const extractVars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [key, entry] of Object.entries(COMMON_DICT)) {
      const baseVars = extractVars(entry['zh-CN']);
      for (const loc of LOCALES) {
        const val = entry[loc];
        expect(val, `Missing/empty ${key}.${loc}`).toBeTruthy();
        expect(val.trim().length, `Blank ${key}.${loc}`).toBeGreaterThan(0);
        expect(extractVars(val), `Placeholder mismatch in ${key}.${loc}`).toEqual(baseVars);
        expect(val).not.toMatch(/Ed25519|\.yqlic\.json/i);
      }
    }
  });

  it('accurately converts Simplified Chinese to Traditional Chinese without character-shift corruption', () => {
    expect(toTraditionalChinese('全班学生开始课程语言设置登录账号运行程序导出文件查看回放')).toBe(
      '全班學生開始課程語言設定登入帳號執行程式匯出檔案檢視回放',
    );
    expect(toTraditionalChinese('服务器客户端传感器激光雷达鼠标键盘屏幕窗口')).toBe(
      '伺服器用戶端感測器雷射雷達滑鼠鍵盤螢幕視窗',
    );
    expect(toTraditionalChinese('完成后请点击刷新并保存文件')).toBe(
      '完成後請點擊重新整理並儲存檔案',
    );
    expect(toTraditionalChinese('重复执行与恢复默认设置')).toBe(
      '重複執行與恢復預設設定',
    );
    expect(toTraditionalChinese('控制计划制作标准历史')).toBe(
      '控制計劃製作標準歷史',
    );
    expect(toTraditionalChinese('体号库础碍头肃档迹异荐滚浏冲遥钥阈满紧')).toBe(
      '體號庫礎礙頭肅檔跡異薦滾瀏衝遙鑰閾滿緊',
    );
    expect(toTraditionalChinese('复位 回复 里程 标志 日志 标签')).toBe(
      '復位 回覆 里程 標誌 日誌 標籤',
    );
  });

  it('localizes all 8 scenes, 6 packs, and 48 curriculum units across all 4 locales', () => {
    for (const scene of Object.values(SCENE_DEFINITIONS)) {
      for (const loc of LOCALES) {
        const name = localizeSceneName(scene.sceneId, scene.name, loc);
        expect(name.length).toBeGreaterThan(1);
        if (loc === 'pt-PT' || loc === 'en-US') {
          expect(/[\u4e00-\u9fff]/.test(name), `Scene ${scene.sceneId} untranslated in ${loc}: ${name}`).toBe(false);
        }
      }
    }
    for (const pack of COURSE_PACK_CATALOG) {
      for (const loc of LOCALES) {
        const name = localizePackName(pack.pack_id, pack.name, loc);
        expect(name.length).toBeGreaterThan(2);
        if (loc === 'pt-PT' || loc === 'en-US') {
          expect(/[\u4e00-\u9fff]/.test(name), `Pack ${pack.pack_id} untranslated in ${loc}: ${name}`).toBe(false);
        }
      }
    }
    expect(ALL_UNITS.length).toBe(48);
    for (const bundle of ALL_UNITS) {
      const { unit_id, title, meta } = bundle.task;
      for (const loc of LOCALES) {
        const tTitle = localizeUnitTitle(unit_id, title, loc);
        const tDom = localizeDomain(meta.domain, loc);
        expect(tTitle.length).toBeGreaterThan(2);
        expect(tDom.length).toBeGreaterThan(2);
        if (loc === 'pt-PT' || loc === 'en-US') {
          expect(/[\u4e00-\u9fff]/.test(tTitle), `Unit ${unit_id} title untranslated in ${loc}: ${tTitle}`).toBe(false);
          expect(/[\u4e00-\u9fff]/.test(tDom), `Domain ${meta.domain} untranslated in ${loc}: ${tDom}`).toBe(false);
        }
      }
    }
    expect(localizeAnchorLabel('门岗', 'pt-PT')).toBe('Portaria');
    expect(localizeAnchorLabel('门岗', 'en-US')).toBe('Gate');
    expect(localizeDynamicText('任务完成度', 'pt-PT')).toBe('Conclusão da Tarefa');
    expect(localizeDynamicText('任务完成度', 'en-US')).toBe('Task Completion');
  });
});
