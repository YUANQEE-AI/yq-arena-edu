import type { BlockNode, Program } from './schemas.js';

interface EmitState {
  guardDist: number;
  hasColorVar: boolean;
  hasSignVar: boolean;
  hasMeterVar: boolean;
  hasObjectVar: boolean;
  declaredVars: Set<string>;
}

function cloneEmitState(state: EmitState): EmitState {
  return {
    guardDist: state.guardDist,
    hasColorVar: state.hasColorVar,
    hasSignVar: state.hasSignVar,
    hasMeterVar: state.hasMeterVar,
    hasObjectVar: state.hasObjectVar,
    declaredVars: new Set(state.declaredVars),
  };
}

const VALID_PY_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_PY_IDENT_LEN = 32;
const PYTHON_RESERVED_IDENTS = new Set([
  'False', 'None', 'True',
  'and', 'as', 'assert', 'async', 'await',
  'break', 'class', 'continue',
  'def', 'del',
  'elif', 'else', 'except',
  'finally', 'for', 'from',
  'global',
  'if', 'import', 'in', 'is',
  'lambda',
  'nonlocal', 'not',
  'or',
  'pass',
  'raise', 'return',
  'try',
  'while', 'with',
  'yield',
  // 运行时保留对象名，防止用户变量遮蔽 robot / arm
  'robot', 'arm',
]);

function pyStr(s: string): string {
  return JSON.stringify(s);
}

