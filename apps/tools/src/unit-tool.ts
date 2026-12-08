#!/usr/bin/env node
/**
 * CL-01 / CL-07 / CL-08 / RT-13　元企内部单元制作、准入校验与一致性测试工具（yq-unit-tool）
 * 功能：
 *  - validate-all：校验全部单元包的 Schema、必需资产声明、课标/安全/版权准入项、低年级字表与错误提示长度
 *  - consistency-all：对全部单元运行确定性重复校验（10次）与轻量/模拟完整仿真一致性对照
 *  - scaffold <UNIT_ID>：生成标准单元包目录模板
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ERROR_CATALOG,
  ProgramSchema,
  TaskDescriptionSchema,
} from '@yq-edu/shared';
import {
  ALL_UNITS,
  BASE_UNITS,
  checkLowAgeText,
  getSceneDefinition,
} from '@yq-edu/curriculum';
import {
  compareSimResults,
  LightweightKinematicBackend,
  MockFullSimBackend,
} from '@yq-edu/sim-engine';

const [, , cmd, arg1] = process.argv;

if (cmd === 'validate-all') {
  console.log(`正在校验 ${ALL_UNITS.length} 个单元包（基础 P0：${BASE_UNITS.length} 个）...\n`);
  let failed = 0;
  let charWarnings = 0;

  // 1. 校验附录 E 学生端提示语均不超过 20 字（表 4-2）
  for (const entry of Object.values(ERROR_CATALOG)) {
    if (entry.studentMessage && entry.studentMessage.length > 20) {
      console.error(`❌ 错误码 ${entry.code} 学生端提示超过 20 字（${entry.studentMessage.length} 字）：${entry.studentMessage}`);
      failed++;
    }
  }

  // 2. 逐单元校验 CL-01 / CL-08
  for (const bundle of ALL_UNITS) {
    const errors: string[] = [];
    const tParse = TaskDescriptionSchema.safeParse(bundle.task);
    if (!tParse.success) errors.push(`任务描述 JSON Schema 错误: ${tParse.error.message}`);
    const pInit = ProgramSchema.safeParse(bundle.initialProgram);
    if (!pInit.success) errors.push(`初始程序格式错误: ${pInit.error.message}`);
    const pRef = ProgramSchema.safeParse(bundle.referenceProgram);
    if (!pRef.success) errors.push(`参考程序格式错误: ${pRef.error.message}`);

    const t = bundle.task;
    if (!t.meta.curriculum_standard) errors.push('缺少课标对应说明（CL-08）');
    if (!t.meta.safety) errors.push('缺少安全规则（CL-08）');
    if (!t.meta.copyright) errors.push('缺少素材版权声明（CL-08）');
    if (!t.assets.task_card || !t.assets.task_card_pdf || !t.assets.teacher_guide || !t.assets.slides) {
      errors.push('缺少 CL-01 必需资产字段');
    }

    // 低年级字表检查（第一、二档重点提醒）
    if (t.levels.default <= 2) {
      const checkSafety = checkLowAgeText(t.meta.safety, 20);
      if (checkSafety.unknownChars.length > 0) {
        charWarnings++;
        console.warn(`⚠️  [${t.unit_id}] 安全规则含字表外字（请确认是否配图标）：${checkSafety.unknownChars.join('、')}`);
      }
      if (checkSafety.tooLongSentences.length > 0) {
        errors.push(`安全规则单句超过 20 字：${checkSafety.tooLongSentences.join(' / ')}`);
      }
    }

    if (errors.length > 0) {
      failed++;
      console.error(`❌ [${t.unit_id}] ${t.title}:`);
      for (const e of errors) console.error(`   - ${e}`);
    }
  }

  // 校验表 6-3 基础课程库 24 单元分布
  const levelCounts = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const u of BASE_UNITS) levelCounts[u.task.levels.default]++;
  console.log(`\n基础课程库分布统计：合计 ${BASE_UNITS.length} 个（L1:${levelCounts[1]} / L2:${levelCounts[2]} / L3:${levelCounts[3]} / L4:${levelCounts[4]}）`);
  console.log(`校验结果：${failed === 0 ? '✅ 全部通过' : `❌ 失败 ${failed} 项`}（低年级字表提示 ${charWarnings} 处）`);
  process.exit(failed === 0 ? 0 : 1);
} else if (cmd === 'consistency-all') {
  console.log(`正在执行 RT-03 确定性与 RT-13 一致性批量测试（${ALL_UNITS.length} 个单元）...\n`);
  let failed = 0;

  for (const bundle of ALL_UNITS) {
    const scene = getSceneDefinition(bundle.task.scene.scene_id);
    const lw = new LightweightKinematicBackend();
    lw.loadScene(scene, bundle.task.scene.anchors);
    const baseline = lw.executeProgram(bundle.task, bundle.referenceProgram);

    if (baseline.outcome !== 'completed') {
      console.error(`❌ [${bundle.task.unit_id}] 参考程序未完成：${baseline.outcome} (${baseline.errorCode})`);
      failed++;
      continue;
    }

    // 10 次重复运行确定性检验（表 C-3：位置 ≤ 0.02m，朝向 ≤ 2°）
    for (let i = 0; i < 10; i++) {
      const rep = new LightweightKinematicBackend();
      rep.loadScene(scene, bundle.task.scene.anchors);
      const r = rep.executeProgram(bundle.task, bundle.referenceProgram);
      const cmp = compareSimResults(baseline, r, { maxPosDiffM: 0.02, maxYawDiffDeg: 2, maxDurationDiffS: 0 });
      if (!cmp.passed) {
        console.error(`❌ [${bundle.task.unit_id}] 第 ${i + 1} 次重复运行偏差：${cmp.reasons.join('; ')}`);
        failed++;
        break;
      }
    }

    // 轻量 vs 模拟完整物理仿真（MuJoCo 对照）
    const full = new MockFullSimBackend({ injectedJitterM: 0.005 });
    full.loadScene(scene, bundle.task.scene.anchors);
    const fullRes = full.executeProgram(bundle.task, bundle.referenceProgram);
    const report = compareSimResults(baseline, fullRes, { maxPosDiffM: 0.05, maxYawDiffDeg: 2, maxDurationDiffS: 0.2 });
    if (!report.passed) {
      console.error(`❌ [${bundle.task.unit_id}] 一致性对照失败：${report.reasons.join('; ')}`);
      failed++;
    } else if (bundle.task.unit_id === 'BASE-XQ-03') {
      console.log(`🎯 [BASE-XQ-03 附录B校验] 用时=${baseline.durationS}s 自动得分=${baseline.autoScore} 最大位置差=${report.maxPosDiffM}m`);
    }
  }

  console.log(`\n一致性测试汇总：${ALL_UNITS.length - failed}/${ALL_UNITS.length} 通过。`);
  process.exit(failed === 0 ? 0 : 1);
} else if (cmd === 'scaffold') {
  const unitId = (arg1 ?? 'CUSTOM-XQ-01').toUpperCase();
  const dir = path.resolve(process.cwd(), `unit_template_${unitId}`);
  fs.mkdirSync(path.join(dir, 'card'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'guide'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'replay'), { recursive: true });
  const sample = ALL_UNITS[0];
  fs.writeFileSync(
    path.join(dir, 'task.json'),
    JSON.stringify({ ...sample.task, unit_id: unitId, title: '新单元名称' }, null, 2),
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, 'initial_program.json'),
    JSON.stringify({ program_version: '1.0', unit_id: unitId, view: 'blocks', blocks: [{ type: 'start_task' }] }, null, 2),
    'utf8',
  );
  fs.writeFileSync(path.join(dir, 'guide/teacher_guide.md'), `# 教案：${unitId}\n`, 'utf8');
  console.log(`✅ 已生成单元包模板目录：${dir}`);
} else {
  console.log(`用法：
  tsx src/unit-tool.ts validate-all
  tsx src/unit-tool.ts consistency-all
  tsx src/unit-tool.ts scaffold CUSTOM-01`);
}
