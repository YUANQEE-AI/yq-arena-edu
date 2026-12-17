import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import {
  BLOCK_CATALOG,
  BLOCK_CATEGORIES,
  type BlockCategory,
  type BlockNode,
  type BlockType,
  type Program,
  type SceneAnchor,
} from '@yq-edu/shared';
import { Volume2, PanelLeftClose, PanelLeftOpen, Crosshair } from 'lucide-react';
import { speakOffline, stopSpeaking } from '../utils/tts';
import { playSnapSound } from '../utils/sound';

export interface BlocklyEditorHandle {
  undo: () => void;
  redo: () => void;
  clearAndReset: () => void;
  loadProgram: (program: Program) => void;
  appendBlock: (type: BlockType) => void;
  highlightBlock: (blockId: string | null) => void;
  getProgram: () => Program;
}

export interface BlocklyEditorProps {
  unitId: string;
  allowedBlocks: string[];
  anchors: SceneAnchor[];
  program: Program;
  globalParams: Record<string, number>;
  activeBlockId?: string | null;
  readOnly?: boolean;
  onChange: (program: Program) => void;
  onUndoRedoState?: (canUndo: boolean, canRedo: boolean) => void;
  onSelectBlock?: (blockId: string | null) => void;
}

const YQ_THEME = Blockly.Theme.defineTheme('yq_edu_theme', {
  name: 'yq_edu_theme',
  base: Blockly.Themes.Classic,
  blockStyles: {
    task: { colourPrimary: '#4E5D6C', colourSecondary: '#3E4B57', colourTertiary: '#323D47' },
    motion: { colourPrimary: '#2D66A8', colourSecondary: '#235187', colourTertiary: '#1B3F69' },
    manipulation: { colourPrimary: '#5A4CA6', colourSecondary: '#473B87', colourTertiary: '#392F6E' },
    transport: { colourPrimary: '#1F7A7A', colourSecondary: '#175E5E', colourTertiary: '#114A4A' },
    perception: { colourPrimary: '#2E7D52', colourSecondary: '#236340', colourTertiary: '#1B4E32' },
    control: { colourPrimary: '#A6660F', colourSecondary: '#85510A', colourTertiary: '#6B4007' },
    robot_action: { colourPrimary: '#9C3D6E', colourSecondary: '#7D2F57', colourTertiary: '#632445' },
  },
  categoryStyles: {
    task: { colour: '#4E5D6C' },
    motion: { colour: '#2D66A8' },
    manipulation: { colour: '#5A4CA6' },
    transport: { colour: '#1F7A7A' },
    perception: { colour: '#2E7D52' },
    control: { colour: '#A6660F' },
    robot_action: { colour: '#9C3D6E' },
  },
  componentStyles: {
    workspaceBackgroundColour: '#F8FAFC',
    toolboxBackgroundColour: '#EFF3F8',
    toolboxForegroundColour: '#0F172A',
    flyoutBackgroundColour: '#F3F6FA',
    flyoutForegroundColour: '#0F172A',
    flyoutOpacity: 0.98,
    scrollbarColour: '#CBD5E1',
    scrollbarOpacity: 0.75,
  },
  fontStyle: {
    family: '"PingFang SC", "Microsoft YaHei", sans-serif',
    weight: '600',
    size: 12,
  },
});

const CATEGORY_ORDER: BlockCategory[] = [
  'task',
  'motion',
  'manipulation',
  'transport',
  'perception',
  'control',
  'robot_action',
];

function blockTypeKey(t: string): string {
  return `yq_${t}`;
}

function unprefixType(bt: string): string {
  return bt.startsWith('yq_') ? bt.slice(3) : bt;
}

