import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_VERSION,
  CURRICULUM_VERSION_DEFAULT,
  DEFAULT_STUDENT_SEATS,
  ERROR_CATALOG,
  ERROR_CATALOG_I18N,
  MAX_STUDENT_SEATS,
  MESSAGES_EN_US,
  MESSAGES_PT_PT,
  MESSAGES_ZH_CN,
  MESSAGES_ZH_TW,
  RUNTIME_VERSION,
  maxOpenParamsForLevel,
} from '../packages/shared/src/index.ts';
import {
  ALL_UNITS,
  COURSE_PACK_CATALOG,
  CURRICULUM_FRAMEWORK,
  SCENE_DEFINITIONS,
  SECONDARY_SIM_TRACKS,
  SEMESTER_PLAN_TEMPLATES,
  VIRTUAL_ROBOT_SPECS,
  getSceneDefinition,
  getSceneFamilyName,
  getTrainedReplay,
  getUnitBundle,
} from '../packages/curriculum/src/index.ts';
import { LightweightKinematicBackend } from '../packages/sim-engine/src/index.ts';
import { EMBEDDED_VENDOR_PUBLIC_KEY_PEM } from '../apps/server/src/vendor-public-key.ts';
import { DEMO_SCHOOL_OPTIONS } from '../apps/server/src/db.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'apps/desktop-tauri/crates/yq-server/assets');
const outFile = path.join(outDir, 'catalog-bundle.json');

fs.mkdirSync(outDir, { recursive: true });

const units = ALL_UNITS.map((unit) => {
  const unitId = unit?.task?.unit_id ?? unit?.unit_id;
  const bundle = unitId ? getUnitBundle(unitId) : null;
  if (!bundle?.task?.unit_id) {
    throw new Error(`Missing unit bundle while exporting Rust catalog: ${String(unitId)}`);
  }
  const replay = getTrainedReplay(unitId);
  return {
    ...bundle,
    trainedReplay: replay ?? null,
  };
});

const sceneFamilyNames = {};
for (const sceneId of Object.keys(SCENE_DEFINITIONS)) {
  sceneFamilyNames[sceneId] = getSceneFamilyName(sceneId);
}

const backend = new LightweightKinematicBackend();

function runDemoSeed(unitId, params) {
  const bundle = getUnitBundle(unitId);
  if (!bundle) throw new Error(`Missing unit bundle for demo seed: ${unitId}`);
  const scene = getSceneDefinition(bundle.task.scene.scene_id);
  backend.loadScene(scene, bundle.task.scene.anchors);
  const result = params
    ? backend.executeProgram(bundle.task, bundle.referenceProgram, params)
    : backend.executeProgram(bundle.task, bundle.referenceProgram);
  return {
    unit_id: unitId,
    seed: bundle.task.seed,
    reference_program: bundle.referenceProgram,
    params: params ?? null,
    duration_s: result.durationS,
    outcome: result.outcome,
    error_code: result.errorCode,
    auto_score: result.autoScore,
    photos_count: result.photosCount,
    events: result.events,
  };
}

const demoSeedRuns = {
  xq01: runDemoSeed('BASE-XQ-01', null),
  xq02: runDemoSeed('BASE-XQ-02', null),
  xq03_ref_48: runDemoSeed('BASE-XQ-03', { speed: 0.5, safety_distance: 0.5 }),
  xq03_slow_73: runDemoSeed('BASE-XQ-03', { speed: 0.3, safety_distance: 0.5 }),
};

const maxOpenParams = {
  '1': maxOpenParamsForLevel(1),
  '2': maxOpenParamsForLevel(2),
  '3': maxOpenParamsForLevel(3),
  '4': maxOpenParamsForLevel(4),
};

const bundle = {
  app_version: APP_VERSION,
  runtime_version: RUNTIME_VERSION,
  curriculum_version_default: CURRICULUM_VERSION_DEFAULT,
  default_student_seats: DEFAULT_STUDENT_SEATS,
  max_student_seats: MAX_STUDENT_SEATS,
  embedded_vendor_public_key_pem: EMBEDDED_VENDOR_PUBLIC_KEY_PEM,
  demo_school_options: [...DEMO_SCHOOL_OPTIONS],
  max_open_params_by_level: maxOpenParams,
  error_catalog: ERROR_CATALOG,
  error_catalog_i18n: ERROR_CATALOG_I18N,
  messages_zh_cn: MESSAGES_ZH_CN,
  messages_zh_tw: MESSAGES_ZH_TW,
  messages_pt_pt: MESSAGES_PT_PT,
  messages_en_us: MESSAGES_EN_US,
  course_packs: COURSE_PACK_CATALOG,
  curriculum_framework: CURRICULUM_FRAMEWORK,
  semester_templates: SEMESTER_PLAN_TEMPLATES,
  secondary_sim_tracks: SECONDARY_SIM_TRACKS,
  virtual_robot_specs: VIRTUAL_ROBOT_SPECS,
  scenes: SCENE_DEFINITIONS,
  scene_family_names: sceneFamilyNames,
  units,
  demo_seed_runs: demoSeedRuns,
};

const json = JSON.stringify(bundle);
if (json.includes('BEGIN PRIVATE KEY') || json.includes('BEGIN EC PRIVATE KEY')) {
  throw new Error('Security violation: private key detected in catalog-bundle.json');
}
fs.writeFileSync(outFile, json, 'utf8');
console.log(
  `✅ Exported Rust catalog bundle: ${outFile} (${(Buffer.byteLength(json) / 1024).toFixed(1)} KB, ${units.length} units, ${Object.keys(SCENE_DEFINITIONS).length} scenes)`,
);
