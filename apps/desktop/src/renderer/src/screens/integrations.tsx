import { useEffect, useId, useRef, useState } from "react";
import type { IntegrationInput, IntegrationView, ToolClass } from "../../../shared/api.js";
import { type CatalogEntry, catalogEntryFor } from "../../../shared/catalog.js";
import { api, useMutation, useQuery } from "../data.js";
import { cx, humanizeToolName, isHostPattern, isSlug, slugFromName } from "../format.js";
import type { Locale, MessageKey } from "../i18n.js";
import { type IntegrationPreset, PRESETS } from "../integration-presets.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { ConnectionChip } from "../ui/status.js";
import {
  Button,
  Disclosure,
  EmptyState,
  ErrorText,
  Field,
  InlineConfirm,
  LoadError,
  Loading,
  Menu,
  Page,
  Section,
  Toggle,
  ToneDot,
} from "../ui/ui.js";
import {
  CatalogConnect,
  ConnectPicker,
  Monogram,
  SignInAgain,
  SignInAgainLink,
} from "./connect.js";

type Integration = IntegrationView["integration"];
type Tool = Integration["tools"][number];

const needsReview = (tool: Tool) => tool.reviewedHash !== tool.hash;

/** Integrations checked once this session, so opening a screen again does not reconnect. */
const autoChecked = new Set<string>();

/**
 * Connects, once per session, the integrations whose state is not known yet,
 * so a screen shows "Connected" or what is wrong instead of "not checked".
 * The same read-only refresh as the Refresh button: new tools still start Off.
 * Returns the ids being checked.
 */
function useAutoCheck(views: readonly IntegrationView[] | undefined): ReadonlySet<string> {
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set());
  const ids = (views ?? [])
    .filter((v) => v.connection.state === "unknown" && !autoChecked.has(v.integration.id))
    .map((v) => v.integration.id);
  const key = ids.join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `ids`
  useEffect(() => {
    if (ids.length === 0) return;
    for (const id of ids) autoChecked.add(id);
    setChecking((s) => new Set([...s, ...ids]));
    for (const id of ids) {
      void api()
        .integrations.refresh(id)
        .catch(() => undefined)
        .finally(() =>
          setChecking((s) => {
            const next = new Set(s);
            next.delete(id);
            return next;
          }),
        );
    }
  }, [key]);
  return checking;
}

/** The catalog id of an integration made from the catalog, for its brand mark. */
const catalogIdOf = (integration: Integration): string | undefined =>
  integration.transport.type === "http"
    ? catalogEntryFor(integration.transport.url)?.id
    : undefined;