function registerYqBlocks(anchors: SceneAnchor[], globalParams: Record<string, number>) {
  const navAnchors = anchors.filter((a) => a.type !== 'obstacle' && a.type !== 'start');
  const objAnchors = anchors.filter((a) => a.type === 'object');
  const targetAnchors = anchors.filter((a) => a.type === 'target' || a.type === 'shelf');
  const allPercept = anchors.filter((a) => ['object', 'sign', 'meter', 'checkpoint'].includes(a.type));

  const toDropdown = (list: SceneAnchor[], fallbackLabel: string, fallbackId: string): Array<[string, string]> => {
    if (list.length === 0) return [[fallbackLabel, fallbackId]];
    return list.map((a) => [a.label, a.id]);
  };

  for (const def of Object.values(BLOCK_CATALOG)) {
    const key = blockTypeKey(def.type);
    Blockly.Blocks[key] = {
      init: function (this: Blockly.Block) {
        this.setStyle(def.category);
        if (def.isHat) {
          this.setNextStatement(true, null);
        } else if (def.isConditionOnly) {
          this.setOutput(true, 'Boolean');
        } else {
          this.setPreviousStatement(true, null);
          this.setNextStatement(true, null);
        }

        const header = this.appendDummyInput();
        header.appendField(def.label);

        for (const p of def.params) {
          if (p.kind === 'anchor') {
            let opts: Array<[string, string]>;
            if (def.type === 'move_above_object') opts = toDropdown(objAnchors.length ? objAnchors : anchors, '物体 1', 'obj_red');
            else if (def.type === 'move_to_target') opts = toDropdown(targetAnchors.length ? targetAnchors : anchors, '目标区', 'zone_red');
            else opts = toDropdown(navAnchors.length ? navAnchors : anchors, '1 号点', 'p1');
            header.appendField(new Blockly.FieldDropdown(opts), `P_${p.name}`);
          } else if (p.kind === 'object') {
            const opts: Array<[string, string]> = [
              ['眼前目标', 'auto'],
              ...allPercept.map((a): [string, string] => [a.label, a.id]),
            ];
            header.appendField(new Blockly.FieldDropdown(opts), `P_${p.name}`);
          } else if (p.kind === 'enum' || p.kind === 'condition') {
            const opts: Array<[string, string]> = (p.options ?? []).map((o) => [o.label, o.value]);
            header.appendField(new Blockly.FieldDropdown(opts.length ? opts : [['默认', 'default']]), `P_${p.name}`);
          } else if (p.kind === 'number') {
            const initVal = typeof globalParams[p.name] === 'number' ? globalParams[p.name] : Number(p.defaultValue);
            header.appendField(` ${p.label}`);
            header.appendField(
              new Blockly.FieldNumber(initVal, p.min ?? -100, p.max ?? 100, p.step ?? 0.1),
              `P_${p.name}`,
            );
            if (p.unit) header.appendField(p.unit);
          }
        }

        if (def.hasChildren) {
          this.appendStatementInput('DO').appendField(def.type === 'repeat' ? '执行' : '就');
        }
        if (def.hasElseChildren) {
          this.appendStatementInput('ELSE').appendField('否则');
        }

        this.setTooltip(def.ttsText);
      },
    };
  }
}

function workspaceToProgram(ws: Blockly.WorkspaceSvg, unitId: string, allowedSet: Set<string>): Program {
  const serializeChain = (block: Blockly.Block | null): BlockNode[] => {
    const out: BlockNode[] = [];
    let cur = block;
    while (cur) {
      const type = unprefixType(cur.type);
      const def = BLOCK_CATALOG[type as BlockType];
      if (def && allowedSet.has(type)) {
        const params: Record<string, string | number | boolean> = {};
        for (const p of def.params) {
          const v = cur.getFieldValue(`P_${p.name}`);
          if (v !== null && v !== undefined) {
            params[p.name] = p.kind === 'number' ? Number(v) : String(v);
          }
        }
        const node: BlockNode = {
          id: cur.id,
          type,
          ...(Object.keys(params).length > 0 ? { params } : {}),
        };
        if (def.hasChildren) {
          node.children = serializeChain(cur.getInputTargetBlock('DO'));
        }
        if (def.hasElseChildren) {
          node.elseChildren = serializeChain(cur.getInputTargetBlock('ELSE'));
        }
        out.push(node);
      }
      cur = cur.getNextBlock();
    }
    return out;
  };

  const tops = ws.getTopBlocks(true);
  const hat = tops.find((b) => unprefixType(b.type) === 'start_task');
  // 当存在「开始任务」帽子块时，仅序列化挂载在其主链上的积木，避免拖开未拼接的散块被悄悄执行
  const blocks: BlockNode[] = [];
  if (hat) {
    blocks.push(...serializeChain(hat));
  } else {
    for (const t of tops) {
      blocks.push(...serializeChain(t));
    }
  }
  return {
    program_version: '1.0',
    unit_id: unitId,
    view: 'blocks',
    blocks,
  };
}

