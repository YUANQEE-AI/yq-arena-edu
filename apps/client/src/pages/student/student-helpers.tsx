import React from 'react';
import type { Program } from '@yq-edu/shared';
import { useI18n } from '../../i18n';
import ipCheerImg from '../../assets/ip-cheer.webp';
import ipConfusedImg from '../../assets/ip-confused.webp';
import ipEncourageImg from '../../assets/ip-encourage.webp';
import ipGuideImg from '../../assets/ip-guide.webp';
import ipInspectImg from '../../assets/ip-inspect.webp';
import ipOopsImg from '../../assets/ip-oops.webp';
import ipPassImg from '../../assets/ip-pass.webp';
import ipWaitImg from '../../assets/ip-wait.webp';
import type { BrainStage } from './student-types';

export const STUDENT_MASCOTS = {
  cheer: ipCheerImg,
  confused: ipConfusedImg,
  encourage: ipEncourageImg,
  guide: ipGuideImg,
  inspect: ipInspectImg,
  oops: ipOopsImg,
  pass: ipPassImg,
  wait: ipWaitImg,
} as const;

export const WorkspaceModuleFallback: React.FC<{ label?: string }> = ({ label }) => {
  const { tx } = useI18n();
  return (
    <div className="flex h-full w-full items-center justify-center rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#64748B]">
      {label ?? tx('正在载入实训组件...', 'A carregar módulo de treino...', 'Loading training module...', '正在載入實訓元件...')}
    </div>
  );
};

/** 轻量离线 Python 语法着色（关键字/函数/字符串/数字/注释），零外部依赖 */
export function renderPythonSyntax(line: string): React.ReactNode {
  const commentIdx = line.indexOf('#');
  const code = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const comment = commentIdx >= 0 ? line.slice(commentIdx) : '';
  const tokens = code.split(/(\b(?:for|in|if|elif|else|range|True|False|None|def|return|while|and|or|not)\b|"[^"]*"|'[^']*'|\b\d+(?:\.\d+)?\b|[A-Za-z_]\w*(?=\())/g);
  return (
    <>
      {tokens.map((tok, i) => {
        if (!tok) return null;
        if (/^(for|in|if|elif|else|range|True|False|None|def|return|while|and|or|not)$/.test(tok)) {
          return <span key={i} className="font-semibold text-[#C084FC]">{tok}</span>;
        }
        if (/^["']/.test(tok)) {
          return <span key={i} className="text-[#86EFAC]">{tok}</span>;
        }
        if (/^\d/.test(tok)) {
          return <span key={i} className="text-[#FDBA74]">{tok}</span>;
        }
        if (/^[A-Za-z_]\w*$/.test(tok) && tokens[i + 1]?.startsWith('(')) {
          return <span key={i} className="text-[#7DD3FC]">{tok}</span>;
        }
        return <span key={i}>{tok}</span>;
      })}
      {comment && <span className="italic text-slate-500">{comment}</span>}
    </>
  );
}

/** 递归提取程序中的所有目标点位 ID 序列（用于 3D 规划虚线预览） */
export function extractPlannedAnchors(blocks: Program['blocks']): string[] {
  const seq: string[] = ['start'];
  const walk = (list: Program['blocks']) => {
    for (const b of list) {
      if (b.type === 'goto' && typeof b.params?.anchor === 'string') {
        seq.push(b.params.anchor);
      } else if (b.type === 'back_to_start') {
        seq.push('start');
      }
      if (b.children?.length) walk(b.children);
      if (b.elseChildren?.length) walk(b.elseChildren);
    }
  };
  walk(blocks);
  return seq;
}

export function countAllBlocks(blocks: Program['blocks'], depth = 0): number {
  if (depth > 8) return 0;
  let total = 0;
  for (const b of blocks) {
    total += 1;
    if (b.children?.length) total += countAllBlocks(b.children, depth + 1);
    if (b.elseChildren?.length) total += countAllBlocks(b.elseChildren, depth + 1);
  }
  return total;
}

export function hasGuardBlock(blocks: Program['blocks'], depth = 0): boolean {
  if (depth > 8) return false;
  for (const b of blocks) {
    if (b.type === 'guard_obstacle_stop') return true;
    if (b.children?.length && hasGuardBlock(b.children, depth + 1)) return true;
    if (b.elseChildren?.length && hasGuardBlock(b.elseChildren, depth + 1)) return true;
  }
  return false;
}

export function findBlockTypeById(blocks: Program['blocks'], targetId: string | null, depth = 0): string | null {
  if (!targetId || depth > 8) return null;
  for (const b of blocks) {
    if (b.id === targetId) return b.type;
    if (b.children?.length) {
      const hit = findBlockTypeById(b.children, targetId, depth + 1);
      if (hit) return hit;
    }
    if (b.elseChildren?.length) {
      const hit = findBlockTypeById(b.elseChildren, targetId, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

export function classifyBrainStage(blockType: string | null, eventType: string | null): BrainStage | null {
  if (eventType && ['photo', 'recognize', 'read_meter', 'obstacle_wait'].includes(eventType)) {
    return 'see';
  }
  if (!blockType) return null;
  if (['guard_obstacle_stop', 'recognize_color', 'recognize_sign', 'detect_object', 'see_obstacle', 'read_meter', 'photo'].includes(blockType)) {
    return 'see';
  }
  if (['if_do', 'if_else', 'repeat'].includes(blockType)) {
    return 'think';
  }
  return 'act';
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}