export function IntegrationsScreen() {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["integrations", "automations"], () => api().integrations.list());
  const checking = useAutoCheck(q.data);
  // The row whose "Remove?" question is open, straight from the list.
  const [removing, setRemoving] = useState<string | null>(null);
  const remove = useMutation();
  return (
    <Page
      title={t("integrations.title")}
      wide
      actions={
        q.data && q.data.length === 0 ? undefined : (
          <Button
            variant="primary"
            icon="plus"
            onClick={() => nav.push({ screen: "integration-new" })}
          >
            {t("integrations.add")}
          </Button>
        )
      }
    >
      {!q.data ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : q.data.length === 0 ? (
        <EmptyState
          icon="plug"
          title={t("integrations.empty.title")}
          body={t("integrations.empty.body")}
        >
          <Button
            variant="primary"
            icon="plus"
            onClick={() => nav.push({ screen: "integration-new" })}
          >
            {t("integrations.connect")}
          </Button>
        </EmptyState>
      ) : (
        <ul className="list">
          {q.data.map((view) => {
            const { integration } = view;
            const off = integration.tools.filter(needsReview).length;
            // Two with the same name: the short id tells them apart.
            const twin = q.data?.some(
              (v) => v !== view && v.integration.name.trim() === integration.name.trim(),
            );
            const sub = [
              view.usedBy.length > 0 ? usedBy(view.usedBy, t) : null,
              off > 0 ? t.plural("integrations.toolsOff", off) : null,
            ].filter((x) => x !== null);
            const signIn =
              view.connection.state === "needs-auth" && integration.transport.type === "http";
            return (
              <li key={integration.id} className="row is-plain">
                <Monogram name={integration.name} id={catalogIdOf(integration)} small />
                <button
                  type="button"
                  className="row-main"
                  onClick={() => nav.push({ screen: "integration", id: integration.id })}
                >
                  <span className="row-title">
                    {integration.name}
                    {twin ? <span className="row-id">{integration.id}</span> : null}
                  </span>
                  {sub.length > 0 ? (
                    <span className="row-sub">
                      <span className="row-line">{sub.join(" · ")}</span>
                    </span>
                  ) : null}
                </button>
                <div className="row-end">
                  {removing === integration.id ? (
                    <div className="confirm">
                      <span>{t("integrations.removeConfirm", { name: integration.name })}</span>
                      <Button
                        small
                        variant="danger"
                        busy={remove.busy}
                        onClick={async () => {
                          const ok = await remove.run(async () => {
                            await api().integrations.remove(integration.id);
                            return true;
                          });
                          if (ok) {
                            setRemoving(null);
                            q.reload();
                          }
                        }}
                      >
                        {t("integrations.removeYes")}
                      </Button>
                      <Button small variant="ghost" onClick={() => setRemoving(null)}>
                        {t("common.cancel")}
                      </Button>
                    </div>
                  ) : signIn ? (
                    <SignInAgainLink
                      onClick={() =>
                        nav.push({ screen: "integration", id: integration.id, signIn: true })
                      }
                    />
                  ) : (
                    <ConnectionChip
                      connection={view.connection}
                      checking={checking.has(integration.id)}
                      plain
                    />
                  )}
                  <Menu
                    label={t("item.more")}
                    items={[
                      {
                        label: t("integrations.remove"),
                        icon: "trash",
                        onSelect: () => setRemoving(integration.id),
                      },
                    ]}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ErrorText error={remove.error} />
    </Page>
  );
}

/** "Used by A, B and 3 more": a long list of names reads as a count. */
function usedBy(names: readonly string[], t: ReturnType<typeof useT>): string {
  if (names.length <= 2) return t("integrations.usedBy", { names: names.join(", ") });
  return t.plural("integrations.usedByMore", names.length - 2, {
    names: names.slice(0, 2).join(", "),
  });
}

/** A refused token reads as a sign-in to redo, not as an error to study. */
const SIGN_IN_ERROR = /\b401\b|unauthori[sz]ed|invalid_token|token (expired|was revoked)/i;

export function IntegrationScreen({
  id,
  signIn = false,
}: {
  readonly id: string;
  readonly signIn?: boolean;
}) {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["integrations", "automations"], () => api().integrations.list(), id);
  const ops = useMutation();
  const remove = useMutation();
  const view = q.data?.find((v) => v.integration.id === id);
  const checking = useAutoCheck(view ? [view] : undefined);

  return (
    <Page
      title={view?.integration.name ?? id}
      onBack={nav.pop}
      actions={
        view ? (
          <>
            {view.integration.transport.type === "claude-code" ? null : (
              <Button
                variant="ghost"
                icon="pencil"
                onClick={() => nav.push({ screen: "integration-edit", id })}
              >
                {t("integrations.edit")}
              </Button>
            )}
            <Button
              icon="refresh"
              busy={ops.busy}
              onClick={() => ops.run(() => api().integrations.refresh(id))}
            >
              {t("integrations.refresh")}
            </Button>
          </>
        ) : undefined
      }
    >
      {!q.data ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : !view ? (
        <p className="muted">{t("integrations.missing")}</p>
      ) : (
        <>
          <div className="status-bar">
            <ConnectionChip connection={view.connection} checking={checking.has(id) || ops.busy} />
            {view.usedBy.length > 0 ? <span className="hint">{usedBy(view.usedBy, t)}</span> : null}
          </div>
          {view.integration.transport.type === "claude-code" ? (
            <p className="hint">
              {t("claudeCode.integrationHint", { server: view.integration.transport.server })}
            </p>
          ) : null}
          {view.integration.transport.type === "http" &&
          (view.integration.transport.secretHeaders?.length ?? 0) > 0 ? (
            <p className="hint">
              {t("integrations.secretHeaders", {
                names: (view.integration.transport.secretHeaders ?? []).join(", "),
              })}
            </p>
          ) : null}
          {view.connection.state === "needs-auth" ? (
            <SignInAgain view={view} autoStart={signIn} />
          ) : null}
          {view.connection.state === "error" ? (
            <>
              {SIGN_IN_ERROR.test(view.connection.error) ? <SignInAgain view={view} /> : null}
              <Disclosure className="connection-error" summary={t("common.details")}>
                <ErrorText error={view.connection.error} />
              </Disclosure>
            </>
          ) : null}
          <ErrorText error={ops.error} />

          <ToolTable view={view} />
          <Disclosure className="integration-advanced" summary={t("integrations.advanced")}>
            <HostsEditor id={id} hosts={view.integration.allowedLinkHosts} />

            <Section title={t("integrations.remove")} description={t("integrations.removeHint")}>
              <div className="box-row">
                <InlineConfirm
                  small={false}
                  label={t("integrations.remove")}
                  prompt={t("integrations.removeConfirm", { name: view.integration.name })}
                  confirmLabel={t("integrations.removeYes")}
                  busy={remove.busy}
                  onConfirm={async () => {
                    const ok = await remove.run(async () => {
                      await api().integrations.remove(id);
                      return true;
                    });
                    if (ok) nav.pop();
                  }}
                />
              </div>
              <ErrorText error={remove.error} />
            </Section>
          </Disclosure>
        </>
      )}
    </Page>
  );
}

/** Above this many tools, a filter field helps find one. */
const FILTER_FROM = 10;
/** enableReadTools takes at most this many names per call. */
const READ_BATCH = 50;

/** Like core's onClass: a tool turns on as Read only when the server says it just looks. */
const readsOnly = (tool: Tool) =>
  tool.annotations?.readOnlyHint === true && tool.annotations.destructiveHint !== true;
const isOn = (tool: Tool) => !needsReview(tool) && tool.class !== "blocked";
/** Changed since the user turned it on: off until they look again. */
const isChanged = (tool: Tool) => tool.reviewedHash !== null && needsReview(tool);

/**
 * Read-only tools that are Off and would turn on as Read: what "Turn on read
 * tools" turns on. Changed tools wait for their own "Turn back on", and a tool
 * the user set to "asks first" stays that way.
 */
export const readToolsOff = (tools: readonly Tool[]): Tool[] =>
  tools.filter((x) => readsOnly(x) && !isOn(x) && !isChanged(x) && x.class !== "write");

type Group = "read" | "write";
const groupOf = (tool: Tool): Group => (readsOnly(tool) ? "read" : "write");

/**
 * What the AI may do with each tool. One recommended action on top, then the
 * tools in two collapsed groups ("Reads" and "Makes changes"), one short line
 * each. Reused by onboarding, where `bare` drops the title.
 */
export function ToolTable({
  view,
  bare = false,
}: {
  readonly view: IntegrationView;
  readonly bare?: boolean;
}) {
  const t = useT();
  const bulk = useMutation();
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<Record<Group, boolean>>({ read: false, write: false });
  const id = view.integration.id;
  const tools = view.integration.tools;
  const query = filter.trim().toLowerCase();
  const matches = (tool: Tool) =>
    !query ||
    [tool.name, toolLabel(tool, t.locale), tool.description].some((text) =>
      text.toLowerCase().includes(query),
    );
  const readOff = readToolsOff(tools);
  const changed = tools.filter(isChanged);
  const turnOnReads = () =>
    bulk.run(async () => {
      const names = readOff.map((x) => x.name);
      for (let i = 0; i < names.length; i += READ_BATCH) {
        await api().integrations.enableReadTools(id, names.slice(i, i + READ_BATCH));
      }
    });
  const turnOnWrites = (group: readonly Tool[]) =>
    bulk.run(async () => {
      for (const x of group.filter((x) => !isOn(x))) {
        await api().integrations.setToolOn(id, x.name, true);
      }
    });

  const groups = (["read", "write"] as const).map((g) => {
    const all = tools.filter((x) => groupOf(x) === g);
    return { g, all, shown: all.filter(matches) };
  });
  const noMatch = query !== "" && groups.every((x) => x.shown.length === 0);

  const list =
    tools.length === 0 ? (
      <p className="muted">{t("tools.none")}</p>
    ) : (
      <>
        <div className="tools-bar">
          {readOff.length > 0 ? (
            <Button variant="primary" small busy={bulk.busy} onClick={turnOnReads}>
              {t("tools.readOn", { n: readOff.length })}
            </Button>
          ) : null}
          {tools.length > FILTER_FROM ? (
            <input
              type="search"
              className="input tool-filter"
              aria-label={t("tools.filter")}
              placeholder={t("tools.filter")}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          ) : null}
          {tools.some(isOn) ? (
            <button
              type="button"
              className="link-btn tools-off"
              disabled={bulk.busy}
              onClick={() => bulk.run(() => api().integrations.setAllToolsOn(id, false))}
            >
              {t("tools.allOff")}
            </button>
          ) : null}
        </div>
        <ErrorText error={bulk.error} />
        {changed.length > 0 ? (
          <div className="tools-changed" role="status">
            <ToneDot tone="wait" label={t("tools.changed")} />
            <span>{t.plural("tools.changedCount", changed.length)}</span>
            <button
              type="button"
              className="link-btn"
              onClick={() =>
                setOpen((o) => ({
                  read: o.read || changed.some((x) => groupOf(x) === "read"),
                  write: o.write || changed.some((x) => groupOf(x) === "write"),
                }))
              }
            >
              {t("tools.changedShow")}
            </button>
          </div>
        ) : null}
        {groups.map(({ g, all, shown }) => {
          if (all.length === 0 || (query && shown.length === 0)) return null;
          const expanded = query !== "" || open[g];
          const bodyId = `${id}-tools-${g}`;
          return (
            <div key={g} className={cx("tool-group", expanded && "is-open")}>
              <div className="tool-group-head">
                <button
                  type="button"
                  className="tool-group-toggle"
                  aria-expanded={expanded}
                  aria-controls={bodyId}
                  onClick={() => setOpen((o) => ({ ...o, [g]: !o[g] }))}
                >
                  <Icon name={expanded ? "chevron" : "next"} size={14} />
                  <span className="tool-group-title">{t(`tools.group.${g}`)}</span>
                  <span className="hint">{t(`tools.group.${g}Hint`)}</span>
                  {all.some(isChanged) ? <ToneDot tone="wait" label={t("tools.changed")} /> : null}
                </button>
                <span className="tool-group-count">
                  {t("tools.group.count", { on: all.filter(isOn).length, total: all.length })}
                </span>
                {g === "write" && expanded && all.some((x) => !isOn(x)) ? (
                  <button
                    type="button"
                    className="link-btn"
                    disabled={bulk.busy}
                    onClick={() => turnOnWrites(all)}
                  >
                    {t("tools.allOn")}
                  </button>
                ) : null}
              </div>
              {expanded ? (
                <ul id={bodyId} className="tool-table">
                  {shown.map((tool) => (
                    <ToolRow key={tool.name} integrationId={id} tool={tool} />
                  ))}
                </ul>
              ) : null}
            </div>
          );
        })}
        {noMatch ? <p className="muted">{t("tools.noMatch")}</p> : null}
      </>
    );
  if (bare) return <div className="tools">{list}</div>;
  return (
    <section className="section tools" aria-labelledby={`${id}-tools`}>
      <h3 id={`${id}-tools`} className="section-title">
        {t("tools.title")}
      </h3>
      {list}
    </section>
  );
}

const CLASSES: readonly ToolClass[] = ["read", "write", "blocked"];

/** "Read", "Asks first" or "Off": the same words on the switch and in the details. */
const modeKey = (cls: ToolClass) =>
  cls === "blocked" ? ("tools.class.blocked" as const) : (`tools.mode.${cls}` as const);

/**
 * The name to show: the server's title for the tool, else its name made
 * readable. In Turkish, our own Turkish name comes first when we have one.
 */
export function toolLabel(tool: Tool, locale: Locale = "en"): string {
  if (locale === "tr") {
    const tr = humanizeToolName(tool.name, "tr");
    if (tr !== tool.name) return tr;
  }
  return tool.annotations?.title?.trim() || humanizeToolName(tool.name, locale);
}

function ToolRow({ integrationId, tool }: { readonly integrationId: string; readonly tool: Tool }) {
  const t = useT();
  const mutation = useMutation();
  const name = useId();
  const moreId = useId();
  const [open, setOpen] = useState(false);
  const review = needsReview(tool);
  // A new or changed tool is Off until the user's click; the main process picks
  // the class when it is turned on (read only for read-only tools).
  const on = !review && tool.class !== "blocked";
  const classify = (cls: ToolClass) =>
    mutation.run(() => api().integrations.classify(integrationId, tool.name, cls));
  const label = toolLabel(tool, t.locale);
  const badge = review ? (tool.reviewedHash === null ? t("tools.new") : t("tools.changed")) : null;

  return (
    <li className={cx("tool-row", review && "needs-review")}>
      <div className="tool-main">
        <button
          type="button"
          className="tool-toggle"
          title={t("tools.detailsFor", { tool: label })}
          aria-expanded={open}
          aria-controls={moreId}
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? "chevron" : "next"} size={14} />
          {badge ? <ToneDot tone="wait" label={badge} /> : null}
          <span className="tool-label-text" title={tool.name}>
            {label}
          </span>
        </button>
        <span className="tool-switch">
          {on ? (
            <span className="tool-mode" title={t(`tools.${tool.class}Means`)}>
              {t(modeKey(tool.class))}
            </span>
          ) : null}
          <Toggle
            hideLabel
            checked={on}
            label={t("tools.switchFor", { tool: label })}
            disabled={mutation.busy}
            onChange={(next) =>
              mutation.run(() => api().integrations.setToolOn(integrationId, tool.name, next))
            }
          />
        </span>
      </div>
      {review && tool.reviewedHash !== null && tool.class !== "blocked" ? (
        <div className="tool-keep">
          <span className="hint">{t("tools.reviewHint")}</span>
          <Button small busy={mutation.busy} onClick={() => classify(tool.class)}>
            {t("tools.keep", { cls: t(modeKey(tool.class)) })}
          </Button>
        </div>
      ) : null}
      {open ? (
        <div id={moreId} className="tool-more">
          <div className="tool-mode-pick">
            <div
              className="segmented"
              role="radiogroup"
              aria-label={t("tools.classFor", { tool: label })}
            >
              {CLASSES.map((cls) => (
                <label
                  key={cls}
                  className={cx("segment", tool.class === cls && !review && "is-on", `seg-${cls}`)}
                  title={t(`tools.${cls}Means`)}
                >
                  <input
                    type="radio"
                    name={name}
                    value={cls}
                    checked={!review && tool.class === cls}
                    disabled={mutation.busy}
                    onChange={() => classify(cls)}
                  />
                  {t(modeKey(cls))}
                </label>
              ))}
            </div>
            <span className="hint">{t(`tools.${review ? "blocked" : tool.class}Means`)}</span>
          </div>
          <code className="tool-name">{tool.name}</code>
          {tool.description ? <p className="pre">{tool.description}</p> : null}
          <pre className="code-box">{JSON.stringify(tool.inputSchema, null, 2)}</pre>
        </div>
      ) : null}
      <ErrorText error={mutation.error} />
    </li>
  );
}

function HostsEditor({ id, hosts }: { readonly id: string; readonly hosts: readonly string[] }) {
  const t = useT();
  const mutation = useMutation();
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);

  const save = (next: readonly string[]) =>
    mutation.run(() => api().integrations.setAllowedHosts(id, next));
  const add = async () => {
    const host = draft.trim().toLowerCase();
    if (!host) return;
    if (!isHostPattern(host)) {
      setInvalid(t("hosts.invalid", { host }));
      return;
    }
    setInvalid(null);
    if (hosts.includes(host)) {
      setDraft("");
      return;
    }
    await save([...hosts, host]);
    setDraft("");
  };

  return (
    <Section title={t("hosts.title")} description={t("hosts.hint")}>
      <ul className="host-list">
        {hosts.map((host) => (
          <li key={host}>
            <code>{host}</code>
            <Button
              small
              variant="ghost"
              icon="x"
              aria-label={t("hosts.remove", { host })}
              disabled={mutation.busy}
              onClick={() => save(hosts.filter((h) => h !== host))}
            />
          </li>
        ))}
        {hosts.length === 0 ? <li className="muted">{t("hosts.none")}</li> : null}
      </ul>
      <form
        noValidate
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Field label={t("hosts.add")} error={invalid}>
          {(fid, d) => (
            <input
              id={fid}
              aria-describedby={d}
              aria-invalid={invalid ? true : undefined}
              className="input mono"
              placeholder="example.com, *.example.com"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          )}
        </Field>
        <button type="submit" className="btn btn-default" disabled={mutation.busy}>
          {t("hosts.addButton")}
        </button>
      </form>
      <ErrorText error={mutation.error} />
    </Section>
  );
}

/**
 * Asks before leaving a form with unsaved changes (Back, Escape, a tab), like
 * the automation editor. Returns the footer to show while asking.
 */
function useLeaveConfirm() {
  const t = useT();
  const nav = useNav();
  const dirty = useRef(false);
  const done = useRef(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const stayRef = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  useEffect(
    () =>
      nav.guard((leave) => {
        if (done.current || !dirty.current) return true;
        setLeaving(() => leave);
        return false;
      }),
    [nav],
  );
  useEffect(() => {
    if (leaving) stayRef.current?.focus();
  }, [leaving]);
  const footer = leaving ? (
    <div
      className="leave-confirm"
      role="alertdialog"
      aria-labelledby={labelId}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        setLeaving(null);
      }}
    >
      <span id={labelId}>{t("editor.unsaved")}</span>
      <span className="foot-spacer" />
      <button
        ref={stayRef}
        type="button"
        className="btn btn-default"
        onClick={() => setLeaving(null)}
      >
        {t("editor.keepEditing")}
      </button>
      <Button
        variant="danger"
        onClick={() => {
          done.current = true;
          const leave = leaving;
          setLeaving(null);
          leave();
        }}
      >
        {t("editor.leave")}
      </Button>
    </div>
  ) : undefined;
  return {
    footer,
    setDirty: (value: boolean) => {
      dirty.current = value;
    },
    /** Saved: leave without asking. */
    markDone: () => {
      done.current = true;
    },
  };
}

export function IntegrationNewScreen() {
  const t = useT();
  const nav = useNav();
  const guard = useLeaveConfirm();
  return (
    <Page title={t("integrations.addTitle")} onBack={nav.pop} footer={guard.footer}>
      <AddIntegration
        onDirtyChange={guard.setDirty}
        onDone={(id, connected) => {
          guard.markDone();
          nav.replace({ screen: "integration", id });
          // Connect and list tools right away; the detail screen updates live.
          if (!connected)
            api()
              .integrations.refresh(id)
              .catch(() => undefined);
        }}
      />
    </Page>
  );
}

/**
 * Pick a tool and sign in, or "Something else" for the manual form. `onDone`
 * gets the new id and whether it is already connected. Reused by onboarding.
 */
export function AddIntegration({
  onDone,
  onDirtyChange,
}: {
  readonly onDone: (id: string, connected: boolean) => void;
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
}) {
  const t = useT();
  const [choice, setChoice] = useState<CatalogEntry | "manual" | null>(null);
  const back = () => {
    onDirtyChange?.(false);
    setChoice(null);
  };
  if (choice === null) {
    return (
      <ConnectPicker
        onPick={setChoice}
        onManual={() => setChoice("manual")}
        onOpen={(id) => onDone(id, true)}
      />
    );
  }
  if (choice === "manual") {
    return (
      <div className="connect">
        <button type="button" className="link-btn connect-back" onClick={back}>
          <Icon name="back" size={12} />
          {t("connect.all")}
        </button>
        <IntegrationForm
          presets={["custom"]}
          onDirtyChange={onDirtyChange}
          onSaved={(id) => onDone(id, false)}
        />
      </div>
    );
  }
  return (
    <CatalogConnect
      key={choice.id}
      entry={choice}
      onBack={back}
      onConnected={(id) => onDone(id, true)}
      tokenForm={
        choice.auth === "github" ? (
          <IntegrationForm
            presets={["github", "github-docker"]}
            onDirtyChange={onDirtyChange}
            onSaved={(id) => onDone(id, false)}
          />
        ) : undefined
      }
    />
  );
}

export function IntegrationEditScreen({ id }: { readonly id: string }) {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["integrations"], () => api().integrations.list(), id);
  const view = q.data?.find((v) => v.integration.id === id);
  const guard = useLeaveConfirm();
  return (
    <Page
      title={
        view ? t("integrations.editTitle", { name: view.integration.name }) : t("integrations.edit")
      }
      onBack={nav.pop}
      footer={guard.footer}
    >
      <IntegrationEditor
        id={id}
        onDirtyChange={guard.setDirty}
        onSaved={() => {
          guard.markDone();
          nav.pop();
          api()
            .integrations.refresh(id)
            .catch(() => undefined);
        }}
      />
    </Page>
  );
}

