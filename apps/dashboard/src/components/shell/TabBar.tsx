import { Settings } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useIsActive } from "@/lib/router";
import { paths } from "@/lib/routes";
import { BarsIcon, ClockIcon, LinesIcon, PeopleIcon } from "../icons";
import { useSystemProblem } from "./useSystemProblem";

function Tab({ to, label, exact, alert, children }: { to: string; label: string; exact?: boolean; alert?: string; children: ReactNode }) {
  const active = useIsActive(to, exact);
  return (
    <Link
      to={to}
      aria-current={active ? "page" : undefined}
      className="relative grid h-[46px] min-w-0 flex-1 place-items-center content-center gap-0.5 rounded-[22px] text-[10.5px] font-[560] tracking-[0.008em] text-muted-foreground transition-transform duration-[140ms] ease-out select-none active:scale-[.95] aria-[current=page]:bg-fill-2 aria-[current=page]:text-foreground [&_svg]:size-[19px]"
    >
      {children}
      {label}
      {alert && (
        <>
          <span aria-hidden className="absolute top-1.5 left-[calc(50%+9px)] size-[7px] rounded-full bg-brand" />
          <span className="sr-only">, {alert}</span>
        </>
      )}
    </Link>
  );
}

/** Floating bottom navigation below 1024px, where the sidebar is not docked. */
export function TabBar() {
  const problem = useSystemProblem();
  return (
    <nav
      aria-label="Main"
      className="fixed bottom-(--tabbar-bottom) left-1/2 z-30 flex w-[min(352px,calc(100%-16px))] -translate-x-1/2 gap-0.5 rounded-[26px] bg-material p-1 shadow-float backdrop-blur-[24px] backdrop-saturate-[1.8] lg:hidden"
    >
      <Tab to={paths.overview()} exact label="Overview">
        <BarsIcon />
      </Tab>
      <Tab to={paths.contacts()} label="Contacts">
        <PeopleIcon />
      </Tab>
      <Tab to={paths.lists()} label="Lists">
        <LinesIcon />
      </Tab>
      <Tab to={paths.activity()} label="Activity">
        <ClockIcon />
      </Tab>
      <Tab to={paths.settings()} label="Settings" alert={problem?.text}>
        <Settings aria-hidden className="[stroke-width:2.25]" />
      </Tab>
    </nav>
  );
}