function sanitizeCommentText(s: unknown): string {
  return String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function pyIdent(name: string, fallback = 'count'): string {
  if (
    typeof name !== 'string' ||
    name.length === 0 ||
    name.length > MAX_PY_IDENT_LEN ||
    !VALID_PY_IDENT.test(name) ||
    PYTHON_RESERVED_IDENTS.has(name)
  ) {
    return fallback;
  }
  return name;
}

function conditionToPython(condition: string, safetyDistance: number, state: EmitState): string {
  switch (condition) {
    case 'obstacle_within':
      return `robot.obstacle_within(${safetyDistance})`;
    case 'color_is_red':
      return state.hasColorVar ? 'color == "red"' : 'robot.recognize_color() == "red"';
    case 'color_is_blue':
      return state.hasColorVar ? 'color == "blue"' : 'robot.recognize_color() == "blue"';
    case 'color_is_green':
      return state.hasColorVar ? 'color == "green"' : 'robot.recognize_color() == "green"';
    case 'sign_detected':
      return state.hasSignVar ? 'sign is not None' : 'robot.recognize_sign() is not None';
    case 'object_detected':
      return state.hasObjectVar ? 'found' : 'robot.detect_object()';
    case 'meter_normal':
      return state.hasMeterVar ? 'reading_normal' : 'robot.read_meter_normal()';
    case 'var_gt_1':
      return 'count > 1';
    default:
      return `robot.check(${pyStr(condition)})`;
  }
}

export interface PythonCodeLine {
  line: string;
  blockId?: string;
}

/**
 * Pre-scan the program tree for variables consumed by `change_var` or `var_gt_1`
 * that are not unconditionally initialized by a top-level `set_var` beforehand.
 * Hoisting `var = 0` once at top-level prevents branches/loops from overwriting
 * values assigned inside conditional branches or resetting counters every iteration.
 */
function collectVarsNeedingTopLevelInit(blocks: BlockNode[]): string[] {
  const unconditionallyDeclared = new Set<string>();
  const needsInitOrder: string[] = [];
  const needsInitSet = new Set<string>();

  const markNeedsInit = (varName: string) => {
    if (!unconditionallyDeclared.has(varName) && !needsInitSet.has(varName)) {
      needsInitSet.add(varName);
      needsInitOrder.push(varName);
    }
  };

  const scan = (nodes: BlockNode[], inConditionalOrLoop: boolean, depth: number) => {
    if (depth > 8) return;
    for (const node of nodes) {
      const p = node.params ?? {};
      const str = (key: string, fallback: string): string =>
        typeof p[key] === 'string' ? (p[key] as string) : fallback;

      switch (node.type) {
        case 'set_var': {
          const vn = pyIdent(str('var_name', 'count'));
          if (!inConditionalOrLoop) {
            unconditionallyDeclared.add(vn);
          }
          break;
        }
        case 'change_var': {
          const vn = pyIdent(str('var_name', 'count'));
          markNeedsInit(vn);
          break;
        }
        case 'repeat': {
          scan(node.children ?? [], true, depth + 1);
          break;
        }
        case 'if_do': {
          const condName = str('condition', 'obstacle_within');
          if (condName === 'var_gt_1') {
            markNeedsInit('count');
          }
          scan(node.children ?? [], true, depth + 1);
          break;
        }
        case 'if_else': {
          const condName = str('condition', 'color_is_red');
          if (condName === 'var_gt_1') {
            markNeedsInit('count');
          }
          scan(node.children ?? [], true, depth + 1);
          scan(node.elseChildren ?? [], true, depth + 1);
          break;
        }
        default:
          break;
      }
    }
  };

  scan(blocks, false, 0);
  return needsInitOrder;
}

function emitBlockLines(
  node: BlockNode,
  indent: string,
  globalParams: Record<string, number>,
  state: EmitState,
  depth = 0,
): PythonCodeLine[] {
  if (depth > 8) return [{ line: `${indent}# 嵌套层数已达上限（8 层）`, blockId: node.id }];
  const p = node.params ?? {};
  const lines: PythonCodeLine[] = [];
  const push = (line: string) => lines.push({ line, blockId: node.id });

  const num = (key: string, fallback: number): number => {
    const gv = globalParams[key];
    if (typeof gv === 'number' && Number.isFinite(gv)) return gv;
    const v = p[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  };
  const str = (key: string, fallback: string): string => {
    const v = p[key];
    return typeof v === 'string' ? v : fallback;
  };

  switch (node.type) {
    case 'start_task':
      push(`${indent}robot.start_task()`);
      break;
    case 'end_task':
      push(`${indent}robot.end_task()`);
      break;
    case 'back_to_start':
      push(`${indent}robot.back_to_start()`);
      break;
    case 'goto':
      push(`${indent}robot.goto(${pyStr(str('anchor', 'p1'))}, speed=${num('speed', 0.5)})`);
      break;
    case 'move_forward':
      push(`${indent}robot.move_forward(${num('distance', 1.0)}, speed=${num('speed', 0.5)})`);
      break;
    case 'move_backward':
      push(`${indent}robot.move_backward(${num('distance', 1.0)}, speed=${num('speed', 0.5)})`);
      break;
    case 'turn_left':
      push(`${indent}robot.turn_left(${num('angle', 90)})`);
      break;
    case 'turn_right':
      push(`${indent}robot.turn_right(${num('angle', 90)})`);
      break;
    case 'stop':
      push(`${indent}robot.stop()`);
      break;
    case 'move_above_object':
      push(`${indent}arm.move_above(${pyStr(str('anchor', 'obj1'))}, speed=${pyStr(str('arm_speed', 'medium'))})`);
      break;
    case 'move_to_target':
      push(`${indent}arm.move_to_target(${pyStr(str('anchor', 'zone_a'))}, speed=${pyStr(str('arm_speed', 'medium'))})`);
      break;
    case 'pick':
      push(`${indent}arm.pick(height_cm=${num('grasp_height_cm', 2)})`);
      break;
    case 'place':
      push(`${indent}arm.place(height_cm=${num('grasp_height_cm', 2)})`);
      break;
    case 'reset_pose':
      push(`${indent}arm.reset_pose()`);
      break;
    case 'load_cargo':
      push(`${indent}robot.load_cargo()`);
      break;
    case 'unload_cargo':
      push(`${indent}robot.unload_cargo()`);
      break;
    case 'photo':
      push(`${indent}robot.photo()`);
      break;
    case 'guard_obstacle_stop': {
      const sd = num('safety_distance', 0.5);
      state.guardDist = sd;
      push(`${indent}robot.guard_obstacle_stop(safety_distance=${sd})`);
      break;
    }
    case 'recognize_color':
      state.hasColorVar = true;
      push(`${indent}color = robot.recognize_color(${pyStr(str('target', 'auto'))})`);
      break;
    case 'recognize_sign':
      state.hasSignVar = true;
      push(`${indent}sign = robot.recognize_sign(${pyStr(str('target', 'auto'))})`);
      break;
    case 'read_meter':
      state.hasMeterVar = true;
      push(`${indent}reading, reading_normal = robot.read_meter(${pyStr(str('target', 'auto'))})`);
      break;
    case 'detect_object':
      state.hasObjectVar = true;
      push(`${indent}found = robot.detect_object(${pyStr(str('target', 'auto'))})`);
      break;
    case 'repeat': {
      const times = Math.max(1, Math.min(10, Math.round(num('times', 3))));
      push(`${indent}for _ in range(${times}):`);
      const body = node.children ?? [];
      if (body.length === 0) {
        push(`${indent}    pass`);
      } else {
        for (const child of body) {
          lines.push(...emitBlockLines(child, `${indent}    `, globalParams, state, depth + 1));
        }
      }
      break;
    }
    case 'wait':
      push(`${indent}robot.wait(${Math.max(0.5, Math.min(10, num('seconds', 1)))})`);
      break;
    case 'if_do': {
      const condName = str('condition', 'obstacle_within');
      if (condName === 'var_gt_1' && !state.declaredVars.has('count')) {
        state.declaredVars.add('count');
        push(`${indent}count = 0`);
      }
      const cond = conditionToPython(condName, num('safety_distance', state.guardDist), state);
      push(`${indent}if ${cond}:`);
      const body = node.children ?? [];
      if (body.length === 0) {
        push(`${indent}    pass`);
      } else {
        const branchState = cloneEmitState(state);
        for (const child of body) {
          lines.push(...emitBlockLines(child, `${indent}    `, globalParams, branchState, depth + 1));
        }
      }
      break;
    }
    case 'if_else': {
      const condName = str('condition', 'color_is_red');
      if (condName === 'var_gt_1' && !state.declaredVars.has('count')) {
        state.declaredVars.add('count');
        push(`${indent}count = 0`);
      }
      const cond = conditionToPython(condName, num('safety_distance', state.guardDist), state);
      push(`${indent}if ${cond}:`);
      const body = node.children ?? [];
      const thenState = cloneEmitState(state);
      if (body.length === 0) {
        push(`${indent}    pass`);
      } else {
        for (const child of body) {
          lines.push(...emitBlockLines(child, `${indent}    `, globalParams, thenState, depth + 1));
        }
      }
      push(`${indent}else:`);
      const elseBody = node.elseChildren ?? [];
      const elseState = cloneEmitState(state);
      if (elseBody.length === 0) {
        push(`${indent}    pass`);
      } else {
        for (const child of elseBody) {
          lines.push(...emitBlockLines(child, `${indent}    `, globalParams, elseState, depth + 1));
        }
      }
      // Only propagate bindings guaranteed to exist across both branches
      state.hasColorVar = state.hasColorVar || (thenState.hasColorVar && elseState.hasColorVar);
      state.hasSignVar = state.hasSignVar || (thenState.hasSignVar && elseState.hasSignVar);
      state.hasMeterVar = state.hasMeterVar || (thenState.hasMeterVar && elseState.hasMeterVar);
      state.hasObjectVar = state.hasObjectVar || (thenState.hasObjectVar && elseState.hasObjectVar);
      for (const v of thenState.declaredVars) {
        if (elseState.declaredVars.has(v)) state.declaredVars.add(v);
      }
      break;
    }
    case 'set_var': {
      const vn = pyIdent(str('var_name', 'count'));
      state.declaredVars.add(vn);
      push(`${indent}${vn} = ${num('value', 0)}`);
      break;
    }
    case 'change_var': {
      const vn = pyIdent(str('var_name', 'count'));
      if (!state.declaredVars.has(vn)) {
        state.declaredVars.add(vn);
        push(`${indent}${vn} = 0`);
      }
      push(`${indent}${vn} += ${num('delta', 1)}`);
      break;
    }
    case 'duck_nod':
      push(`${indent}robot.nod()`);
      break;
    case 'duck_flap':
      push(`${indent}robot.flap_wings()`);
      break;
    case 'duck_greet':
      push(`${indent}robot.greet()`);
      break;
    case 'fhl_spin':
      push(`${indent}robot.spin_360()`);
      break;
    case 'fhl_flash':
      push(`${indent}robot.flash_lights()`);
      break;
    case 'fhl_boost':
      push(`${indent}robot.set_cruise_mode(True)`);
      break;
    default:
      push(`${indent}# 未知积木: ${sanitizeCommentText(node.type)}`);
  }
  return lines;
}

/**
 * ST-15（PRD V2.0 升为 P0）：带积木 blockId 映射的 Python 只读对照行，
 * 供前端拖拽/选中/运行积木时 1 秒内高亮同步对应 Python 语句。
 */
export function programToPythonLines(
  program: Program,
  globalParams: Record<string, number> = {},
): PythonCodeLine[] {
  const lines: PythonCodeLine[] = [
    { line: `# YQ Arena 具身智能教育实训平台 · 单元 ${sanitizeCommentText(program.unit_id)}` },
    { line: '# 根据左侧积木实时同步生成的 Python 只读对照代码' },
    { line: '' },
  ];
  if (program.blocks.length === 0) {
    lines.push({ line: '# 拖入积木后这里会实时显示对应的 Python 代码' });
    return lines;
  }
  const state: EmitState = {
    guardDist:
      typeof globalParams.safety_distance === 'number' && Number.isFinite(globalParams.safety_distance)
        ? globalParams.safety_distance
        : 0.5,
    hasColorVar: false,
    hasSignVar: false,
    hasMeterVar: false,
    hasObjectVar: false,
    declaredVars: new Set<string>(),
  };
  const hoistedVars = collectVarsNeedingTopLevelInit(program.blocks);
  for (const vn of hoistedVars) {
    state.declaredVars.add(vn);
    lines.push({ line: `${vn} = 0` });
  }
  for (const b of program.blocks) {
    lines.push(...emitBlockLines(b, '', globalParams, state, 0));
  }
  return lines;
}

/**
 * ST-15：Python 对照视图只读代码生成（函数名与二期实验模式接口一致）
 */
export function programToPython(
  program: Program,
  globalParams: Record<string, number> = {},
): string {
  return programToPythonLines(program, globalParams)
    .map((x) => x.line)
    .join('\n');
}