/** The form for an integration that already exists, prefilled. Reused by onboarding. */
export function IntegrationEditor({
  id,
  onSaved,
  onDirtyChange,
}: {
  readonly id: string;
  readonly onSaved: (id: string) => void;
  readonly onDirtyChange?: (dirty: boolean) => void;
}) {
  const t = useT();
  // Read once: a live update must not reset what the user is typing.
  const q = useQuery([], () => api().integrations.list(), id);
  if (!q.data) return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  const view = q.data.find((v) => v.integration.id === id);
  if (!view) return <p className="muted">{t("integrations.missing")}</p>;
  return (
    <IntegrationForm
      key={id}
      initial={view.integration}
      onSaved={onSaved}
      onDirtyChange={onDirtyChange}
    />
  );
}

interface EnvRow {
  readonly key: number;
  name: string;
  value: string;
  /** A name saved earlier; its value stays in the keychain unless a new one is typed. */
  readonly stored?: boolean;
}

const storedRows = (names: readonly string[] | undefined): readonly EnvRow[] =>
  (names ?? []).map((name, i) => ({ key: i + 1, name, value: "", stored: true }));

type PresetChoice = IntegrationPreset["id"] | "custom";

const presetRow = (p: IntegrationPreset): readonly EnvRow[] => [
  { key: Date.now(), name: p.secret.name, value: "" },
];

