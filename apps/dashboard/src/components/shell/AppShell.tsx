import type { ReactNode } from "react";
import { GlobalShortcuts } from "@/lib/shortcuts";
import { CommandPalette } from "./CommandPalette";
import { NewListDialog } from "./NewListDialog";
import { ResendProvider } from "./ResendProvider";
import { ShellProvider, useShell } from "./ShellContext";
import { Sidebar } from "./Sidebar";
import { TabBar } from "./TabBar";

function Frame({ children }: { children: ReactNode }) {
  const { newListOpen, setNewListOpen } = useShell();
  return (
    <div className="flex h-svh bg-background text-foreground">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[80] focus:rounded-lg focus:bg-popover focus:px-3 focus:py-1.5 focus:shadow-2"
      >
        Skip to content
      </a>
      <Sidebar />
      <main id="main" tabIndex={-1} className="min-w-0 flex-1 overflow-hidden outline-none">
        {children}
      </main>
      <TabBar />
      <CommandPalette />
      <NewListDialog open={newListOpen} onOpenChange={setNewListOpen} />
      <GlobalShortcuts />
    </div>
  );
}

/** Sidebar (or tab bar) + main region + global dialogs and shortcuts. Pages render <Page> inside. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ShellProvider>
      <ResendProvider>
        <Frame>{children}</Frame>
      </ResendProvider>
    </ShellProvider>
  );
}
