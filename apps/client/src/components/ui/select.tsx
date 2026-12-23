/**
 * Select —— 组件库下拉选择器（移植自 company-ui-template 的 @/components/ui/select）。
 *
 * 对外 API 与组件库完全一致：
 *   Select / SelectTrigger / SelectValue / SelectContent / SelectItem
 *   SelectGroup / SelectLabel / SelectSeparator
 *
 * 用法：
 *   <Select value={v} onValueChange={setV}>
 *     <SelectTrigger className="...">
 *       <SelectValue />
 *     </SelectTrigger>
 *     <SelectContent>
 *       <SelectItem value="a">选项 A</SelectItem>
 *     </SelectContent>
 *   </Select>
 *
 * 实现要点（与 shadcn / Base UI 版本行为对齐）：
 * - 触发器是 role=combobox 的 button（type=button，不会误提交表单）；
 * - 面板通过 Portal 挂到 body，fixed 定位，空间不足自动上翻；
 * - 键盘：↑↓ 移动、Home/End 首尾、Enter/Space 选中、Esc/Tab 关闭；
 * - 选项文字由 Select 自动从子节点收集，无需额外传 items；
 * - 选中项右侧显示品牌橙对勾。
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

/* ---------------------------------- 类型 ---------------------------------- */

type SelectValueType = string | number | null | undefined;

type SelectItemDescriptor = {
  value: string;
  label: React.ReactNode;
  disabled: boolean;
};

type SelectContextValue = {
  value: string;
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  select: (next: string) => void;
  disabled: boolean;
  items: SelectItemDescriptor[];
  labels: Map<string, React.ReactNode>;
  activeIndex: number;
  setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
  baseId: string;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
};

const SelectContext = React.createContext<SelectContextValue | null>(null);

function useSelectContext(component: string): SelectContextValue {
  const ctx = React.useContext(SelectContext);
  if (!ctx) {
    throw new Error(`<${component}> 必须作为 <Select> 的子组件使用。`);
  }
  return ctx;
}

/* ------------------------- 从子节点收集选项与文案 ------------------------- */

function collectItems(node: React.ReactNode): SelectItemDescriptor[] {
  const out: SelectItemDescriptor[] = [];

  const walk = (children: React.ReactNode) => {
    React.Children.forEach(children, (child) => {
      if (!React.isValidElement(child)) return;

      const props = child.props as {
        value?: unknown;
        children?: React.ReactNode;
        disabled?: boolean;
      };

      if (child.type === SelectItem) {
        out.push({
          value: String(props.value ?? ''),
          label: props.children,
          disabled: props.disabled === true,
        });
        return;
      }

      // 继续向下钻取（SelectContent / SelectGroup / Fragment 等包装层）
      if (props.children !== undefined) walk(props.children);
    });
  };

  walk(node);
  return out;
}

/* ---------------------------------- 根节点 -------------------------------- */

type SelectProps = {
  value?: SelectValueType;
  defaultValue?: SelectValueType;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
  children?: React.ReactNode;
};

function Select({
  value,
  defaultValue,
  onValueChange,
  disabled = false,
  children,
}: SelectProps) {
  const isControlled = value !== undefined;
  const [innerValue, setInnerValue] = React.useState<string>(() =>
    defaultValue === undefined || defaultValue === null ? '' : String(defaultValue),
  );

  const currentValue = isControlled
    ? value === undefined || value === null
      ? ''
      : String(value)
    : innerValue;

  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(-1);

  const baseId = React.useId();
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);

  const items = React.useMemo(() => collectItems(children), [children]);
  const labels = React.useMemo(
    () => new Map(items.map((item) => [item.value, item.label])),
    [items],
  );

  const select = React.useCallback(
    (next: string) => {
      if (!isControlled) setInnerValue(next);
      onValueChange?.(next);
      setOpen(false);
      triggerRef.current?.focus();
    },
    [isControlled, onValueChange],
  );

  const ctx = React.useMemo<SelectContextValue>(
    () => ({
      value: currentValue,
      open,
      setOpen,
      select,
      disabled,
      items,
      labels,
      activeIndex,
      setActiveIndex,
      baseId,
      triggerRef,
    }),
    [currentValue, open, select, disabled, items, labels, activeIndex, baseId],
  );

  return <SelectContext.Provider value={ctx}>{children}</SelectContext.Provider>;
}

/* --------------------------------- 触发器 -------------------------------- */

type SelectTriggerProps = Omit<React.ComponentPropsWithoutRef<'button'>, 'value'> & {
  size?: 'sm' | 'default';
};

/**
 * 默认样式只包含「行为与排版」相关的类，不预设圆角 / 边框 / 底色，
 * 具体外观由调用方通过 className 决定（胶囊、表单框、大号班级选择器各取所需）。
 *
 * hover / 展开 / 聚焦的反馈统一交给 `.yq-select-trigger`（见 index.css）：
 * 调用方有的穿 yq-panel、有的穿 student-btn，这些未分层类会压掉 Tailwind 的
 * `hover:border-*`、`focus-visible:shadow-*`，写成工具类会有一部分触发器
 * 完全没反应。改用 outline 外扩环后，三种形态的表现完全一致。
 */
