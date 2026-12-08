import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import type { TemplateView } from "../../shared/api.js";

export type Tab = "inbox" | "automations" | "runs" | "integrations" | "settings";

/** Sub-screens, stacked on top of a tab. */
export type Route =
  | { readonly screen: "item"; readonly itemId: string }
  | { readonly screen: "approval"; readonly actionId: string }
  | { readonly screen: "handoff"; readonly itemId: string }
  | { readonly screen: "editor"; readonly id?: string; readonly template?: TemplateView }
  | { readonly screen: "templates" }
  | { readonly screen: "runs"; readonly automationId: string }
  | { readonly screen: "run"; readonly runId: string }
  | { readonly screen: "integration"; readonly id: string }
  | { readonly screen: "integration-new" };

export interface Nav {
  readonly tab: Tab;
  readonly stack: readonly Route[];
  /** Switches tab and clears the stack. */
  setTab(tab: Tab): void;
  push(route: Route): void;
  pop(): void;
  /** Replaces the top of the stack. */
  replace(route: Route): void;
  openOnboarding(): void;
}

const NavContext = createContext<Nav | null>(null);

export function NavProvider({
  children,
  onOpenOnboarding,
  initialTab = "inbox",
}: {
  readonly children: ReactNode;
  readonly onOpenOnboarding: () => void;
  readonly initialTab?: Tab;
}) {
  const [tab, setTabState] = useState<Tab>(initialTab);
  const [stack, setStack] = useState<readonly Route[]>([]);
  const nav = useMemo<Nav>(
    () => ({
      tab,
      stack,
      setTab: (next) => {
        setTabState(next);
        setStack([]);
      },
      push: (route) => setStack((s) => [...s, route]),
      pop: () => setStack((s) => s.slice(0, -1)),
      replace: (route) => setStack((s) => [...s.slice(0, -1), route]),
      openOnboarding: onOpenOnboarding,
    }),
    [tab, stack, onOpenOnboarding],
  );
  return <NavContext value={nav}>{children}</NavContext>;
}

export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error("useNav outside NavProvider");
  return nav;
}
