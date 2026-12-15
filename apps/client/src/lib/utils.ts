/**
 * 类名合并工具。
 *
 * 语义与 shadcn 生态的 `cn`（clsx + tailwind-merge）保持一致：接受任意嵌套的
 * 条件类名，过滤掉假值后拼接。本项目未引入 tailwind-merge，因此该实现不做
 * 冲突消解 —— 组件内部的默认样式已刻意避开调用方会覆盖的属性（圆角、边框、
 * 底色），从根上避免"两个类抢同一属性、谁赢取决于样式表顺序"的问题。
 */

export type ClassValue =
  | string
  | number
  | null
  | undefined
  | false
  | ClassValue[]
  | Record<string, boolean | null | undefined>;

function flatten(value: ClassValue, out: string[]): void {
  if (value === null || value === undefined || value === false || value === '' ) return;

  if (typeof value === 'string' || typeof value === 'number') {
    const text = String(value).trim();
    if (text) out.push(text);
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) flatten(item, out);
    return;
  }

  if (typeof value === 'object') {
    for (const [key, enabled] of Object.entries(value)) {
      if (enabled) out.push(key);
    }
  }
}

export function cn(...inputs: ClassValue[]): string {
  const out: string[] = [];
  for (const input of inputs) flatten(input, out);
  return out.join(' ');
}