const triggerBaseClass =
  'yq-select-trigger flex w-fit max-w-full cursor-pointer items-center justify-between gap-2 ' +
  'whitespace-nowrap text-left select-none ' +
  'disabled:cursor-not-allowed disabled:opacity-60';

function SelectTrigger({ className, size = 'default', children, ...props }: SelectTriggerProps) {
  const {
    open,
    setOpen,
    setActiveIndex,
    select,
    triggerRef,
    items,
    value,
    disabled,
    activeIndex,
    baseId,
  } = useSelectContext('SelectTrigger');

  const firstEnabled = (from: number, dir: 1 | -1): number => {
    if (items.length === 0) return -1;
    let idx = from;
    for (let step = 0; step < items.length; step += 1) {
      idx = (idx + dir + items.length) % items.length;
      if (!items[idx].disabled) return idx;
    }
    return -1;
  };

  const openMenu = (dir: 1 | -1) => {
    const selectedIndex = items.findIndex((item) => item.value === value);
    const start =
      selectedIndex >= 0 && !items[selectedIndex]?.disabled
        ? selectedIndex
        : dir === 1
          ? firstEnabled(-1, 1)
          : firstEnabled(0, -1);
    setActiveIndex(start);
    setOpen(true);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        const dir = event.key === 'ArrowDown' ? 1 : -1;
        if (!open) {
          openMenu(dir);
        } else {
          const next = firstEnabled(activeIndex, dir);
          if (next >= 0) setActiveIndex(next);
        }
        break;
      }
      case 'Enter':
      case ' ': {
        if (!open) return; // 交给 click 处理，避免重复切换
        event.preventDefault();
        const item = items[activeIndex];
        if (item && !item.disabled) select(item.value);
        break;
      }
      case 'Home':
        if (open) {
          event.preventDefault();
          setActiveIndex(firstEnabled(-1, 1));
        }
        break;
      case 'End':
        if (open) {
          event.preventDefault();
          setActiveIndex(firstEnabled(0, -1));
        }
        break;
      case 'Escape':
        if (open) {
          event.preventDefault();
          setOpen(false);
        }
        break;
      case 'Tab':
        if (open) setOpen(false);
        break;
      default:
        break;
    }
  };

  return (
    <button
      {...props}
      ref={triggerRef}
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? `${baseId}-listbox` : undefined}
      aria-activedescendant={
        open && activeIndex >= 0 ? `${baseId}-opt-${activeIndex}` : undefined
      }
      data-size={size}
      data-state={open ? 'open' : 'closed'}
      disabled={disabled}
      className={cn(triggerBaseClass, className)}
      onClick={(event) => {
        props.onClick?.(event);
        if (disabled) return;
        if (open) setOpen(false);
        else openMenu(1);
      }}
      onKeyDown={(event) => {
        props.onKeyDown?.(event);
        const wasOpen = open;
        handleKeyDown(event);
        // Esc 只应收起下拉本身。原生 select 会自己吃掉 Esc 键，
        // 而这里是普通按钮，事件会继续冒泡到外层浮层 / 弹窗的 document 监听上，
        // 导致「收下拉」连带把整个浮层关掉。这里挡掉冒泡还原原生手感。
        if (wasOpen && event.key === 'Escape') event.stopPropagation();
      }}
    >
      {children}
      {/* 箭头的 hover 下沉与展开翻转都由 CSS 控制（.yq-select-chevron），
          避免 transform 被 utility 与状态类互相覆盖。 */}
      <ChevronDown
        aria-hidden="true"
        className="yq-select-chevron pointer-events-none h-4 w-4 shrink-0 text-[#EA5B18]"
      />
    </button>
  );
}

/* --------------------------------- 已选值 -------------------------------- */

function SelectValue({
  className,
  placeholder,
}: {
  className?: string;
  placeholder?: React.ReactNode;
}) {
  const { tx } = useI18n();
  const { value, labels } = useSelectContext('SelectValue');
  const label = labels.get(value);
  const isEmpty = label === undefined || label === null || label === '';
  const resolvedPlaceholder = placeholder ?? tx('请选择', 'Selecionar', 'Select');

  return (
    <span
      data-slot="select-value"
      className={cn('min-w-0 flex-1 truncate text-left', isEmpty && 'text-[#8A8E92]', className)}
    >
      {isEmpty ? resolvedPlaceholder : label}
    </span>
  );
}

/* --------------------------------- 弹出层 -------------------------------- */

type SelectContentProps = {
  className?: string;
  children?: React.ReactNode;
  sideOffset?: number;
  align?: 'start' | 'end';
};

