import { type KeyboardEvent, useCallback, useRef, useState } from "react";
import { api, DataProvider, useQuery } from "./data.js";
import { pickLocale, translator } from "./i18n.js";
import { LocaleProvider, useT } from "./locale.js";
import { NavProvider, type Route, type Tab, useNav } from "./nav.js";
import { ApprovalScreen } from "./screens/approval.js";
import { AutomationsScreen, TemplatesScreen } from "./screens/automations.js";
import { EditorScreen } from "./screens/editor.js";
import { HandoffScreen } from "./screens/handoff.js";
import { InboxScreen } from "./screens/inbox.js";
import {
  IntegrationNewScreen,
  IntegrationScreen,
  IntegrationsScreen,
} from "./screens/integrations.js";
import { Onboarding } from "./screens/onboarding.js";
import { RunScreen, RunsScreen } from "./screens/runs.js";
import { SettingsScreen } from "./screens/settings.js";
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
  const openOnboarding = useCallback(() => setOnboarding(true), []);
  const show = onboarding ?? (settings.data ? !settings.data.onboardingDone : false);

  return (
    <LocaleProvider language={settings.data?.language ?? "system"}>
      <NavProvider onOpenOnboarding={openOnboarding}>
        {!settings.data && !settings.error ? (
          <Loading />
        ) : show ? (
          <Onboarding onClose={() => setOnboarding(false)} />
        ) : (
          <Main />
        )}
      </NavProvider>
    </LocaleProvider>
  );
}

const TABS: readonly { id: Tab; icon?: IconName }[] = [
  { id: "inbox" },
  { id: "automations" },
  { id: "integrations", icon: "plug" },
  { id: "settings", icon: "settings" },
];

function Main() {
  const t = useT();
  const nav = useNav();
  const inbox = useQuery(["inbox"], () => api().inbox.get());
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const top = nav.stack[nav.stack.length - 1];
  const waiting = inbox.data ? inbox.data.entries.filter((e) => !e.seen).length : 0;
  const failing = inbox.data?.failing.length ?? 0;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((tab) => tab.id === nav.tab);
    let next = -1;
    if (e.key === "ArrowRight") next = (index + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length;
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
      <header className="topbar">
        <span className="brand" aria-hidden="true">
          <Icon name="bird" size={18} />
        </span>
        <div role="tablist" aria-label="Cronbird" className="tabs" onKeyDown={onKeyDown}>
          {TABS.map(({ id, icon }, i) => {
            const selected = nav.tab === id;
            const label = t(`tabs.${id}`);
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
                className={icon ? "tab tab-icon" : "tab"}
                aria-label={icon ? label : undefined}
                title={icon ? label : undefined}
                onClick={() => nav.setTab(id)}
              >
                {icon ? <Icon name={icon} size={16} /> : label}
                {id === "inbox" && waiting > 0 ? <span className="badge">{waiting}</span> : null}
                {id === "automations" && failing > 0 ? (
                  <span
                    className="badge badge-fail"
                    role="img"
                    aria-label={t.plural("inbox.failing", failing)}
                  >
                    !
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </header>
      <main id="panel" role="tabpanel" aria-labelledby={`tab-${nav.tab}`} className="panel">
        <div className="panel-inner">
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
        </div>
      </main>
    </div>
  );
}

function TabView({ tab }: { readonly tab: Tab }) {
  switch (tab) {
    case "inbox":
      return <InboxScreen />;
    case "automations":
      return <AutomationsScreen />;
    case "integrations":
      return <IntegrationsScreen />;
    case "settings":
      return <SettingsScreen />;
  }
}

function RouteView({ route }: { readonly route: Route }) {
  switch (route.screen) {
    case "approval":
      return <ApprovalScreen actionId={route.actionId} />;
    case "handoff":
      return <HandoffScreen itemId={route.itemId} />;
    case "editor":
      return <EditorScreen id={route.id} template={route.template} />;
    case "templates":
      return <TemplatesScreen />;
    case "runs":
      return <RunsScreen automationId={route.automationId} />;
    case "run":
      return <RunScreen runId={route.runId} />;
    case "integration":
      return <IntegrationScreen id={route.id} />;
    case "integration-new":
      return <IntegrationNewScreen />;
  }
}
