import { getUnitBundle } from '@yq-edu/curriculum';
import type { LessonPlanUnitConfig } from '@yq-edu/shared';

// Older plans store open_params as names. Resolve them against the curriculum,
// keeping teacher limits but never trusting an incomplete range from the client.
export function normalizeLessonSettings(unit: LessonPlanUnitConfig): LessonPlanUnitConfig | null {
  const task = unit?.unit_id && getUnitBundle(unit.unit_id)?.task;
  if (!task || ![1, 2, 3, 4].includes(unit.level)) return null;
  const allowed = unit.allowed_blocks ?? task.blocks.whitelist;
  if (!Array.isArray(allowed) || allowed.some((block) => typeof block !== 'string' || !block.trim())) return null;
  const specs: LessonPlanUnitConfig['open_params'] = [];
  const input = unit.open_params ?? [];
  if (!Array.isArray(input)) return null;
  for (const raw of input) {
    const name = typeof raw === 'string' ? raw : raw?.name;
    const base = task.params.find((p) => p.name === name);
    if (!base || specs.some((p) => p.name === name)) return null;
    const limits = typeof raw === 'string' ? base : raw;
    const min = limits.min ?? base.min;
    const max = limits.max ?? base.max;
    const value = limits.default ?? Math.max(min, Math.min(max, base.default));
    const step = limits.step ?? base.step;
    if (![min, max, value, step].every(Number.isFinite) || min < base.min - 1e-6 || max > base.max + 1e-6 ||
        min > max || value < min || value > max || step <= 0) return null;
    specs.push({ ...base, min, max, step, default: value });
  }
  return { ...unit, allowed_blocks: [...new Set(allowed)], open_params: specs };
}