function programToWorkspace(
  ws: Blockly.WorkspaceSvg,
  program: Program,
  allowedSet: Set<string>,
  globalParams: Record<string, number>,
) {
  Blockly.Events.disable();
  try {
    ws.clear();
    const buildChain = (nodes: BlockNode[]): Blockly.Block | null => {
      let first: Blockly.Block | null = null;
      let prev: Blockly.Block | null = null;
      for (const node of nodes) {
        if (!allowedSet.has(node.type)) continue;
        const key = blockTypeKey(node.type);
        if (!Blockly.Blocks[key]) continue;
        const blk = ws.newBlock(key, node.id);
        const def = BLOCK_CATALOG[node.type as BlockType];
        if (def) {
          for (const p of def.params) {
            const field = blk.getField(`P_${p.name}`);
            if (!field) continue;
            const val =
              p.kind === 'number' && typeof globalParams[p.name] === 'number'
                ? globalParams[p.name]
                : node.params?.[p.name] ?? p.defaultValue;
            try {
              field.setValue(val);
            } catch {
              // keep valid default
            }
          }
          if (def.hasChildren && node.children?.length) {
            const firstChild = buildChain(node.children);
            const conn = blk.getInput('DO')?.connection;
            if (firstChild?.previousConnection && conn) conn.connect(firstChild.previousConnection);
          }
          if (def.hasElseChildren && node.elseChildren?.length) {
            const firstElse = buildChain(node.elseChildren);
            const conn = blk.getInput('ELSE')?.connection;
            if (firstElse?.previousConnection && conn) conn.connect(firstElse.previousConnection);
          }
        }
        blk.initSvg();
        blk.render();
        if (!first) first = blk;
        if (prev?.nextConnection && blk.previousConnection) {
          prev.nextConnection.connect(blk.previousConnection);
        }
        prev = blk;
      }
      return first;
    };

    const head = buildChain(program.blocks);
    if (head) {
      head.moveBy(18, 18);
    }
  } finally {
    Blockly.Events.enable();
  }
}

