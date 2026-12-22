import { useEffect, type ReactNode } from "react";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { IconBtn } from "../Btn";
import { SearchIcon } from "../icons";
import { useShell } from "./ShellContext";

export interface Crumb {
  label: string;
  /** omit for the current page (last crumb) */
  to?: string;
}

/**
 * The page header: title (with parent crumbs before it), search below 1024px, page actions.
 * Use <Page>, which renders this.
 */
function PageHeader({ crumbs, actions, className }: { crumbs: Crumb[]; actions?: ReactNode; className?: string }) {
  const { setPaletteOpen } = useShell();
  const parents = crumbs.slice(0, -1);
  return (
    <header className={cn("flex h-(--header-h) shrink-0 items-center gap-2.5 px-(--page-x) max-[22.5rem]:gap-1.5", className)}>
      <div className="flex min-w-0 flex-1 items-center gap-2 leading-[1.2]">
        {parents.length > 0 && (
          <nav aria-label="Breadcrumb" className="shrink-0 text-[17px] tracking-[-0.017em] max-sm:hidden">
            <ol className="flex items-center gap-2">
              {parents.map((c) => (
                <li key={c.label} className="flex items-center gap-2 font-medium">
                  <Link to={c.to ?? "/"} className="rounded text-muted-foreground hover:text-foreground">
                    {c.label}
                  </Link>
                  <span aria-hidden className="text-faint">
                    /
                  </span>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h1 className="min-w-0 truncate text-2xl leading-[1.2] font-[680] tracking-[-0.024em] max-[22.5rem]:text-xl sm:text-[17px] sm:font-[640] sm:tracking-[-0.017em]">
          {crumbs[crumbs.length - 1]?.label}
        </h1>
      </div>
      <IconBtn label="Search" onClick={() => setPaletteOpen(true)} className="size-8 max-[22.5rem]:size-7 lg:hidden [&_svg]:size-[18px]">
        <SearchIcon />
      </IconBtn>
      {actions && <div className="flex shrink-0 items-center gap-2 max-[22.5rem]:gap-1.5">{actions}</div>}
    </header>
  );
}

/**
 * Page frame used by every route.
 *  - crumbs / actions: fill the header
 *  - bare: static header, body is a non-scrolling flex column (for pages that manage their own
 *    scroll regions, e.g. list detail with a table + drawer). Such scrollers pad their bottom by
 *    --tabbar-space. Default: one scroller, content passing under a sticky header.
 *    Its children never shrink: a flex child with overflow-hidden would otherwise collapse
 *    to nothing once the page is taller than the window, instead of the page scrolling.
 *    Sticky content inside it sits at top-(--stick-top).
 */
export function Page({
  crumbs,
  actions,
  bare,
  children,
}: {
  crumbs: Crumb[];
  actions?: ReactNode;
  bare?: boolean;
  children: ReactNode;
}) {
  const title = crumbs[crumbs.length - 1]?.label;
  useEffect(() => {
    document.title = title ? `${title} · Mailbag` : "Mailbag";
  }, [title]);

  if (bare) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PageHeader crumbs={crumbs} actions={actions} />
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
    );
  }
  return (
    <div className="h-full scroll-pt-(--header-h) overflow-y-auto [--stick-top:var(--header-h)]">
      <PageHeader crumbs={crumbs} actions={actions} className="scroll-edge sticky top-0 z-20" />
      <div className="flex flex-col gap-4 px-(--page-x) pt-2.5 pb-[calc(var(--tabbar-space)+40px)] [&>*]:shrink-0">{children}</div>
    </div>
  );
}
