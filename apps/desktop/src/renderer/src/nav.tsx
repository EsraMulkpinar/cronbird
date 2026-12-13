import { createContext, type ReactNode, useContext, useMemo, useRef, useState } from "react";
import type { AutomationInput, TemplateView } from "../../shared/api.js";

export type Tab = "assistant" | "inbox" | "automations" | "runs" | "integrations" | "settings";

/** Sub-screens, stacked on top of a tab. */
export type Route =
  | { readonly screen: "item"; readonly itemId: string }
  | { readonly screen: "approval"; readonly actionId: string }
  | { readonly screen: "handoff"; readonly itemId: string }
  | {
      readonly screen: "editor";
      readonly id?: string;
      readonly template?: TemplateView;
      /** An unsaved draft from "describe it". */
      readonly draft?: AutomationInput;
    }
  | { readonly screen: "templates" }
  | { readonly screen: "runs"; readonly automationId: string }
  | { readonly screen: "run"; readonly runId: string }
  | { readonly screen: "integration"; readonly id: string; readonly signIn?: boolean }
  | { readonly screen: "integration-new" }
  | { readonly screen: "integration-edit"; readonly id: string };

/**
 * The tab a sub-screen belongs to, for the sidebar: an automation's page shows
 * Automations selected even when opened from the assistant. Null keeps the tab.
 */
export function routeTab(route: Route): Tab | null {
  switch (route.screen) {
    case "item":
    case "approval":
    case "handoff":
      return "inbox";
    case "editor":
    case "templates":
    case "runs":
      return "automations";
    case "run":
      return "runs";
    case "integration":
    case "integration-new":
    case "integration-edit":
      return "integrations";
  }
}

/**
 * Asked before the top screen is left by Back or a tab switch. Returns true to
 * leave now; false to stay, keeping `leave` to call once the user agrees.
 */
export type LeaveGuard = (leave: () => void) => boolean;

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
  /** Installs a guard for leaving the current screen; returns its removal. */
  guard(check: LeaveGuard): () => void;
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
  const guardRef = useRef<LeaveGuard | null>(null);
  const nav = useMemo<Nav>(() => {
    const leave = (go: () => void) => {
      const check = guardRef.current;
      if (check && !check(go)) return;
      go();
    };
    return {
      tab,
      stack,
      setTab: (next) =>
        leave(() => {
          setTabState(next);
          setStack([]);
        }),
      push: (route) => setStack((s) => [...s, route]),
      pop: () => leave(() => setStack((s) => s.slice(0, -1))),
      replace: (route) => setStack((s) => [...s.slice(0, -1), route]),
      openOnboarding: onOpenOnboarding,
      guard: (check) => {
        guardRef.current = check;
        return () => {
          if (guardRef.current === check) guardRef.current = null;
        };
      },
    };
  }, [tab, stack, onOpenOnboarding]);
  return <NavContext value={nav}>{children}</NavContext>;
}

export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error("useNav outside NavProvider");
  return nav;
}
