import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { waitingCount } from "../../shared/inbox.js";
import { api, DataProvider, useQuery } from "./data.js";
import { cx } from "./format.js";
import { pickLocale, translator } from "./i18n.js";
import { LocaleProvider, useT } from "./locale.js";
import { NavProvider, type Route, routeTab, type Tab, useNav } from "./nav.js";
import { ApprovalScreen, ItemScreen } from "./screens/approval.js";
import { AssistantScreen, AssistantSessionProvider } from "./screens/assistant.js";
import { AutomationsScreen } from "./screens/automations.js";
import { EditorScreen } from "./screens/editor.js";
import { FirstRun } from "./screens/first-run.js";
import { HandoffScreen } from "./screens/handoff.js";
import { InboxScreen } from "./screens/inbox.js";
import {
  IntegrationEditScreen,
  IntegrationNewScreen,
  IntegrationScreen,
  IntegrationsScreen,
} from "./screens/integrations.js";
import { Onboarding } from "./screens/onboarding.js";
import { AllRunsScreen, RunScreen, RunsScreen } from "./screens/runs.js";
import { SettingsScreen } from "./screens/settings.js";
import { NewAutomationScreen } from "./screens/wizard.js";
import { Icon, type IconName } from "./ui/icons.js";
import { Button, ErrorBoundary, Loading } from "./ui/ui.js";

export function App() {
  return (
    <ErrorBoundary
      fallback={(error, reset) => {
        const t = translator(pickLocale(navigator.languages));
        return (
          <div className="crash" role="alert">
            <h1>{t("crash.title")}</h1>
            <pre className="code-box">{error.message}</pre>
            <button type="button" className="btn btn-primary" onClick={reset}>
              {t("crash.reload")}
            </button>
          </div>
        );
      }}
    >
      <DataProvider>
        <Shell />
      </DataProvider>
    </ErrorBoundary>
  );
}

function Shell() {
  const settings = useQuery(["settings"], () => api().settings.get());
  // null: follow the setting; true/false: opened or closed during this session.
  const [onboarding, setOnboarding] = useState<boolean | null>(null);
  // The old step-by-step setup, one link away from the chat.
  const [stepByStep, setStepByStep] = useState(false);
  const openOnboarding = useCallback(() => {
    setStepByStep(false);
    setOnboarding(true);
  }, []);
  const show = onboarding ?? (settings.data ? !settings.data.onboardingDone : false);
  const theme = settings.data?.theme ?? "system";

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return (
    <LocaleProvider language={settings.data?.language ?? "system"}>
      <NavProvider onOpenOnboarding={openOnboarding}>
        {!settings.data && !settings.error ? (
          <div className="boot">
            <Loading />
          </div>
        ) : show && stepByStep ? (
          <Onboarding onClose={() => setOnboarding(false)} />
        ) : show ? (
          <FirstRun onClose={() => setOnboarding(false)} onStepByStep={() => setStepByStep(true)} />
        ) : (
          <AssistantSessionProvider>
            <Main />
          </AssistantSessionProvider>
        )}
      </NavProvider>
    </LocaleProvider>
  );
}

const TABS: readonly { id: Tab; icon: IconName }[] = [
  { id: "assistant", icon: "chat" },
  { id: "inbox", icon: "inbox" },
  { id: "automations", icon: "clock" },
  { id: "runs", icon: "activity" },
  { id: "integrations", icon: "plug" },
  { id: "settings", icon: "settings" },
];

function Main() {
  const t = useT();
  const nav = useNav();
  const inbox = useQuery(["inbox"], () => api().inbox.get());
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const top = nav.stack[nav.stack.length - 1];
  // The sidebar shows where the screen belongs, not only the tab it was opened from.
  const current = (top ? routeTab(top) : null) ?? nav.tab;
  const waiting = inbox.data ? waitingCount(inbox.data.entries, inbox.data.attention) : 0;
  const failing = inbox.data?.failing.length ?? 0;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((tab) => tab.id === current);
    let next = -1;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") next = (index + 1) % TABS.length;
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft")
      next = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    const target = TABS[next];
    if (!target) return;
    e.preventDefault();
    nav.setTab(target.id);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-top">
          <span className="brand">
            <Icon name="bird" />
            <span className="brand-name">Cronbird</span>
          </span>
        </div>
        <div
          role="tablist"
          aria-label="Cronbird"
          aria-orientation="vertical"
          className="nav"
          onKeyDown={onKeyDown}
        >
          {TABS.map(({ id, icon }, i) => {
            const selected = current === id;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                id={`tab-${id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls="panel"
                tabIndex={selected ? 0 : -1}
                className={cx("nav-row", id === "settings" && "nav-bottom")}
                title={t(`tabs.${id}`)}
                onClick={() => nav.setTab(id)}
              >
                <Icon name={icon} />
                <span className="nav-label">{t(`tabs.${id}`)}</span>
                {id === "inbox" && waiting > 0 ? (
                  <span className="nav-count">{waiting}</span>
                ) : null}
                {id === "automations" && failing > 0 ? (
                  <span
                    className="nav-alert"
                    role="img"
                    aria-label={t.plural("inbox.failing", failing)}
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      </aside>
      <main id="panel" role="tabpanel" aria-labelledby={`tab-${current}`} className="pane">
        <ErrorBoundary
          key={`${nav.tab}:${nav.stack.length}`}
          fallback={(error, reset) => (
            <div className="crash" role="alert">
              <p>{t("crash.screen")}</p>
              <pre className="code-box">{error.message}</pre>
              <div className="button-row">
                {nav.stack.length > 0 ? (
                  <Button icon="back" onClick={nav.pop}>
                    {t("common.back")}
                  </Button>
                ) : null}
                <Button onClick={reset}>{t("common.retry")}</Button>
              </div>
            </div>
          )}
        >
          {top ? <RouteView route={top} /> : <TabView tab={nav.tab} />}
        </ErrorBoundary>
      </main>
    </div>
  );
}

function TabView({ tab }: { readonly tab: Tab }) {
  switch (tab) {
    case "assistant":
      return <AssistantScreen />;
    case "inbox":
      return <InboxScreen />;
    case "automations":
      return <AutomationsScreen />;
    case "runs":
      return <AllRunsScreen />;
    case "integrations":
      return <IntegrationsScreen />;
    case "settings":
      return <SettingsScreen />;
  }
}

function RouteView({ route }: { readonly route: Route }) {
  switch (route.screen) {
    case "item":
      return <ItemScreen itemId={route.itemId} />;
    case "approval":
      return <ApprovalScreen actionId={route.actionId} />;
    case "handoff":
      return <HandoffScreen itemId={route.itemId} />;
    case "editor":
      return <EditorScreen id={route.id} template={route.template} draft={route.draft} />;
    case "templates":
      return <NewAutomationScreen />;
    case "runs":
      return <RunsScreen automationId={route.automationId} />;
    case "run":
      return <RunScreen runId={route.runId} />;
    case "integration":
      return <IntegrationScreen id={route.id} signIn={route.signIn === true} />;
    case "integration-new":
      return <IntegrationNewScreen />;
    case "integration-edit":
      return <IntegrationEditScreen id={route.id} />;
  }
}