/**
 * Add an integration, or edit one when `initial` is given: the id stays, and
 * empty secret values keep the stored ones. Reused by onboarding.
 *
 * Adding starts from a preset (GitHub) that only asks for a token; the
 * technical fields sit under Advanced. "Something else" shows them up front.
 */
export function IntegrationForm({
  onSaved,
  initial,
  onDirtyChange,
  presets,
}: {
  readonly onSaved: (id: string) => void;
  readonly initial?: Integration;
  /** The setups to offer when adding (the first is chosen); tiles show for more than one. */
  readonly presets?: readonly PresetChoice[];
  /** Called when the form starts or stops differing from how it opened. */
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
}) {
  const t = useT();
  const mutation = useMutation();
  const editing = initial !== undefined;
  const tr0 = initial?.transport;
  const choices: readonly PresetChoice[] = presets ?? [...PRESETS.map((p) => p.id), "custom"];
  const start = editing ? undefined : PRESETS.find((p) => p.id === choices[0]);
  const startTr = start?.transport;
  const [preset, setPreset] = useState<PresetChoice>(start?.id ?? "custom");
  const [token, setToken] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [type, setType] = useState<"stdio" | "http">(
    tr0 && tr0.type !== "claude-code" ? tr0.type : (startTr?.type ?? "stdio"),
  );
  const [id, setId] = useState(initial?.id ?? "");
  const [name, setName] = useState(initial?.name ?? start?.name ?? "");
  const [command, setCommand] = useState(
    tr0?.type === "stdio" ? tr0.command : startTr?.type === "stdio" ? startTr.command : "",
  );
  const [args, setArgs] = useState(
    tr0?.type === "stdio"
      ? tr0.args.join("\n")
      : startTr?.type === "stdio"
        ? startTr.args.join("\n")
        : "",
  );
  const [url, setUrl] = useState(
    tr0?.type === "http" ? tr0.url : startTr?.type === "http" ? startTr.url : "",
  );
  const [hosts, setHosts] = useState(
    (initial?.allowedLinkHosts ?? start?.allowedLinkHosts ?? []).join(", "),
  );
  const [env, setEnv] = useState<readonly EnvRow[]>(
    tr0?.type === "stdio"
      ? storedRows(tr0.secretEnv)
      : start && startTr?.type === "stdio"
        ? presetRow(start)
        : [],
  );
  const [headers, setHeaders] = useState<readonly EnvRow[]>(
    tr0?.type === "http"
      ? storedRows(tr0.secretHeaders)
      : start && startTr?.type === "http"
        ? presetRow(start)
        : [],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const typeName = useId();
  const presetName = useId();
  const chosen = PRESETS.find((p) => p.id === preset);

  const snapshot = JSON.stringify([
    preset,
    token,
    type,
    id,
    name,
    command,
    args,
    url,
    hosts,
    env,
    headers,
  ]);
  const opened = useRef(snapshot);
  const dirty = snapshot !== opened.current;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const choose = (choice: PresetChoice) => {
    const next = PRESETS.find((p) => p.id === choice);
    if (!name.trim() || name === chosen?.name) setName(next?.name ?? "");
    setPreset(choice);
    setToken("");
    setId("");
    setErrors({});
    mutation.setError(null);
    const tr = next?.transport;
    setType(tr?.type ?? "stdio");
    setUrl(tr?.type === "http" ? tr.url : "");
    setCommand(tr?.type === "stdio" ? tr.command : "");
    setArgs(tr?.type === "stdio" ? tr.args.join("\n") : "");
    setEnv(next && tr?.type === "stdio" ? presetRow(next) : []);
    setHeaders(next && tr?.type === "http" ? presetRow(next) : []);
    setHosts((next?.allowedLinkHosts ?? []).join(", "));
  };

  /** The preset's secret row, filled from the token field when one was typed. */
  const withToken = (rows: readonly EnvRow[]): readonly EnvRow[] => {
    if (!chosen || !token.trim()) return rows;
    const value = chosen.secret.prefix + token.trim();
    return rows.some((r) => r.name.trim() === chosen.secret.name)
      ? rows.map((r) => (r.name.trim() === chosen.secret.name ? { ...r, value } : r))
      : [...rows, { key: Date.now(), name: chosen.secret.name, value }];
  };

  const validate = () => {
    const errs: Record<string, string> = {};
    const finalId = id.trim() || slugFromName(name);
    if (!name.trim()) errs.name = t("form.required");
    if (!isSlug(finalId)) errs.id = t("integrationForm.idInvalid");
    if (type === "stdio" && !command.trim()) errs.command = t("form.required");
    if (type === "http" && !/^https?:\/\/\S+$/.test(url.trim()))
      errs.url = t("integrationForm.urlInvalid");
    const hostList = hosts
      .split(/[\s,]+/)
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    const badHost = hostList.find((h) => !isHostPattern(h));
    if (badHost) errs.hosts = t("hosts.invalid", { host: badHost });
    const envRows = (type === "stdio" ? withToken(env) : env).filter((r) => r.name.trim());
    const badEnv = envRows.find((r) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(r.name.trim()));
    if (badEnv) errs.env = t("integrationForm.envInvalid", { name: badEnv.name });
    const headerRows = (type === "http" ? withToken(headers) : headers).filter((r) =>
      r.name.trim(),
    );
    const badHeader = headerRows.find((r) => !/^[A-Za-z0-9-]+$/.test(r.name.trim()));
    if (type === "http" && badHeader)
      errs.headers = t("integrationForm.headerInvalid", { name: badHeader.name });
    if (chosen) {
      const rows = type === "http" ? headerRows : envRows;
      const secret = rows.find((r) => r.name.trim() === chosen.secret.name);
      if (!secret?.value.trim()) errs.token = t("form.required");
    }
    return { errs, finalId, hostList, envRows, headerRows };
  };

  // An error goes away as soon as its field is fixed; new ones wait for Save.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-checks when a field changes
  useEffect(() => {
    setErrors((prev) => {
      const shown = Object.keys(prev);
      if (shown.length === 0) return prev;
      const now = validate().errs;
      const kept = Object.fromEntries(shown.flatMap((k) => (now[k] ? [[k, now[k]]] : [])));
      return Object.keys(kept).length === shown.length ? prev : kept;
    });
  }, [type, id, name, command, url, hosts, env, headers, token, preset]);

  const submit = async () => {
    const { errs, finalId, hostList, envRows, headerRows } = validate();
    setErrors(errs);
    if (Object.keys(errs).length > 0) {
      // A problem in a field under Advanced opens it, so the error can be seen.
      const hidden = chosen ? ["id", "hosts", "command", "url", "env", "headers"] : ["id", "hosts"];
      if (hidden.some((k) => errs[k])) setAdvanced(true);
      // Bring the first problem into view (the form can be taller than the window).
      requestAnimationFrame(() => {
        const field = document.querySelector<HTMLElement>(
          ".integration-form .field-error",
        )?.parentElement;
        const control = field?.querySelector<HTMLElement>("input, textarea, select");
        control?.focus();
        field?.scrollIntoView({ block: "center" });
      });
      return;
    }

    const input: IntegrationInput = {
      id: finalId,
      name: name.trim(),
      transport:
        type === "stdio"
          ? {
              type: "stdio",
              command: command.trim(),
              args: args
                .split("\n")
                .map((a) => a.trim())
                .filter(Boolean),
              secretEnv: Object.fromEntries(envRows.map((r) => [r.name.trim(), r.value])),
            }
          : {
              type: "http",
              url: url.trim(),
              secretHeaders: Object.fromEntries(headerRows.map((r) => [r.name.trim(), r.value])),
              // The user's own OAuth client stays (its secret too) while the server does.
              ...(tr0?.type === "http" && tr0.oauthClient && tr0.url === url.trim()
                ? {
                    oauthClient: tr0.oauthClient.builtIn
                      ? { builtIn: true as const }
                      : { clientId: tr0.oauthClient.clientId, clientSecret: "" },
                  }
                : {}),
            },
      allowedLinkHosts: hostList,
      // Editing replaces the integration with this id; adding must not.
      ...(editing ? {} : { isNew: true }),
    };
    const result = await mutation.run(() => api().integrations.save(input));
    if (!result) return;
    if (result.ok) onSaved(finalId);
    else mutation.setError(result.error);
  };

  const keepHint = editing ? ` ${t("integrationForm.secretsKeepHint")}` : "";

  const connection = (
    <>
      <fieldset className="tiles">
        <legend>{t("integrationForm.type")}</legend>
        <label className="tile">
          <input
            type="radio"
            name={typeName}
            checked={type === "stdio"}
            onChange={() => setType("stdio")}
          />
          <span className="tile-title">{t("integrationForm.stdio")}</span>
          <span className="tile-body">{t("integrationForm.stdioHint")}</span>
        </label>
        <label className="tile">
          <input
            type="radio"
            name={typeName}
            checked={type === "http"}
            onChange={() => setType("http")}
          />
          <span className="tile-title">{t("integrationForm.http")}</span>
          <span className="tile-body">{t("integrationForm.httpHint")}</span>
        </label>
      </fieldset>

      {type === "stdio" ? (
        <>
          <Field
            label={t("integrationForm.command")}
            hint={t("integrationForm.commandHint")}
            error={errors.command ?? null}
          >
            {(fid, d) => (
              <input
                id={fid}
                aria-describedby={d}
                aria-invalid={errors.command ? true : undefined}
                className="input mono"
                value={command}
                placeholder="npx"
                spellCheck={false}
                onChange={(e) => setCommand(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("integrationForm.args")} hint={t("integrationForm.argsHint")}>
            {(fid, d) => (
              <textarea
                id={fid}
                aria-describedby={d}
                className="input mono"
                rows={3}
                value={args}
                spellCheck={false}
                onChange={(e) => setArgs(e.target.value)}
              />
            )}
          </Field>
          <SecretRows
            legend={t("integrationForm.secrets")}
            hint={`${t("integrationForm.secretsHint")}${keepHint}`}
            rows={env}
            onChange={setEnv}
            placeholder="API_TOKEN"
            labels={{
              name: "integrationForm.envName",
              value: "integrationForm.envValue",
              remove: "integrationForm.envRemove",
              add: "integrationForm.envAdd",
            }}
            error={errors.env}
          />
        </>
      ) : (
        <>
          <Field
            label={t("integrationForm.url")}
            hint={t("integrationForm.urlHint")}
            error={errors.url ?? null}
          >
            {(fid, d) => (
              <input
                id={fid}
                aria-describedby={d}
                aria-invalid={errors.url ? true : undefined}
                className="input mono"
                value={url}
                placeholder="https://mcp.example.com/mcp"
                spellCheck={false}
                onChange={(e) => setUrl(e.target.value)}
              />
            )}
          </Field>
          <SecretRows
            legend={t("integrationForm.headers")}
            hint={`${t("integrationForm.headersHint")}${keepHint}`}
            rows={headers}
            onChange={setHeaders}
            placeholder="Authorization"
            labels={{
              name: "integrationForm.headerName",
              value: "integrationForm.headerValue",
              remove: "integrationForm.headerRemove",
              add: "integrationForm.headerAdd",
            }}
            error={errors.headers}
          />
        </>
      )}
    </>
  );

  return (
    <form
      noValidate
      className="integration-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {editing || choices.length < 2 ? null : (
        <fieldset className="tiles">
          <legend>{t("integrationForm.preset")}</legend>
          {choices.map((choice) => (
            <label key={choice} className="tile" data-preset={choice}>
              <input
                type="radio"
                name={presetName}
                checked={preset === choice}
                onChange={() => choose(choice)}
              />
              <span className="tile-title">{t(`preset.${choice}.title`)}</span>
              <span className="tile-body">{t(`preset.${choice}.body`)}</span>
            </label>
          ))}
        </fieldset>
      )}

      <Field label={t("integrationForm.name")} error={errors.name ?? null}>
        {(fid, d) => (
          <input
            id={fid}
            aria-describedby={d}
            aria-invalid={errors.name ? true : undefined}
            className="input"
            value={name}
            placeholder="GitHub"
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>

      {chosen ? (
        <Field
          label={t("preset.github.token")}
          hint={t(
            chosen.id === "github-docker"
              ? "preset.github.tokenHintDocker"
              : "preset.github.tokenHint",
          )}
          error={errors.token ?? null}
        >
          {(fid, d) => (
            <input
              id={fid}
              aria-describedby={d}
              aria-invalid={errors.token ? true : undefined}
              className="input mono"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="github_pat_…"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          )}
        </Field>
      ) : (
        connection
      )}
      {chosen ? (
        <Disclosure className="token-help" summary={t("preset.github.tokenHow")}>
          <p className="hint">{t("preset.github.tokenSteps")}</p>
        </Disclosure>
      ) : null}

      <Disclosure
        className="advanced"
        summary={t("integrationForm.advanced")}
        open={advanced}
        onOpenChange={setAdvanced}
      >
        {chosen ? connection : null}
        <Field
          label={t("integrationForm.id")}
          hint={editing ? t("integrationForm.idFixed") : t("integrationForm.idHint")}
          error={errors.id ?? null}
        >
          {(fid, d) => (
            <input
              id={fid}
              aria-describedby={d}
              aria-invalid={errors.id ? true : undefined}
              className="input mono"
              value={id || slugFromName(name)}
              placeholder="github"
              readOnly={editing}
              onChange={(e) => setId(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("hosts.title")} hint={t("hosts.formHint")} error={errors.hosts ?? null}>
          {(fid, d) => (
            <input
              id={fid}
              aria-describedby={d}
              aria-invalid={errors.hosts ? true : undefined}
              className="input mono"
              value={hosts}
              placeholder="github.com, *.example.com"
              spellCheck={false}
              onChange={(e) => setHosts(e.target.value)}
            />
          )}
        </Field>
      </Disclosure>

      <ErrorText error={mutation.error} />
      <div className="form-footer">
        <button type="submit" className="btn btn-primary" disabled={mutation.busy}>
          {mutation.busy ? <span className="spinner" aria-hidden="true" /> : null}
          {editing ? t("integrationForm.saveChanges") : t("integrationForm.save")}
        </button>
      </div>
    </form>
  );
}

/** Secret environment variables or headers: names in the clear, values hidden. */
function SecretRows({
  legend,
  hint,
  rows,
  onChange,
  placeholder,
  labels,
  error,
}: {
  readonly legend: string;
  readonly hint: string;
  readonly rows: readonly EnvRow[];
  readonly onChange: (rows: readonly EnvRow[]) => void;
  readonly placeholder: string;
  readonly labels: {
    readonly name: MessageKey;
    readonly value: MessageKey;
    readonly remove: MessageKey;
    readonly add: MessageKey;
  };
  readonly error: string | undefined;
}) {
  const t = useT();
  const update = (key: number, change: Partial<EnvRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...change } : r)));
  return (
    <fieldset className="env-list">
      <legend>{legend}</legend>
      <p className="hint">{hint}</p>
      {rows.map((row, i) => (
        <div key={row.key} className="env-row">
          <input
            className="input mono"
            aria-label={t(labels.name, { n: i + 1 })}
            placeholder={placeholder}
            value={row.name}
            readOnly={row.stored}
            spellCheck={false}
            onChange={(e) => update(row.key, { name: e.target.value })}
          />
          <input
            className="input"
            type="password"
            autoComplete="off"
            aria-label={t(labels.value, { n: i + 1 })}
            placeholder={row.stored ? t("integrationForm.secretKept") : undefined}
            value={row.value}
            onChange={(e) => update(row.key, { value: e.target.value })}
          />
          <Button
            small
            variant="ghost"
            icon="x"
            aria-label={t(labels.remove, { n: i + 1 })}
            onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
          />
        </div>
      ))}
      <Button
        small
        icon="plus"
        onClick={() => onChange([...rows, { key: Date.now() + rows.length, name: "", value: "" }])}
      >
        {t(labels.add)}
      </Button>
      {error ? <span className="field-error">{error}</span> : null}
    </fieldset>
  );
}
