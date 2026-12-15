import type { BlockNode, Program } from './schemas.js';

interface EmitState {
  guardDist: number;
  hasColorVar: boolean;
  hasSignVar: boolean;
  hasMeterVar: boolean;
  hasObjectVar: boolean;
  declaredVars: Set<string>;
}

const VALID_PY_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function pyStr(s: string): string {
  return JSON.stringify(s);
}

function pyIdent(name: string, fallback = 'count'): string {
  return VALID_PY_IDENT.test(name) ? name : fallback;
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

function emitBlock(
  node: BlockNode,
  indent: string,
  globalParams: Record<string, number>,
  state: EmitState,
  depth = 0,
): string[] {
  if (depth > 8) return [`${indent}# 嵌套层数已达上限（8 层）`];
  const p = node.params ?? {};
  const lines: string[] = [];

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
      lines.push(`${indent}robot.start_task()`);
      break;
    case 'end_task':
      lines.push(`${indent}robot.end_task()`);
      break;
    case 'back_to_start':
      lines.push(`${indent}robot.back_to_start()`);
      break;
    case 'goto':
      lines.push(`${indent}robot.goto(${pyStr(str('anchor', 'p1'))}, speed=${num('speed', 0.5)})`);
      break;
    case 'move_forward':
      lines.push(`${indent}robot.move_forward(${num('distance', 1.0)}, speed=${num('speed', 0.5)})`);
      break;
    case 'move_backward':
      lines.push(`${indent}robot.move_backward(${num('distance', 1.0)}, speed=${num('speed', 0.5)})`);
      break;
    case 'turn_left':
      lines.push(`${indent}robot.turn_left(${num('angle', 90)})`);
      break;
    case 'turn_right':
      lines.push(`${indent}robot.turn_right(${num('angle', 90)})`);
      break;
    case 'stop':
      lines.push(`${indent}robot.stop()`);
      break;
    case 'move_above_object':
      lines.push(`${indent}arm.move_above(${pyStr(str('anchor', 'obj1'))}, speed=${pyStr(str('arm_speed', 'medium'))})`);
      break;
    case 'move_to_target':
      lines.push(`${indent}arm.move_to_target(${pyStr(str('anchor', 'zone_a'))}, speed=${pyStr(str('arm_speed', 'medium'))})`);
      break;
    case 'pick':
      lines.push(`${indent}arm.pick(height_cm=${num('grasp_height_cm', 2)})`);
      break;
    case 'place':
      lines.push(`${indent}arm.place(height_cm=${num('grasp_height_cm', 2)})`);
      break;
    case 'reset_pose':
      lines.push(`${indent}arm.reset_pose()`);
      break;
    case 'load_cargo':
      lines.push(`${indent}robot.load_cargo()`);
      break;
    case 'unload_cargo':
      lines.push(`${indent}robot.unload_cargo()`);
      break;
    case 'photo':
      lines.push(`${indent}robot.photo()`);
      break;
    case 'guard_obstacle_stop': {
      const sd = num('safety_distance', 0.5);
      state.guardDist = sd;
      lines.push(`${indent}robot.guard_obstacle_stop(safety_distance=${sd})`);
      break;
    }
    case 'recognize_color':
      state.hasColorVar = true;
      lines.push(`${indent}color = robot.recognize_color(${pyStr(str('target', 'auto'))})`);
      break;
    case 'recognize_sign':
      state.hasSignVar = true;
      lines.push(`${indent}sign = robot.recognize_sign(${pyStr(str('target', 'auto'))})`);
      break;
    case 'read_meter':
      state.hasMeterVar = true;
      lines.push(`${indent}reading, reading_normal = robot.read_meter(${pyStr(str('target', 'auto'))})`);
      break;
    case 'detect_object':
      state.hasObjectVar = true;
      lines.push(`${indent}found = robot.detect_object(${pyStr(str('target', 'auto'))})`);
      break;
    case 'repeat': {
      const times = Math.max(1, Math.min(10, Math.round(num('times', 3))));
      lines.push(`${indent}for _ in range(${times}):`);
      const body = node.children ?? [];
      if (body.length === 0) {
        lines.push(`${indent}    pass`);
      } else {
        for (const child of body) {
          lines.push(...emitBlock(child, `${indent}    `, globalParams, state, depth + 1));
        }
      }
      break;
    }
    case 'wait':
      lines.push(`${indent}robot.wait(${Math.max(0.5, Math.min(10, num('seconds', 1)))})`);
      break;
    case 'if_do': {
      const condName = str('condition', 'obstacle_within');
      if (condName === 'var_gt_1' && !state.declaredVars.has('count')) {
        state.declaredVars.add('count');
        lines.push(`${indent}count = 0`);
      }
      const cond = conditionToPython(condName, num('safety_distance', state.guardDist), state);
      lines.push(`${indent}if ${cond}:`);
      const body = node.children ?? [];
      if (body.length === 0) {
        lines.push(`${indent}    pass`);
      } else {
        for (const child of body) {
          lines.push(...emitBlock(child, `${indent}    `, globalParams, state, depth + 1));
        }
      }
      break;
    }
    case 'if_else': {
      const condName = str('condition', 'color_is_red');
      if (condName === 'var_gt_1' && !state.declaredVars.has('count')) {
        state.declaredVars.add('count');
        lines.push(`${indent}count = 0`);
      }
      const cond = conditionToPython(condName, num('safety_distance', state.guardDist), state);
      lines.push(`${indent}if ${cond}:`);
      const body = node.children ?? [];
      if (body.length === 0) {
        lines.push(`${indent}    pass`);
      } else {
        for (const child of body) {
          lines.push(...emitBlock(child, `${indent}    `, globalParams, state, depth + 1));
        }
      }
      lines.push(`${indent}else:`);
      const elseBody = node.elseChildren ?? [];
      if (elseBody.length === 0) {
        lines.push(`${indent}    pass`);
      } else {
        for (const child of elseBody) {
          lines.push(...emitBlock(child, `${indent}    `, globalParams, state, depth + 1));
        }
      }
      break;
    }
    case 'set_var': {
      const vn = pyIdent(str('var_name', 'count'));
      state.declaredVars.add(vn);
      lines.push(`${indent}${vn} = ${num('value', 0)}`);
      break;
    }
    case 'change_var': {
      const vn = pyIdent(str('var_name', 'count'));
      if (!state.declaredVars.has(vn)) {
        state.declaredVars.add(vn);
        lines.push(`${indent}${vn} = 0`);
      }
      lines.push(`${indent}${vn} += ${num('delta', 1)}`);
      break;
    }
    case 'duck_nod':
      lines.push(`${indent}robot.nod()`);
      break;
    case 'duck_flap':
      lines.push(`${indent}robot.flap_wings()`);
      break;
    case 'duck_greet':
      lines.push(`${indent}robot.greet()`);
      break;
    case 'fhl_spin':
      lines.push(`${indent}robot.spin_360()`);
      break;
    case 'fhl_flash':
      lines.push(`${indent}robot.flash_lights()`);
      break;
    case 'fhl_boost':
      lines.push(`${indent}robot.set_cruise_mode(True)`);
      break;
    default:
      lines.push(`${indent}# 未知积木: ${node.type}`);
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
  const lines: string[] = [
    `# YQ Arena OS · 单元 ${program.unit_id}`,
    '# 根据左侧积木实时生成的 Python 对照代码',
    '',
  ];
  if (program.blocks.length === 0) {
    lines.push('# 拖入积木后这里会实时显示对应的 Python 代码');
    return lines.join('\n');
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
  for (const b of program.blocks) {
    lines.push(...emitBlock(b, '', globalParams, state, 0));
  }
  return lines.join('\n');
}
