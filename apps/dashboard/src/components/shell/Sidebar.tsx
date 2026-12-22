import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, Lock, Monitor, Settings } from "lucide-react";
import { Link } from "@/lib/router";
import { paths } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { fmtNum } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useTheme, type ThemeMode } from "@/lib/theme";
import { useLists } from "@/lib/queries";
import type { MailList } from "@/lib/api";
import { Kbd, modK } from "../Kbd";
import { Logo } from "../Logo";
import { IconBtn } from "../Btn";
import { BarsIcon, ClockIcon, MoonIcon, PeopleIcon, PlusIcon, SearchIcon, SunIcon } from "../icons";
import { NavItem, navRow, RailLink, railItem, Tip } from "./SidebarParts";
import { useShell } from "./ShellContext";
import { useSystemProblem, type SystemProblem } from "./useSystemProblem";

const LISTS_OPEN_KEY = "mb-sidebar-lists-open";

const nextMode: Record<ThemeMode, ThemeMode> = { light: "dark", dark: "system", system: "light" };
const modeIcon = { light: SunIcon, dark: MoonIcon, system: Monitor };
const dotTone: Record<SystemProblem["tone"], string> = { warning: "bg-brand", danger: "bg-danger" };

function ThemeButton({ className }: { className?: string }) {
  const { mode, setMode } = useTheme();
  const Icon = modeIcon[mode];
  const label = `Theme: ${mode}. Switch to ${nextMode[mode]}`;
  return (
    <Tip label={label} side="top">
      <IconBtn label={label} onClick={() => setMode(nextMode[mode])} className={className}>
        <Icon />
      </IconBtn>
    </Tip>
  );
}

function LockButton({ className }: { className?: string }) {
  const { lock } = useAuth();
  return (
    <Tip label="Lock (forget admin key)" side="top">
      <IconBtn label="Lock" onClick={lock} className={className}>
        <Lock />
      </IconBtn>
    </Tip>
  );
}

function ListRow({ list }: { list: MailList }) {
  return (
    <NavItem
      to={paths.list(list.list_key)}
      label={list.name}
      right={
        <small
          title="confirmed"
          className="shrink-0 text-[11.5px] font-medium text-faint tabular group-hover/item:text-muted-foreground group-aria-[current=page]/item:text-muted-foreground"
        >
          {fmtNum(list.confirmed)}
        </small>
      }
    />
  );
}

const SIDEBAR_WIDTH_KEY = "mb-sidebar-width";
const DEFAULT_WIDTH = 212;
const MIN_WIDTH = 200;
const MAX_WIDTH = 360;
const COLLAPSE_WIDTH = 160;
const RAIL_WIDTH = 56;

const clampWidth = (width: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));

