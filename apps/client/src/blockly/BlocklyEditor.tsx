import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import {
  BLOCK_CATALOG,
  BLOCK_CATEGORIES,
  getBlockLabel,
  getBlockOptionLabel,
  getBlockParamLabel,
  getBlockTtsText,
  getBlockUnitLabel,
  type BlockCategory,
  type BlockNode,
  type BlockType,
  type Locale,
  type Program,
  type SceneAnchor,
} from '@yq-edu/shared';
import {
  Volume2,
  ChevronUp,
  ChevronDown,
  Crosshair,
  ZoomIn,
  ZoomOut,
  Undo2,
  Redo2,
  Trash2,
  Flag,
  Navigation,
  Hand,
  Package,
  Eye,
  Repeat,
  Sparkles,
  Plus,
  Check,
  type LucideIcon,
} from 'lucide-react';
import { speakOffline, stopSpeaking } from '../utils/tts';
import { playSnapSound } from '../utils/sound';
import { localizeAnchorLabel, pickLocaleText, tKey, useI18n } from '../i18n';

export interface BlocklyEditorHandle {
  undo: () => void;
  redo: () => void;
  clearAndReset: () => void;
  loadProgram: (program: Program) => void;
  appendBlock: (type: BlockType) => void;
  highlightBlock: (blockId: string | null) => void;
  selectBlock: (blockId: string | null) => void;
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
  canUndo?: boolean;
  canRedo?: boolean;
  blockCount?: number;
  onRequestClear?: () => void;
  onChange: (program: Program) => void;
  onParamChange?: (name: string, value: number) => void;
  onUndoRedoState?: (canUndo: boolean, canRedo: boolean) => void;
  onSelectBlock?: (blockId: string | null) => void;
}

const CATEGORY_ICONS: Record<BlockCategory, LucideIcon> = {
  task: Flag,
  motion: Navigation,
  manipulation: Hand,
  transport: Package,
  perception: Eye,
  control: Repeat,
  robot_action: Sparkles,
};

const CATEGORY_PALETTE: Record<
  BlockCategory,
  { highlight: string; primary: string; secondary: string; tertiary: string }
> = {
  task: { highlight: '#F17A3A', primary: '#E56522', secondary: '#CC5214', tertiary: '#AC410B' },
  motion: { highlight: '#3B82F6', primary: '#256FE8', secondary: '#1B5AC4', tertiary: '#15479E' },
  manipulation: { highlight: '#8B68F5', primary: '#744EE8', secondary: '#5E38CE', tertiary: '#4B29AD' },
  transport: { highlight: '#18AEB7', primary: '#0C9199', secondary: '#09767D', tertiary: '#075E63' },
  perception: { highlight: '#22B36A', primary: '#159957', secondary: '#0F7D46', tertiary: '#0B6337' },
  control: { highlight: '#EC9A1F', primary: '#D9820B', secondary: '#B86B06', tertiary: '#965504' },
  robot_action: { highlight: '#DE5593', primary: '#C83E7D', secondary: '#A92D66', tertiary: '#8A2152' },
};