export const BlocklyEditor = React.forwardRef<BlocklyEditorHandle, BlocklyEditorProps>(
  function BlocklyEditor(
    {
      unitId,
      allowedBlocks,
      anchors,
      program,
      globalParams,
      activeBlockId = null,
      readOnly = false,
      onChange,
      onUndoRedoState,
      onSelectBlock,
    },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const wsRef = useRef<Blockly.WorkspaceSvg | null>(null);
    const suppressChangeRef = useRef(false);
    const [selectedCat, setSelectedCat] = useState<BlockCategory | null>(null);
    const [drawerOpen, setDrawerOpen] = useState(true);
    const [justAddedType, setJustAddedType] = useState<string | null>(null);
    const [speakingBlockType, setSpeakingBlockType] = useState<string | null>(null);
    const speakingBlockRef = useRef<string | null>(null);
    useEffect(() => {
      speakingBlockRef.current = speakingBlockType;
    }, [speakingBlockType]);
    useEffect(() => {
      return () => {
        if (speakingBlockRef.current) stopSpeaking();
      };
    }, []);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const onUndoRef = useRef(onUndoRedoState);
    onUndoRef.current = onUndoRedoState;
    const onSelectBlockRef = useRef(onSelectBlock);
    onSelectBlockRef.current = onSelectBlock;

    const allowedKey = allowedBlocks.join(',');
    const anchorsKey = anchors.map((a) => `${a.id}:${a.label}:${a.type}`).join('|');

    const groupedBlocks = CATEGORY_ORDER.map((cat) => {
      const items = allowedBlocks
        .map((t) => BLOCK_CATALOG[t as BlockType])
        .filter((d): d is NonNullable<typeof d> => Boolean(d) && d.category === cat && !d.isConditionOnly);
      return { meta: BLOCK_CATEGORIES[cat], items };
    }).filter((g) => g.items.length > 0);

    useEffect(() => {
      if (!selectedCat && groupedBlocks.length > 0) {
        setSelectedCat(groupedBlocks[0].meta.id);
      } else if (selectedCat && !groupedBlocks.some((g) => g.meta.id === selectedCat)) {
        setSelectedCat(groupedBlocks[0]?.meta.id ?? null);
      }
    }, [allowedKey]);

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;

      const allowedSet = new Set(allowedBlocks);
      registerYqBlocks(anchors, globalParams);

      const ws = Blockly.inject(host, {
        renderer: 'zelos',
        theme: YQ_THEME,
        media: `${import.meta.env.BASE_URL}blockly-media/`,
        readOnly,
        trashcan: !readOnly,
        maxTrashcanContents: 12,
        sounds: false,
        move: {
          scrollbars: { horizontal: true, vertical: true },
          drag: true,
          wheel: true,
        },
        zoom: {
          controls: true,
          wheel: false,
          startScale: 0.87,
          maxScale: 1.35,
          minScale: 0.6,
        },
        grid: {
          spacing: 24,
          length: 2,
          colour: '#E4E0D5',
          snap: true,
        },
      });
      ws.MAX_UNDO = 60;
      wsRef.current = ws;

      suppressChangeRef.current = true;
      programToWorkspace(ws, program, allowedSet, globalParams);
      ws.clearUndo();
      suppressChangeRef.current = false;
      onUndoRef.current?.(false, false);

      const listener = (ev: Blockly.Events.Abstract) => {
        if (suppressChangeRef.current) return;
        if (ev.type === Blockly.Events.SELECTED) {
          const sel = ev as Blockly.Events.Selected;
          onSelectBlockRef.current?.(sel.newElementId ?? null);
          return;
        }
        if (ev.isUiEvent) return;
        const maybeBlockId = (ev as { blockId?: string }).blockId;
        if (maybeBlockId) {
          onSelectBlockRef.current?.(maybeBlockId);
        }
        if (!readOnly && ev.type === Blockly.Events.BLOCK_MOVE) {
          const mv = ev as Blockly.Events.BlockMove;
          if (mv.newParentId && mv.newParentId !== mv.oldParentId) {
            playSnapSound();
          }
        }
        const nextProg = workspaceToProgram(ws, unitId, allowedSet);
        onChangeRef.current(nextProg);
        onUndoRef.current?.(ws.getUndoStack().length > 0, ws.getRedoStack().length > 0);
      };
      ws.addChangeListener(listener);

      let resizeRaf = 0;
      const ro = new ResizeObserver(() => {
        if (resizeRaf) cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(() => {
          if (wsRef.current) Blockly.svgResize(wsRef.current);
        });
      });
      ro.observe(host);

      return () => {
        if (resizeRaf) cancelAnimationFrame(resizeRaf);
        ro.disconnect();
        ws.removeChangeListener(listener);
        ws.dispose();
        wsRef.current = null;
      };
    }, [unitId, allowedKey, anchorsKey, readOnly]);

    // 抽屉折叠/展开时触发平滑尺寸重算
    useEffect(() => {
      const id = requestAnimationFrame(() => {
        if (wsRef.current) Blockly.svgResize(wsRef.current);
      });
      return () => cancelAnimationFrame(id);
    }, [drawerOpen]);

    // 快捷键支持（高年级/教师 Ctrl/Cmd+Z 撤销、Shift+Z 重做；低龄仍可纯点击）
    useEffect(() => {
      if (readOnly) return;
      const onKey = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
          const ws = wsRef.current;
          if (!ws) return;
          e.preventDefault();
          ws.undo(e.shiftKey);
          onChangeRef.current(workspaceToProgram(ws, unitId, new Set(allowedBlocks)));
          onUndoRef.current?.(ws.getUndoStack().length > 0, ws.getRedoStack().length > 0);
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [readOnly, unitId, allowedKey]);

    // 全局参数滑块同步所有同类积木（ST-05）
    useEffect(() => {
      const ws = wsRef.current;
      if (!ws) return;
      Blockly.Events.disable();
      try {
        for (const blk of ws.getAllBlocks(false)) {
          for (const [pname, pval] of Object.entries(globalParams)) {
            const field = blk.getField(`P_${pname}`);
            if (field && Number(field.getValue()) !== pval) {
              field.setValue(pval);
            }
          }
        }
      } finally {
        Blockly.Events.enable();
      }
    }, [JSON.stringify(globalParams)]);

    // 运行中高亮当前执行积木（ST-06）
    useEffect(() => {
      const ws = wsRef.current;
      if (!ws) return;
      for (const b of ws.getAllBlocks(false)) {
        b.getSvgRoot()?.classList.toggle('yq-running-block', Boolean(activeBlockId && b.id === activeBlockId));
      }
    }, [activeBlockId]);

    const appendBlockToChain = (type: BlockType) => {
      const ws = wsRef.current;
      if (!ws || readOnly) return;
      const key = blockTypeKey(type);
      if (!Blockly.Blocks[key]) return;
      Blockly.Events.setGroup(true);
      let blk: Blockly.BlockSvg;
      try {
        blk = ws.newBlock(key);
        const def = BLOCK_CATALOG[type];
        for (const p of def.params) {
          if (p.kind === 'number' && typeof globalParams[p.name] === 'number') {
            blk.getField(`P_${p.name}`)?.setValue(globalParams[p.name]);
          }
        }
        blk.initSvg();
        blk.render();

        const tops = ws.getTopBlocks(true);
        const hat = tops.find((b) => unprefixType(b.type) === 'start_task') ?? tops[0];
        if (hat && !def.isHat && blk.previousConnection) {
          let tail = hat;
          while (tail.getNextBlock()) tail = tail.getNextBlock()!;
          if (tail.nextConnection) {
            tail.nextConnection.connect(blk.previousConnection);
          }
        } else {
          blk.moveBy(18, 18 + tops.length * 60);
        }
      } finally {
        Blockly.Events.setGroup(false);
      }

      playSnapSound();
      onSelectBlockRef.current?.(blk.id);
      setJustAddedType(type);
      window.setTimeout(() => setJustAddedType((cur) => (cur === type ? null : cur)), 550);
      try {
        ws.centerOnBlock(blk.id);
      } catch {
        // ignore
      }
    };

    const recenterWorkspace = () => {
      const ws = wsRef.current;
      if (!ws) return;
      ws.setScale(0.87);
      const tops = ws.getTopBlocks(true);
      if (tops[0]) {
        const xy = tops[0].getRelativeToSurfaceXY();
        tops[0].moveBy(18 - xy.x, 18 - xy.y);
      }
      ws.scroll(0, 0);
    };

    useImperativeHandle(ref, () => ({
      undo() {
        const ws = wsRef.current;
        if (!ws || readOnly) return;
        ws.undo(false);
        onChangeRef.current(workspaceToProgram(ws, unitId, new Set(allowedBlocks)));
        onUndoRef.current?.(ws.getUndoStack().length > 0, ws.getRedoStack().length > 0);
      },
      redo() {
        const ws = wsRef.current;
        if (!ws || readOnly) return;
        ws.undo(true);
        onChangeRef.current(workspaceToProgram(ws, unitId, new Set(allowedBlocks)));
        onUndoRef.current?.(ws.getUndoStack().length > 0, ws.getRedoStack().length > 0);
      },
      clearAndReset() {
        const ws = wsRef.current;
        if (!ws || readOnly) return;
        const resetProg: Program = {
          program_version: '1.0',
          unit_id: unitId,
          view: 'blocks',
          blocks: allowedBlocks.includes('start_task') ? [{ id: `start_${Date.now()}`, type: 'start_task' }] : [],
        };
        suppressChangeRef.current = true;
        programToWorkspace(ws, resetProg, new Set(allowedBlocks), globalParams);
        ws.clearUndo();
        suppressChangeRef.current = false;
        onChangeRef.current(resetProg);
        onUndoRef.current?.(false, false);
      },
      loadProgram(nextProg) {
        const ws = wsRef.current;
        if (!ws) return;
        suppressChangeRef.current = true;
        programToWorkspace(ws, nextProg, new Set(allowedBlocks), globalParams);
        ws.clearUndo();
        suppressChangeRef.current = false;
        onChangeRef.current(workspaceToProgram(ws, unitId, new Set(allowedBlocks)));
        onUndoRef.current?.(false, false);
      },
      appendBlock: appendBlockToChain,
      highlightBlock(bid) {
        const ws = wsRef.current;
        if (!ws) return;
        for (const b of ws.getAllBlocks(false)) {
          b.getSvgRoot()?.classList.toggle('yq-running-block', Boolean(bid && b.id === bid));
        }
      },
      getProgram() {
        const ws = wsRef.current;
        if (!ws) return program;
        return workspaceToProgram(ws, unitId, new Set(allowedBlocks));
      },
    }));

    const activeGroup = groupedBlocks.find((g) => g.meta.id === selectedCat) ?? groupedBlocks[0];

    return (
      <div className="flex h-full w-full overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] shadow-[0_1px_2px_rgba(20,20,20,0.04)]">
        {/* 左侧积木工具箱：大字号类别列 + 可折叠单行积木抽屉 */}
        {!readOnly && (
          <div className="flex h-full shrink-0 border-r border-[#E2E8F0] bg-[#EFF3F8]">
            <div className="flex w-[74px] flex-col gap-1.5 border-r border-[#E2E8F0] p-1.5">
              <div className="pt-0.5 pb-1 text-center text-xs font-extrabold text-[#475569]">积木</div>
              {groupedBlocks.map(({ meta }) => {
                const active = drawerOpen && activeGroup?.meta.id === meta.id;
                return (
                  <button
                    key={meta.id}
                    type="button"
                    onClick={() => {
                      if (selectedCat === meta.id && drawerOpen) {
                        setDrawerOpen(false);
                      } else {
                        setSelectedCat(meta.id);
                        setDrawerOpen(true);
                      }
                    }}
                    className={`yq-nav-item flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[14px] font-bold transition cursor-pointer ${
                      active
                        ? 'yq-nav-item-active text-[#0F172A]'
                        : 'text-[#475569] hover:bg-white/70 hover:text-[#0F172A]'
                    }`}
                  >
                    <span className="h-3 w-7 rounded-full" style={{ backgroundColor: meta.color }} />
                    <span>{meta.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className="mt-auto flex min-h-[40px] flex-col items-center justify-center rounded-xl text-[#475569] transition hover:bg-white/75 hover:text-[#0F172A] cursor-pointer"
                title={drawerOpen ? '收起积木栏，扩大编辑区' : '展开积木栏'}
              >
                {drawerOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
                <span className="mt-0.5 text-[10px] font-semibold">{drawerOpen ? '收起' : '展开'}</span>
              </button>
            </div>

            {drawerOpen && (
              <div className="flex w-[168px] xl:w-[184px] flex-col gap-2 overflow-y-auto bg-[#F8FAFC] p-2">
                <div className="flex items-center justify-between px-0.5 text-[11px] font-semibold text-[#475569]">
                  <span>点击添加到末尾</span>
                  <span className="rounded-md bg-[#E9EAE4] px-1.5 py-0.5 text-[10px] font-bold text-[#0F172A]">
                    {activeGroup?.items.length ?? 0}
                  </span>
                </div>
                {activeGroup?.items.map((def) => {
                  const catMeta = BLOCK_CATEGORIES[def.category];
                  const added = justAddedType === def.type;
                  return (
                    <div
                      key={def.type}
                      className={`group flex items-stretch overflow-hidden rounded-xl border-2 bg-white transition ${
                        added ? 'scale-[0.97] ring-2 ring-[#EA5B18]/45' : 'shadow-[0_1px_2px_rgba(20,20,20,0.05)] hover:shadow-sm'
                      }`}
                      style={{ borderColor: added ? '#EA5B18' : catMeta.borderColor }}
                    >
                      <button
                        type="button"
                        onClick={() => appendBlockToChain(def.type)}
                        className="flex min-h-[48px] flex-1 items-center justify-between gap-1 px-2.5 py-2 text-left text-[15px] font-bold text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                        style={{ borderLeft: `6px solid ${catMeta.color}` }}
                        title={`点击添加：${def.ttsText}`}
                      >
                        <span className="leading-snug">{def.label}</span>
                        <span className="shrink-0 text-xs font-extrabold text-[#0E3386] opacity-0 transition group-hover:opacity-100">
                          {added ? '✓' : '+'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (speakingBlockType === def.type) {
                            stopSpeaking();
                            setSpeakingBlockType(null);
                            return;
                          }
                          speakOffline(`${def.label}。${def.ttsText}`, {
                            onStart: () => setSpeakingBlockType(def.type),
                            onEnd: () =>
                              setSpeakingBlockType((cur) => (cur === def.type ? null : cur)),
                          });
                        }}
                        aria-label={speakingBlockType === def.type ? '停止点读' : `点读${def.label}`}
                        title={speakingBlockType === def.type ? '点击停止朗读' : '点读积木说明'}
                        className={`flex w-8 shrink-0 items-center justify-center border-l border-[#E2E8F0] transition cursor-pointer ${
                          speakingBlockType === def.type
                            ? 'bg-[#FFF3EC] text-[#EA5B18]'
                            : 'text-[#475569] hover:bg-[#EAEFFA] hover:text-[#0E3386]'
                        }`}
                      >
                        <Volume2 className={`h-3.5 w-3.5 ${speakingBlockType === def.type ? 'animate-pulse' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 积木拖拽画布：顶部独立非遮挡标题栏 + 画布区 */}
        <div className="flex h-full min-w-0 flex-1 flex-col">
          <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[#E2E8F0] bg-white/92 px-2.5">
            <span
              className="min-w-0 truncate whitespace-nowrap text-xs font-semibold text-[#475569]"
              title={readOnly ? '积木程序（只读）' : '编辑区 · 拖拽拼接或改选项'}
            >
              {readOnly ? '积木程序（只读）' : '编辑区 · 拖拽拼接或改选项'}
            </span>
            {!readOnly && (
              <button
                type="button"
                onClick={recenterWorkspace}
                className="yq-btn-secondary yq-btn-sm shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-lg bg-white cursor-pointer"
                title="整理并复位积木视图"
              >
                <Crosshair className="h-3 w-3 shrink-0" />
                <span>复位视图</span>
              </button>
            )}
          </div>
          <div ref={hostRef} className="min-h-0 w-full flex-1" />
        </div>
      </div>
    );
  },
);