function initialSidebarWidth() {
  try {
    const stored = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    return stored >= MIN_WIDTH && stored <= MAX_WIDTH ? stored : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

function initialListsOpen() {
  try {
    return localStorage.getItem(LISTS_OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

/** space between the floating panel and the window edge, and between it and the page */
const INSET = 8;

/** The full sidebar: logo, search, pages, lists, and settings at the foot. */
function SidebarExpanded() {
  const lists = useLists();
  const data = lists.data ?? [];
  const problem = useSystemProblem();
  const { setPaletteOpen, setNewListOpen } = useShell();
  const [open, setOpen] = useState(initialListsOpen);
  const toggleOpen = () => {
    try {
      localStorage.setItem(LISTS_OPEN_KEY, open ? "0" : "1");
    } catch {
      /* ignore */
    }
    setOpen(!open);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-0.5 px-2 pt-3 pb-2 select-none">
      <div className="flex items-center gap-[9px] px-1.5 pb-3">
        <Logo />
        <b className="truncate text-sm font-[620] tracking-[-0.012em]">Mailbag</b>
      </div>

      <button type="button" onClick={() => setPaletteOpen(true)} className={navRow}>
        <SearchIcon />
        <span className="min-w-0 flex-1 truncate">Search</span>
        <Kbd>{modK}</Kbd>
      </button>

      <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-0.5">
        <NavItem to={paths.overview()} exact icon={<BarsIcon />} label="Overview" />
        <NavItem to={paths.contacts()} icon={<PeopleIcon />} label="Contacts" />
        <NavItem to={paths.activity()} icon={<ClockIcon />} label="Activity" />

        <div className="flex shrink-0 items-center justify-between gap-1 px-2 pt-3.5 pb-[3px] text-[11.5px] font-[550] text-faint">
          <button
            type="button"
            onClick={toggleOpen}
            aria-expanded={open}
            aria-controls="sidebar-lists"
            className="flex flex-1 items-center gap-1 rounded-md text-left hover:text-foreground"
          >
            Lists
            <ChevronDown className={cn("size-3 transition-transform", !open && "-rotate-90")} aria-hidden />
          </button>
          <Tip label="New list" keys="C" side="bottom">
            <IconBtn label="New list" onClick={() => setNewListOpen(true)} className="-my-1 -mr-1 size-6 rounded-md">
              <PlusIcon />
            </IconBtn>
          </Tip>
        </div>

        <div id="sidebar-lists" className="-mx-2 flex min-h-0 flex-col gap-0.5 overflow-y-auto px-2 py-px [scrollbar-width:none]" hidden={!open}>
          {data.map((l) => (
            <ListRow key={l.list_key} list={l} />
          ))}
          {lists.isSuccess && data.length === 0 && <p className="px-2 py-1.5 text-xs text-faint">No lists yet</p>}
        </div>
        <NavItem to={paths.lists()} exact label="All lists" className="font-[450] text-faint hover:text-foreground" />
      </nav>

      <div className="mt-auto flex flex-col gap-0.5 pt-2">
        {problem && (
          <Link to={paths.settings()} className={navRow}>
            <span aria-hidden className="grid size-4 shrink-0 place-items-center">
              <span className={cn("size-[7px] rounded-full", dotTone[problem.tone])} />
            </span>
            <span role="status" className="min-w-0 flex-1 truncate text-foreground">
              {problem.text}
            </span>
          </Link>
        )}
        <div className="flex items-center gap-0.5">
          <NavItem to={paths.settings()} icon={<Settings className="size-4 shrink-0 [stroke-width:2.25]" aria-hidden />} label="Settings" className="min-w-0 flex-1" />
          <ThemeButton />
          <LockButton />
        </div>
      </div>
    </div>
  );
}

/** 56px collapsed rail: icons with tooltips. */
function SidebarRail() {
  const lists = useLists();
  const problem = useSystemProblem();
  const { setPaletteOpen, setNewListOpen } = useShell();
  return (
    <div className="flex h-full min-h-0 flex-col items-center gap-0.5 pt-3 pb-2 select-none">
      <div className="mb-3 flex h-[26px] items-center">
        <Logo />
      </div>
      <Tip label="Search" keys={modK}>
        <button type="button" aria-label="Search" onClick={() => setPaletteOpen(true)} className={railItem}>
          <SearchIcon />
        </button>
      </Tip>
      <nav aria-label="Main" className="flex min-h-0 flex-col items-center gap-0.5">
        <RailLink to={paths.overview()} exact label="Overview" keys="G O">
          <BarsIcon />
        </RailLink>
        <RailLink to={paths.contacts()} label="Contacts" keys="G C">
          <PeopleIcon />
        </RailLink>
        <RailLink to={paths.activity()} label="Activity" keys="G A">
          <ClockIcon />
        </RailLink>
        <div className="my-1.5 h-px w-6 shrink-0 bg-line" aria-hidden />
        <div className="flex min-h-0 flex-col items-center gap-0.5 overflow-y-auto p-px [scrollbar-width:none]">
          {(lists.data ?? []).map((l) => (
            <RailLink key={l.list_key} to={paths.list(l.list_key)} label={l.name}>
              <span aria-hidden className="text-[13px] font-semibold">
                {Array.from(l.name.trim())[0]?.toUpperCase()}
              </span>
            </RailLink>
          ))}
        </div>
        <Tip label="New list" keys="C">
          <button type="button" aria-label="New list" onClick={() => setNewListOpen(true)} className={railItem}>
            <PlusIcon />
          </button>
        </Tip>
      </nav>
      <div className="mt-auto flex flex-col items-center gap-0.5 pt-2">
        {problem && (
          <Tip label={problem.text}>
            <Link to={paths.settings()} aria-label={problem.text} className={railItem}>
              <span aria-hidden className={cn("size-[7px] rounded-full", dotTone[problem.tone])} />
            </Link>
          </Tip>
        )}
        <RailLink to={paths.settings()} label="Settings" keys="G S">
          <Settings className="size-4 [stroke-width:2.25]" aria-hidden />
        </RailLink>
        <ThemeButton className="size-8" />
        <LockButton className="size-8" />
      </div>
    </div>
  );
}

/** Desktop docked sidebar, resizable from its right edge. Hidden below 1024px. */
export function Sidebar() {
  const { collapsed, setCollapsed } = useShell();
  const [width, setWidth] = useState(initialSidebarWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [settling, setSettling] = useState(false);
  const panel = useRef<HTMLDivElement | null>(null);
  const settleTimer = useRef<number | null>(null);
  const drag = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    currentWidth: number;
    cursor: string;
    userSelect: string;
  } | null>(null);
  const dragging = dragWidth !== null;
  const visualWidth = dragWidth ?? (collapsed ? RAIL_WIDTH : width);
  const panelWidth = dragging && collapsed ? RAIL_WIDTH : visualWidth;
  const previewing = dragging || settling;
  const expandedOpacity = collapsed ? 0 : 1;

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width));
    } catch {
      /* ignore */
    }
  }, [width]);

  useEffect(
    () => () => {
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
      if (drag.current) {
        document.body.style.cursor = drag.current.cursor;
        document.body.style.userSelect = drag.current.userSelect;
      }
    },
    [],
  );

  const interruptSettle = () => {
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    settleTimer.current = null;
    setSettling(false);
  };

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    interruptSettle();
    const currentWidth = panel.current?.getBoundingClientRect().width ?? (collapsed ? RAIL_WIDTH : width);
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: currentWidth,
      currentWidth,
      cursor: document.body.style.cursor,
      userSelect: document.body.style.userSelect,
    };
    document.body.style.cursor = collapsed ? "pointer" : "col-resize";
    document.body.style.userSelect = "none";
    setDragWidth(currentWidth);
  };

  const moveDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId || collapsed) return;
    const next = current.startWidth + e.clientX - current.startX;
    const preview = Math.min(MAX_WIDTH, Math.max(COLLAPSE_WIDTH, Math.round(next)));
    current.currentWidth = preview;
    setDragWidth(preview);
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId) return;
    drag.current = null;
    document.body.style.cursor = current.cursor;
    document.body.style.userSelect = current.userSelect;
    if (!cancelled) {
      const nextCollapsed = collapsed ? false : current.currentWidth <= COLLAPSE_WIDTH;
      setCollapsed(nextCollapsed);
      if (!nextCollapsed) setWidth(collapsed ? width : clampWidth(current.currentWidth));
    }
    setDragWidth(null);
    setSettling(true);
    settleTimer.current = window.setTimeout(() => {
      settleTimer.current = null;
      setSettling(false);
    }, 200);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const resizeWithKeyboard = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      if (collapsed) return;
      e.preventDefault();
      interruptSettle();
      if (width - 16 < MIN_WIDTH) setCollapsed(true);
      else setWidth(clampWidth(width - 16));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      interruptSettle();
      if (collapsed) setCollapsed(false);
      else setWidth(clampWidth(width + 16));
    } else if (e.key === "Home") {
      e.preventDefault();
      interruptSettle();
      setCollapsed(true);
    } else if (e.key === "End") {
      e.preventDefault();
      interruptSettle();
      setCollapsed(false);
      setWidth(MAX_WIDTH);
    }
  };

  return (
    <aside
      aria-label="Sidebar"
      style={{
        width: panelWidth + INSET * 2,
        transition: settling ? "width 200ms var(--ease-out)" : undefined,
      }}
      className="relative hidden shrink-0 p-2 lg:block"
    >
      <div ref={panel} className="relative h-full overflow-hidden rounded-xl bg-side shadow-[inset_0_0_0_0.5px_var(--line)]">
        {previewing ? (
          <>
            <div
              aria-hidden={expandedOpacity > 0.5}
              inert={expandedOpacity > 0.5}
              className="absolute inset-0"
              style={{
                opacity: 1 - expandedOpacity,
                pointerEvents: expandedOpacity > 0.5 ? "none" : "auto",
                transition: settling ? "opacity 120ms ease-out" : undefined,
              }}
            >
              <SidebarRail />
            </div>
            <div
              aria-hidden={expandedOpacity <= 0.5}
              inert={expandedOpacity <= 0.5}
              className="absolute inset-0"
              style={{
                opacity: expandedOpacity,
                pointerEvents: expandedOpacity > 0.5 ? "auto" : "none",
                transition: settling ? "opacity 120ms ease-out" : undefined,
              }}
            >
              <SidebarExpanded />
            </div>
          </>
        ) : collapsed ? (
          <SidebarRail />
        ) : (
          <SidebarExpanded />
        )}
      </div>
      <div
        role="separator"
        tabIndex={0}
        aria-label="Resize sidebar"
        aria-orientation="vertical"
        aria-valuemin={RAIL_WIDTH}
        aria-valuemax={MAX_WIDTH}
        aria-valuenow={Math.round(visualWidth)}
        aria-valuetext={dragging || !collapsed ? `${Math.round(visualWidth)} pixels` : "Collapsed"}
        title={collapsed ? "Click to expand" : "Drag to resize · Double-click to reset"}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={(e) => endDrag(e, true)}
        onLostPointerCapture={(e) => endDrag(e, true)}
        onKeyDown={resizeWithKeyboard}
        onDoubleClick={() => {
          interruptSettle();
          setCollapsed(false);
          setWidth(DEFAULT_WIDTH);
        }}
        className={cn(
          "group/resize absolute inset-y-2 right-0.5 z-30 flex w-3 touch-none items-center justify-center focus-visible:outline-none",
          collapsed ? "cursor-pointer" : "cursor-col-resize",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "h-9 w-1 rounded-full transition-opacity",
            dragging
              ? "bg-brand opacity-100"
              : "bg-faint opacity-0 group-hover/resize:opacity-60 group-focus-visible/resize:bg-brand group-focus-visible/resize:opacity-100",
          )}
        />
      </div>
    </aside>
  );
}