const YQ_THEME = Blockly.Theme.defineTheme('yq_edu_theme', {
  name: 'yq_edu_theme',
  base: Blockly.Themes.Classic,
  startHats: true,
  blockStyles: {
    task: { colourPrimary: '#E56522', colourSecondary: '#CC5214', colourTertiary: '#AC410B' },
    motion: { colourPrimary: '#256FE8', colourSecondary: '#1B5AC4', colourTertiary: '#15479E' },
    manipulation: { colourPrimary: '#744EE8', colourSecondary: '#5E38CE', colourTertiary: '#4B29AD' },
    transport: { colourPrimary: '#0C9199', colourSecondary: '#09767D', colourTertiary: '#075E63' },
    perception: { colourPrimary: '#159957', colourSecondary: '#0F7D46', colourTertiary: '#0B6337' },
    control: { colourPrimary: '#D9820B', colourSecondary: '#B86B06', colourTertiary: '#965504' },
    robot_action: { colourPrimary: '#C83E7D', colourSecondary: '#A92D66', colourTertiary: '#8A2152' },
  },
  categoryStyles: {
    task: { colour: '#E56522' },
    motion: { colour: '#256FE8' },
    manipulation: { colour: '#744EE8' },
    transport: { colour: '#0C9199' },
    perception: { colour: '#159957' },
    control: { colour: '#D9820B' },
    robot_action: { colour: '#C83E7D' },
  },
  componentStyles: {
    workspaceBackgroundColour: '#FCFDFE',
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
    weight: '700',
    size: 13,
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

function registerYqBlocks(anchors: SceneAnchor[], globalParams: Record<string, number>, locale: Locale) {
  const navAnchors = anchors.filter((a) => a.type !== 'obstacle' && a.type !== 'start');
  const objAnchors = anchors.filter((a) => a.type === 'object');
  const targetAnchors = anchors.filter((a) => a.type === 'target' || a.type === 'shelf');
  const allPercept = anchors.filter((a) => ['object', 'sign', 'meter', 'checkpoint'].includes(a.type));

  const toDropdown = (list: SceneAnchor[], fallbackLabel: string, fallbackId: string): Array<[string, string]> => {
    if (list.length === 0) return [[fallbackLabel, fallbackId]];
    return list.map((a) => [localizeAnchorLabel(a.label, locale), a.id]);
  };

  const defaultObjLabel = pickLocaleText(locale, '物体 1', 'Objeto 1', 'Object 1');
  const defaultTargetLabel = pickLocaleText(locale, '目标区', 'Zona alvo', 'Target zone');
  const defaultPointLabel = pickLocaleText(locale, '1 号点', 'Ponto 1', 'Point 1');
  const defaultOptLabel = pickLocaleText(locale, '默认', 'Predefinido', 'Default');
  const autoTargetLabel = getBlockOptionLabel('auto', '眼前目标', locale);

  for (const def of Object.values(BLOCK_CATALOG)) {
    const key = blockTypeKey(def.type);
    const localizedLabel = getBlockLabel(def.type, locale);
    const localizedTts = getBlockTtsText(def.type, locale);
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
        header.appendField(localizedLabel);

        for (const p of def.params) {
          if (p.kind === 'anchor') {
            let opts: Array<[string, string]>;
            if (def.type === 'move_above_object') opts = toDropdown(objAnchors.length ? objAnchors : anchors, defaultObjLabel, 'obj_red');
            else if (def.type === 'move_to_target') opts = toDropdown(targetAnchors.length ? targetAnchors : anchors, defaultTargetLabel, 'zone_red');
            else opts = toDropdown(navAnchors.length ? navAnchors : anchors, defaultPointLabel, 'p1');
            header.appendField(new Blockly.FieldDropdown(opts), `P_${p.name}`);
          } else if (p.kind === 'object') {
            const opts: Array<[string, string]> = [
              [autoTargetLabel, 'auto'],
              ...allPercept.map((a): [string, string] => [localizeAnchorLabel(a.label, locale), a.id]),
            ];
            header.appendField(new Blockly.FieldDropdown(opts), `P_${p.name}`);
          } else if (p.kind === 'enum' || p.kind === 'condition') {
            const opts: Array<[string, string]> = (p.options ?? []).map((o) => [
              getBlockOptionLabel(o.value, o.label, locale),
              o.value,
            ]);
            header.appendField(new Blockly.FieldDropdown(opts.length ? opts : [[defaultOptLabel, 'default']]), `P_${p.name}`);
          } else if (p.kind === 'number') {
            const initVal = typeof globalParams[p.name] === 'number' ? globalParams[p.name] : Number(p.defaultValue);
            const paramLbl = getBlockParamLabel(p.name, p.label, locale);
            const unitLbl = getBlockUnitLabel(p.unit, locale);
            header.appendField(` ${paramLbl}`);
            header.appendField(
              new Blockly.FieldNumber(initVal, p.min ?? -100, p.max ?? 100, p.step ?? 0.1),
              `P_${p.name}`,
            );
            if (unitLbl) header.appendField(unitLbl);
          }
        }

        if (def.hasChildren) {
          const doLabel =
            def.type === 'repeat'
              ? tKey('blockly.do', locale)
              : pickLocaleText(locale, '就', 'então', 'do');
          this.appendStatementInput('DO').appendField(doLabel);
        }
        if (def.hasElseChildren) {
          this.appendStatementInput('ELSE').appendField(tKey('blockly.else', locale));
        }

        this.setTooltip(localizedTts);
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
              node.params?.[p.name] !== undefined
                ? node.params[p.name]
                : p.kind === 'number' && typeof globalParams[p.name] === 'number'
                  ? globalParams[p.name]
                  : p.defaultValue;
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
      head.moveBy(14, 24);
    }
  } finally {
    Blockly.Events.enable();
  }
}

function fitWorkspaceView(ws: Blockly.WorkspaceSvg, host: HTMLElement | null): number {
  if (!ws || !host) return 0.94;
  const tops = ws.getTopBlocks(true);
  const availW = host.clientWidth - 40;
  let nextScale = 0.94;
  if (tops.length > 0 && availW > 120) {
    const bbox = ws.getBlocksBoundingBox();
    const blockW = bbox.right - bbox.left;
    nextScale = blockW > 0 ? Math.max(0.82, Math.min(0.98, availW / Math.max(1, blockW))) : 0.94;
    ws.setScale(nextScale);
    const hasHat = tops.some((b) => unprefixType(b.type) === 'start_task');
    const targetY = hasHat ? 28 : 22;
    const xy = tops[0].getRelativeToSurfaceXY();
    tops[0].moveBy(22 - xy.x, targetY - xy.y);
  } else {
    ws.setScale(nextScale);
  }
  ws.scroll(0, 0);
  return Math.round(nextScale * 100);
}

export const BlocklyEditor = React.memo(
  React.forwardRef<BlocklyEditorHandle, BlocklyEditorProps>(
  function BlocklyEditor(
    {
      unitId,
      allowedBlocks,
      anchors,
      program,
      globalParams,
      activeBlockId = null,
      readOnly = false,
      canUndo = false,
      canRedo = false,
      blockCount,
      onRequestClear,
      onChange,
      onParamChange,
      onUndoRedoState,
      onSelectBlock,
    },
    ref,
  ) {
    const { locale, t, tx, messages, tBlockCat, tBlock, tBlockTts, tBlockParam, tBlockOpt, tBlockUnit } = useI18n();
    const hostRef = useRef<HTMLDivElement | null>(null);
    const wsRef = useRef<Blockly.WorkspaceSvg | null>(null);
    const suppressChangeRef = useRef(false);
    const readOnlyRef = useRef(readOnly);
    readOnlyRef.current = readOnly;
    const savedBlocklyStateRef = useRef<Record<string, unknown> | null>(null);
    const prevUnitKeyRef = useRef<string | null>(null);
    const prevGlobalParamsJsonRef = useRef<string>(JSON.stringify(globalParams));
    const latestProgramRef = useRef(program);
    latestProgramRef.current = program;
    const [selectedCat, setSelectedCat] = useState<BlockCategory | null>(null);
    const [drawerOpen, setDrawerOpen] = useState(true);
    const [zoomPct, setZoomPct] = useState(94);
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
    const onParamChangeRef = useRef(onParamChange);
    onParamChangeRef.current = onParamChange;
    const globalParamsRef = useRef(globalParams);
    globalParamsRef.current = globalParams;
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

      const unitKey = `${unitId}|${allowedKey}|${anchorsKey}`;
      const isStatePreservingRebuild = prevUnitKeyRef.current === unitKey && savedBlocklyStateRef.current !== null;
      if (prevUnitKeyRef.current !== unitKey) {
        savedBlocklyStateRef.current = null;
      }
      prevUnitKeyRef.current = unitKey;

      const allowedSet = new Set(allowedBlocks);
      registerYqBlocks(anchors, globalParams, locale);

      const ws = Blockly.inject(host, {
        renderer: 'zelos',
        rendererOverrides: {
          CORNER_RADIUS: 8,
          NOTCH_OFFSET_LEFT: 16,
          STATEMENT_INPUT_NOTCH_OFFSET: 16,
          NOTCH_WIDTH: 34,
          NOTCH_HEIGHT: 6,
          START_HAT_HEIGHT: 18,
          START_HAT_WIDTH: 96,
          MIN_BLOCK_HEIGHT: 44,
          TOP_ROW_MIN_HEIGHT: 6,
          BOTTOM_ROW_MIN_HEIGHT: 6,
          MEDIUM_PADDING: 7,
          SMALL_PADDING: 4,
          FIELD_BORDER_RECT_RADIUS: 14,
          FIELD_BORDER_RECT_HEIGHT: 28,
          FIELD_DROPDOWN_BORDER_RECT_HEIGHT: 28,
          FIELD_BORDER_RECT_X_PADDING: 9,
          FIELD_DROPDOWN_SVG_ARROW: true,
          FIELD_DROPDOWN_COLOURED_DIV: false,
          SELECTED_GLOW_COLOUR: '#0E3386',
          SELECTED_GLOW_SIZE: 1.5,
        },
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
          controls: false,
          wheel: false,
          startScale: 0.94,
          maxScale: 1.35,
          minScale: 0.65,
        },
        grid: {
          spacing: 24,
          length: 1.8,
          colour: '#D4DCE7',
          snap: true,
        },
      });
      ws.MAX_UNDO = 60;
      wsRef.current = ws;

      suppressChangeRef.current = true;
      let restoredFromState = false;
      if (isStatePreservingRebuild && savedBlocklyStateRef.current) {
        Blockly.Events.disable();
        try {
          Blockly.serialization.workspaces.load(savedBlocklyStateRef.current, ws);
          restoredFromState = true;
        } catch {
          ws.clear();
        } finally {
          Blockly.Events.enable();
        }
        savedBlocklyStateRef.current = null;
      }
      if (!restoredFromState) {
        programToWorkspace(ws, latestProgramRef.current, allowedSet, globalParams);
      }
      prevGlobalParamsJsonRef.current = JSON.stringify(globalParams);
      ws.clearUndo();
      suppressChangeRef.current = false;
      onUndoRef.current?.(false, false);

      const initialFitRaf = requestAnimationFrame(() => {
        if (wsRef.current && hostRef.current) {
          setZoomPct(fitWorkspaceView(wsRef.current, hostRef.current));
        }
      });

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
        if (!readOnly && ev.type === Blockly.Events.BLOCK_CHANGE) {
          const ch = ev as Blockly.Events.BlockChange;
          if (ch.element === 'field' && typeof ch.name === 'string' && ch.name.startsWith('P_')) {
            const pKey = ch.name.slice(2);
            const numVal = Number(ch.newValue);
            if (Number.isFinite(numVal) && Object.prototype.hasOwnProperty.call(globalParamsRef.current, pKey)) {
              onParamChangeRef.current?.(pKey, numVal);
            }
          }
        }
        const nextProg = workspaceToProgram(ws, unitId, allowedSet);
        latestProgramRef.current = nextProg;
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
        try {
          savedBlocklyStateRef.current = Blockly.serialization.workspaces.save(ws) as Record<string, unknown>;
        } catch {
          savedBlocklyStateRef.current = null;
        }
        cancelAnimationFrame(initialFitRaf);
        if (resizeRaf) cancelAnimationFrame(resizeRaf);
        ro.disconnect();
        ws.removeChangeListener(listener);
        ws.dispose();
        wsRef.current = null;
      };
    }, [unitId, allowedKey, anchorsKey, readOnly, locale]);

    // 抽屉折叠/展开时触发平滑尺寸重算与自适应缩放
    useEffect(() => {
      const id = requestAnimationFrame(() => {
        if (wsRef.current) {
          Blockly.svgResize(wsRef.current);
          setZoomPct(fitWorkspaceView(wsRef.current, hostRef.current));
        }
      });
      return () => cancelAnimationFrame(id);
    }, [drawerOpen]);

    // 快捷键支持（高年级/教师 Ctrl/Cmd+Z 撤销、Shift+Z / Ctrl+Y 重做；锁屏、只读、AltGr 或弹窗打开时立即阻断）
    useEffect(() => {
      if (readOnly) return;
      const onKey = (e: KeyboardEvent) => {
        if (readOnlyRef.current) return;
        if (e.altKey) return;
        if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
        const lower = e.key.toLowerCase();
        if ((e.metaKey || e.ctrlKey) && (lower === 'z' || lower === 'y')) {
          const ws = wsRef.current;
          if (!ws) return;
          e.preventDefault();
          const isRedo = lower === 'y' || e.shiftKey;
          ws.undo(isRedo);
          onChangeRef.current(workspaceToProgram(ws, unitId, new Set(allowedBlocks)));
          onUndoRef.current?.(ws.getUndoStack().length > 0, ws.getRedoStack().length > 0);
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [readOnly, unitId, allowedKey]);

    // 全局参数滑块同步所有同类积木（ST-05；仅在用户实际拖动滑块改变 globalParams 时同步，避免切换只读或初始化覆盖单块参数）
    const globalParamsJson = JSON.stringify(globalParams);
    useEffect(() => {
      if (prevGlobalParamsJsonRef.current === globalParamsJson) return;
      prevGlobalParamsJsonRef.current = globalParamsJson;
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
    }, [globalParamsJson]);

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
      setZoomPct(fitWorkspaceView(ws, hostRef.current));
    };

    const zoomStep = (delta: number) => {
      const ws = wsRef.current;
      if (!ws) return;
      const next = Math.max(0.65, Math.min(1.35, Math.round((ws.scale + delta) * 100) / 100));
      ws.setScale(next);
      setZoomPct(Math.round(next * 100));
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
        requestAnimationFrame(() => {
          if (wsRef.current) fitWorkspaceView(wsRef.current, hostRef.current);
        });
      },
      appendBlock: appendBlockToChain,
      highlightBlock(bid) {
        const ws = wsRef.current;
        if (!ws) return;
        for (const b of ws.getAllBlocks(false)) {
          b.getSvgRoot()?.classList.toggle('yq-running-block', Boolean(bid && b.id === bid));
        }
      },
      selectBlock(bid) {
        const ws = wsRef.current;
        if (!ws) return;
        if (!bid) {
          Blockly.common.setSelected(null);
          return;
        }
        const blk = ws.getBlockById(bid);
        if (blk) {
          blk.select();
          try {
            ws.centerOnBlock(bid);
          } catch {
            // ignore
          }
        }
      },
      getProgram() {
        const ws = wsRef.current;
        if (!ws) return program;
        return workspaceToProgram(ws, unitId, new Set(allowedBlocks));
      },
    }));

    const activeGroup = groupedBlocks.find((g) => g.meta.id === selectedCat) ?? groupedBlocks[0];
    const displayCount = typeof blockCount === 'number' ? blockCount : program.blocks.length;

    return (
      <div className="flex h-full w-full flex-col overflow-hidden rounded-2xl border border-[#DCE4EE] bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.08)]">
        {/* Row 1：一体化 Studio 顶栏（横向分类胶囊 + 右侧撤销/重做/清空） */}
        <div className="flex min-h-[46px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E6ECF4] bg-white px-3 py-1.5">
          {!readOnly ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {groupedBlocks.map(({ meta }) => {
                const active = drawerOpen && activeGroup?.meta.id === meta.id;
                const Icon = CATEGORY_ICONS[meta.id];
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
                    className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-[13px] font-bold transition cursor-pointer ${
                      active
                        ? 'text-white'
                        : 'bg-[#F4F7FB] text-[#475569] hover:bg-[#EAF0F7] hover:text-[#0F172A]'
                    }`}
                    style={
                      active
                        ? {
                            backgroundColor: meta.color,
                            boxShadow: `0 2px 8px -2px ${meta.color}88`,
                          }
                        : undefined
                    }
                  >
                    <Icon className="h-3.5 w-3.5 stroke-[2.4]" />
                    <span>{tBlockCat(meta.id)}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className="inline-flex h-8 items-center gap-0.5 whitespace-nowrap rounded-xl border border-[#E2E8F0] bg-white px-2 text-xs font-semibold text-[#64748B] transition hover:bg-[#F4F7FB] hover:text-[#0F172A] cursor-pointer"
                title={drawerOpen ? tx('收起积木栏，释放全画布空间', 'Recolher gaveta de blocos', 'Collapse block tray') : tx('展开积木栏', 'Expandir gaveta de blocos', 'Expand block tray')}
              >
                {drawerOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                <span>{drawerOpen ? tx('收起', 'Ocultar', 'Hide') : tx('积木', 'Blocos', 'Blocks')}</span>
              </button>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#475569]">
              <span className="h-2 w-2 rounded-full bg-[#0E3386]" />
              {tx('积木程序（只读）', 'Programa em blocos (só leitura)', 'Block program (read-only)')}
            </span>
          )}

          {!readOnly && (
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <span className="mr-1 hidden rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-bold text-[#475569] tabular-nums sm:inline-flex">
                {t('blockly.blockCount', { n: displayCount })}
              </span>
              <button
                type="button"
                disabled={!canUndo}
                onClick={() => {
                  const ws = wsRef.current;
                  if (!ws) return;
                  ws.undo(false);
                  onChangeRef.current(workspaceToProgram(ws, unitId, new Set(allowedBlocks)));
                  onUndoRef.current?.(ws.getUndoStack().length > 0, ws.getRedoStack().length > 0);
                }}
                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 text-xs font-bold text-[#334155] transition hover:bg-[#EFF3F8] hover:text-[#0F172A] disabled:opacity-35 cursor-pointer"
                title={`${messages.student.undo} (Ctrl/Cmd+Z)`}
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{messages.student.undo}</span>
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={() => {
                  const ws = wsRef.current;
                  if (!ws) return;
                  ws.undo(true);
                  onChangeRef.current(workspaceToProgram(ws, unitId, new Set(allowedBlocks)));
                  onUndoRef.current?.(ws.getUndoStack().length > 0, ws.getRedoStack().length > 0);
                }}
                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 text-xs font-bold text-[#334155] transition hover:bg-[#EFF3F8] hover:text-[#0F172A] disabled:opacity-35 cursor-pointer"
                title={`${messages.student.redo} (Ctrl/Cmd+Shift+Z)`}
              >
                <Redo2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{messages.student.redo}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onRequestClear) {
                    onRequestClear();
                  } else {
                    const ws = wsRef.current;
                    if (!ws) return;
                    const resetProg: Program = {
                      program_version: '1.0',
                      unit_id: unitId,
                      view: 'blocks',
                      blocks: allowedBlocks.includes('start_task')
                        ? [{ id: `start_${Date.now()}`, type: 'start_task' }]
                        : [],
                    };
                    suppressChangeRef.current = true;
                    programToWorkspace(ws, resetProg, new Set(allowedBlocks), globalParams);
                    ws.clearUndo();
                    suppressChangeRef.current = false;
                    onChangeRef.current(resetProg);
                    onUndoRef.current?.(false, false);
                  }
                }}
                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 text-xs font-bold text-[#475569] transition hover:border-[#F4C4AC] hover:bg-[#FFF3EC] hover:text-[#9A3412] cursor-pointer"
                title={messages.student.clear}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{messages.student.clear}</span>
              </button>
            </div>
          )}
        </div>

        {/* Row 2：横向立体拼插积木托盘（零空白竖列，零单字换行） */}
        {!readOnly && drawerOpen && activeGroup && (
          <div className="shrink-0 border-b border-[#E6ECF4] bg-[#F5F8FC] px-3 py-2 shadow-[inset_0_2px_6px_rgba(15,23,42,0.03)]">
            <div className="flex flex-wrap items-center gap-2">
              {activeGroup.items.map((def) => {
                const pal = CATEGORY_PALETTE[def.category];
                const added = justAddedType === def.type;
                const isSpeaking = speakingBlockType === def.type;
                const visibleParams = def.params.slice(0, 2);
                return (
                  <div
                    key={def.type}
                    className={`group relative flex items-center transition duration-150 ${
                      def.isHat ? 'rounded-t-[16px] rounded-b-[10px]' : 'rounded-[10px]'
                    } ${
                      added
                        ? 'scale-[0.96] ring-2 ring-[#FDE047] ring-offset-1'
                        : 'hover:-translate-y-[1px] hover:brightness-[1.03] active:translate-y-[1px]'
                    }`}
                    style={{
                      background: `linear-gradient(180deg, ${pal.highlight} 0%, ${pal.primary} 100%)`,
                      borderTop: `1px solid ${pal.secondary}`,
                      borderLeft: `1px solid ${pal.secondary}`,
                      borderRight: `1px solid ${pal.secondary}`,
                      borderBottom: `3px solid ${pal.tertiary}`,
                      boxShadow:
                        'inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 2px 5px rgba(15, 23, 42, 0.1)',
                    }}
                  >
                    {!def.isHat && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3 top-0 h-[3.5px] w-6 rounded-b-md bg-black/15"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => appendBlockToChain(def.type)}
                      className="flex min-h-[38px] items-center gap-1.5 whitespace-nowrap py-1.5 pl-2.5 pr-1 text-left cursor-pointer"
                      title={tBlockTts(def.type)}
                    >
                      <span className="text-[13px] font-bold leading-none text-white drop-shadow-[0_1px_1px_rgba(15,23,42,0.2)]">
                        {tBlock(def.type)}
                      </span>
                      {visibleParams.map((p) => {
                        if (p.kind === 'number') {
                          const val =
                            typeof globalParams[p.name] === 'number'
                              ? globalParams[p.name]
                              : p.defaultValue;
                          return (
                            <span
                              key={p.name}
                              className="inline-flex items-center rounded-full bg-white/95 px-1.5 py-[2px] text-[10px] font-bold leading-none text-[#0F172A] tabular-nums shadow-[0_1px_1px_rgba(15,23,42,0.12)]"
                            >
                              {val}
                              {tBlockUnit(p.unit)}
                            </span>
                          );
                        }
                        const matchedOpt = p.options?.find((o) => o.value === String(p.defaultValue));
                        const optLabel = matchedOpt
                          ? tBlockOpt(matchedOpt.value, matchedOpt.label)
                          : tBlockParam(p.name, p.label);
                        return (
                          <span
                            key={p.name}
                            className="inline-flex items-center rounded-full border border-white/30 bg-black/18 px-1.5 py-[2px] text-[10px] font-semibold leading-none text-white/95"
                          >
                            {optLabel}
                          </span>
                        );
                      })}
                      <span
                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/24 text-white transition ${
                          added ? 'opacity-100' : 'opacity-60 group-hover:opacity-100'
                        }`}
                      >
                        {added ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : <Plus className="h-2.5 w-2.5 stroke-[3]" />}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isSpeaking) {
                          stopSpeaking();
                          setSpeakingBlockType(null);
                          return;
                        }
                        const sep = locale === 'zh-CN' || locale === 'zh-TW' ? '。' : '. ';
                        speakOffline(`${tBlock(def.type)}${sep}${tBlockTts(def.type)}`, {
                          locale,
                          onStart: () => setSpeakingBlockType(def.type),
                          onEnd: () =>
                            setSpeakingBlockType((cur) => (cur === def.type ? null : cur)),
                        });
                      }}
                      aria-label={isSpeaking ? t('chrome.stopSpeak') : `${messages.student.readAloud}: ${tBlock(def.type)}`}
                      title={isSpeaking ? t('chrome.clickStopSpeak') : t('chrome.clickStartSpeak')}
                      className={`mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition cursor-pointer ${
                        isSpeaking
                          ? 'bg-[#FEF3C7] text-[#B45309] shadow-sm'
                          : 'bg-white/16 text-white hover:bg-white/30'
                      }`}
                    >
                      <Volume2 className={`h-3 w-3 ${isSpeaking ? 'animate-pulse' : ''}`} />
                    </button>
                  </div>
                );
              })}
              <span className="ml-auto hidden text-[11px] font-medium text-[#94A3B8] xl:inline">
                {tx('点击积木追加到程序末尾', 'Clica num bloco para adicionar ao fim', 'Click a block to append to program')}
              </span>
            </div>
          </div>
        )}

        {/* Row 3：全宽 Studio Blockly 画布 + 悬浮毛玻璃缩放复位胶囊（左下避让右下垃圾桶） */}
        <div className="relative min-h-0 w-full flex-1 bg-[#FCFDFE]">
          <div ref={hostRef} className="h-full w-full" />

          {/* 悬浮毛玻璃缩放与复位胶囊（位于左下角，彻底避开 Blockly 右下垃圾桶） */}
          <div className="absolute bottom-3 left-3 z-10 inline-flex items-center gap-0.5 rounded-full border border-[#DCE4EE] bg-white/92 p-1 shadow-[0_6px_20px_-6px_rgba(15,23,42,0.16)] backdrop-blur-md">
            <button
              type="button"
              onClick={() => zoomStep(-0.1)}
              className="flex h-7 w-7 items-center justify-center rounded-full text-[#475569] transition hover:bg-[#EFF3F8] hover:text-[#0F172A] cursor-pointer"
              title={t('blockly.zoomOut')}
              aria-label={t('blockly.zoomOut')}
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={recenterWorkspace}
              className="min-w-[44px] rounded-full px-1.5 py-1 text-center text-[11px] font-bold text-[#334155] tabular-nums transition hover:bg-[#EFF3F8] hover:text-[#0E3386] cursor-pointer"
              title={t('blockly.resetView')}
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              onClick={() => zoomStep(0.1)}
              className="flex h-7 w-7 items-center justify-center rounded-full text-[#475569] transition hover:bg-[#EFF3F8] hover:text-[#0F172A] cursor-pointer"
              title={t('blockly.zoomIn')}
              aria-label={t('blockly.zoomIn')}
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <span className="mx-0.5 h-4 w-px bg-[#E2E8F0]" />
            <button
              type="button"
              onClick={recenterWorkspace}
              className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[11px] font-bold text-[#0E3386] transition hover:bg-[#EAEFFA] cursor-pointer"
              title={t('blockly.resetView')}
            >
              <Crosshair className="h-3 w-3" />
              {tx('复位', 'Repor', 'Reset')}
            </button>
          </div>
        </div>
      </div>
    );
  },
  ),
);