function SelectContent({ className, children, sideOffset = 6, align = 'start' }: SelectContentProps) {
  const { open, setOpen, triggerRef, activeIndex, baseId } = useSelectContext('SelectContent');

  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const [style, setStyle] = React.useState<React.CSSProperties>({
    position: 'fixed',
    top: 0,
    left: 0,
    width: 'max-content',
    minWidth: 176,
    visibility: 'hidden',
  });

  React.useLayoutEffect(() => {
    if (!open) return;

    const update = () => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;

      const rect = trigger.getBoundingClientRect();
      const panelHeight = panel.offsetHeight;
      const viewportH = window.innerHeight;
      const viewportW = window.innerWidth;

      const spaceBelow = viewportH - rect.bottom - sideOffset - 8;
      const spaceAbove = rect.top - sideOffset - 8;
      const flip = panelHeight > spaceBelow && spaceAbove > spaceBelow;

      const top = flip ? Math.max(8, rect.top - sideOffset - panelHeight) : rect.bottom + sideOffset;
      const maxWidth = Math.max(176, viewportW - 16);

      // 宽度按内容自适应（与原生下拉一致），最小不低于触发器宽度
      const horizontal =
        align === 'end'
          ? { right: Math.max(8, viewportW - rect.right) }
          : { left: Math.max(8, rect.left) };

      setStyle({
        position: 'fixed',
        top,
        ...horizontal,
        width: 'max-content',
        minWidth: Math.min(Math.max(rect.width, 176), maxWidth),
        maxWidth,
        maxHeight: Math.max(160, flip ? spaceAbove : spaceBelow),
        visibility: 'visible',
      });
    };

    update();
    const raf = requestAnimationFrame(update);

    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, sideOffset, align, triggerRef]);

  // 点击外部 / 再次点击触发器时关闭（触发器自己处理）
  React.useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open, setOpen, triggerRef]);

  // 面板挂在 body 上，处于任何「点击外部即关闭」祖先（弹窗 / 浮层）的 DOM 之外。
  // 这里在面板自身截断 mousedown / pointerdown 的冒泡，避免点选项时把祖先一并关掉；
  // 不拦截 click，保证选项的 onClick 正常触发。
  React.useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;

    const block = (event: Event) => event.stopPropagation();
    panel.addEventListener('mousedown', block);
    panel.addEventListener('pointerdown', block);
    return () => {
      panel.removeEventListener('mousedown', block);
      panel.removeEventListener('pointerdown', block);
    };
  }, [open]);

  // 键盘移动时保证高亮项可见
  React.useEffect(() => {
    if (!open || activeIndex < 0) return;
    document
      .getElementById(`${baseId}-opt-${activeIndex}`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, baseId]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={panelRef}
      id={`${baseId}-listbox`}
      role="listbox"
      tabIndex={-1}
      style={style}
      data-slot="select-content"
      className={cn(
        'yq-select-panel z-[200] space-y-1.5 overflow-x-hidden overflow-y-auto rounded-[14px] border border-[#E2E8F0] bg-white p-1.5',
        'text-[#0F172A] shadow-[0_16px_36px_-8px_rgba(20,20,20,0.16),0_3px_8px_-2px_rgba(20,20,20,0.06)]',
        'outline-none',
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}

/* ---------------------------------- 选项 --------------------------------- */

const itemBaseClass =
  'relative flex w-full cursor-pointer items-center gap-2 rounded-[9px] py-2 pr-8 pl-2.5 text-sm leading-5 ' +
  'outline-none select-none transition-colors duration-150 text-left';

function SelectItem({
  value,
  disabled = false,
  className,
  children,
}: {
  value: string | number;
  disabled?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const { items, activeIndex, setActiveIndex, select, value: selectedValue, baseId } =
    useSelectContext('SelectItem');

  const itemValue = String(value);
  const index = items.findIndex((item) => item.value === itemValue);
  const selected = selectedValue === itemValue;
  const active = index >= 0 && index === activeIndex;

  return (
    <div
      id={index >= 0 ? `${baseId}-opt-${index}` : undefined}
      role="option"
      aria-selected={selected}
      aria-disabled={disabled || undefined}
      data-slot="select-item"
      data-highlighted={active || undefined}
      onPointerEnter={() => {
        if (!disabled && index >= 0) setActiveIndex(index);
      }}
      onClick={() => {
        if (!disabled) select(itemValue);
      }}
      className={cn(
        itemBaseClass,
        selected
          ? 'bg-[#FFF3EC] font-semibold text-[#9A3412]'
          : active && 'bg-[#EFF3F8]',
        disabled && 'pointer-events-none opacity-45',
        className,
      )}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {selected && (
        <Check aria-hidden="true" className="absolute right-2 h-4 w-4 text-[#EA5B18]" strokeWidth={2.6} />
      )}
    </div>
  );
}

/* ------------------------------ 分组 / 分隔线 ------------------------------ */

function SelectGroup({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <div role="group" data-slot="select-group" className={cn('space-y-1.5 py-0.5', className)}>
      {children}
    </div>
  );
}

function SelectLabel({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <div
      data-slot="select-label"
      className={cn('px-2.5 pt-1.5 pb-1 text-xs font-semibold text-[#8A8E92]', className)}
    >
      {children}
    </div>
  );
}

function SelectSeparator({ className }: { className?: string }) {
  return (
    <div
      role="separator"
      data-slot="select-separator"
      className={cn('-mx-1.5 my-1 h-px bg-[#E2E8F0]', className)}
    />
  );
}

export {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  SelectGroup,
  SelectLabel,
  SelectSeparator,
};
