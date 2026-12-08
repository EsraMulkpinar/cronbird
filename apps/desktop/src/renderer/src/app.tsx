import { useState } from "react";
import { EmptyState } from "./empty-state.js";
import { type MessageKey, pickLocale, translator } from "./i18n.js";

type Tab = "inbox" | "automations";

const TABS: readonly { id: Tab; label: MessageKey }[] = [
  { id: "inbox", label: "tabs.inbox" },
  { id: "automations", label: "tabs.automations" },
];

const t = translator(pickLocale(navigator.languages));

export function App() {
  const [tab, setTab] = useState<Tab>("inbox");

  return (
    <main className="app">
      <header className="app-header">
        <h1>Cronbird</h1>
        <div role="tablist" className="tabs">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className="tab"
              onClick={() => setTab(id)}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </header>
      <section role="tabpanel" className="panel">
        {tab === "inbox" ? (
          <EmptyState title={t("inbox.empty.title")} body={t("inbox.empty.body")} />
        ) : (
          <EmptyState title={t("automations.empty.title")} body={t("automations.empty.body")} />
        )}
      </section>
    </main>
  );
}
