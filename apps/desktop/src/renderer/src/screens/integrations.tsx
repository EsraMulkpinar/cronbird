import { useEffect, useId, useState } from "react";
import type { IntegrationInput, IntegrationView, ToolClass } from "../../../shared/api.js";
import { api, useMutation, useQuery } from "../data.js";
import { cx, isHostPattern, isSlug, slugFromName } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { ConnectionChip } from "../ui/status.js";
import {
  Button,
  Chip,
  Disclosure,
  EmptyState,
  ErrorText,
  Field,
  InlineConfirm,
  LoadError,
  Loading,
  Page,
  Section,
} from "../ui/ui.js";

type Integration = IntegrationView["integration"];
type Tool = Integration["tools"][number];

const needsReview = (tool: Tool) => tool.reviewedHash !== tool.hash;

export function IntegrationsScreen() {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["integrations", "automations"], () => api().integrations.list());
  return (
    <Page
      title={t("integrations.title")}
      lead={t("lead.integrations")}
      wide
      actions={
        <Button
          variant="primary"
          icon="plus"
          onClick={() => nav.push({ screen: "integration-new" })}
        >
          {t("integrations.add")}
        </Button>
      }
    >
      {!q.data ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : q.data.length === 0 ? (
        <EmptyState title={t("integrations.empty.title")} body={t("integrations.empty.body")} />
      ) : (
        <ul className="list">
          {q.data.map((view) => {
            const review = view.integration.tools.filter(needsReview).length;
            return (
              <li key={view.integration.id} className="row is-plain">
                <button
                  type="button"
                  className="row-main"
                  onClick={() => nav.push({ screen: "integration", id: view.integration.id })}
                >
                  <span className="row-title">{view.integration.name}</span>
                  <span className="row-sub">
                    <span className="row-source is-command mono">{transportSummary(view)}</span>
                    {view.usedBy.length > 0 ? (
                      <span className="row-line">
                        {t("integrations.usedBy", { names: view.usedBy.join(", ") })}
                      </span>
                    ) : null}
                  </span>
                </button>
                <div className="row-end">
                  {review > 0 ? (
                    <Chip tone="wait">{t.plural("integrations.toReview", review)}</Chip>
                  ) : null}
                  <ConnectionChip connection={view.connection} />
                  <Icon name="next" />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}

function transportSummary(view: IntegrationView): string {
  const tr = view.integration.transport;
  return tr.type === "http" ? tr.url : [tr.command, ...tr.args].join(" ");
}

export function IntegrationScreen({ id }: { readonly id: string }) {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["integrations", "automations"], () => api().integrations.list(), id);
  const ops = useMutation();
  const remove = useMutation();
  const view = q.data?.find((v) => v.integration.id === id);

  return (
    <Page
      title={view?.integration.name ?? id}
      sub={
        view ? (
          <span className="mono" title={transportSummary(view)}>
            {transportSummary(view)}
          </span>
        ) : undefined
      }
      onBack={nav.pop}
      actions={
        view ? (
          <>
            <Button
              variant="ghost"
              icon="pencil"
              onClick={() => nav.push({ screen: "integration-edit", id })}
            >
              {t("integrations.edit")}
            </Button>
            <Button
              icon="refresh"
              busy={ops.busy}
              onClick={() => ops.run(() => api().integrations.refresh(id))}
            >
              {t("integrations.refresh")}
            </Button>
            {view.connection.state === "needs-auth" ? (
              <Button
                variant="primary"
                icon="key"
                busy={ops.busy}
                onClick={() => ops.run(() => api().integrations.authorize(id))}
              >
                {t("integrations.authorize")}
              </Button>
            ) : null}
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
            <ConnectionChip connection={view.connection} />
            {view.usedBy.length > 0 ? (
              <span className="hint">
                {t("integrations.usedBy", { names: view.usedBy.join(", ") })}
              </span>
            ) : null}
          </div>
          {view.integration.transport.type === "http" &&
          (view.integration.transport.secretHeaders?.length ?? 0) > 0 ? (
            <p className="hint">
              {t("integrations.secretHeaders", {
                names: (view.integration.transport.secretHeaders ?? []).join(", "),
              })}
            </p>
          ) : null}
          {view.connection.state === "error" ? <ErrorText error={view.connection.error} /> : null}
          <ErrorText error={ops.error} />

          <ToolTable view={view} />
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
        </>
      )}
    </Page>
  );
}

/** The read / write / blocked table. Reused by onboarding. */
export function ToolTable({ view }: { readonly view: IntegrationView }) {
  const t = useT();
  const tools = view.integration.tools;
  return (
    <Section title={t("tools.title")}>
      <div className="class-legend box-row">
        <p>
          <Chip tone="info">{t("tools.class.read")}</Chip> {t("tools.readMeans")}
        </p>
        <p>
          <Chip tone="wait">{t("tools.class.write")}</Chip> {t("tools.writeMeans")}
        </p>
        <p>
          <Chip>{t("tools.class.blocked")}</Chip> {t("tools.blockedMeans")}
        </p>
      </div>
      {tools.length === 0 ? (
        <p className="muted">{t("tools.none")}</p>
      ) : (
        <ul className="tool-table">
          {tools.map((tool) => (
            <ToolRow key={tool.name} integrationId={view.integration.id} tool={tool} />
          ))}
        </ul>
      )}
    </Section>
  );
}

const CLASSES: readonly ToolClass[] = ["read", "write", "blocked"];

function ToolRow({ integrationId, tool }: { readonly integrationId: string; readonly tool: Tool }) {
  const t = useT();
  const mutation = useMutation();
  const name = useId();
  const review = needsReview(tool);
  const classify = (cls: ToolClass) =>
    mutation.run(() => api().integrations.classify(integrationId, tool.name, cls));

  return (
    <li className={cx("tool-row", review && "needs-review")}>
      <div className="tool-info">
        <div className="tool-name-line">
          <code className="tool-name">{tool.name}</code>
          {review ? (
            <Chip tone="wait">
              {tool.reviewedHash === null ? t("tools.new") : t("tools.changed")}
            </Chip>
          ) : null}
        </div>
        {tool.description ? <p className="hint pre">{tool.description}</p> : null}
        <Disclosure summary={t("tools.schema")}>
          <pre className="code-box">{JSON.stringify(tool.inputSchema, null, 2)}</pre>
        </Disclosure>
        {review && tool.reviewedHash !== null ? (
          <p className="hint">{t("tools.reviewHint")}</p>
        ) : null}
      </div>
      <div className="tool-class">
        <div
          className="segmented"
          role="radiogroup"
          aria-label={t("tools.classFor", { tool: tool.name })}
        >
          {CLASSES.map((cls) => (
            <label key={cls} className={cx("segment", tool.class === cls && "is-on", `seg-${cls}`)}>
              <input
                type="radio"
                name={name}
                value={cls}
                checked={tool.class === cls}
                disabled={mutation.busy}
                onChange={() => classify(cls)}
              />
              {t(`tools.class.${cls}`)}
            </label>
          ))}
        </div>
        {review && tool.reviewedHash !== null ? (
          <Button small busy={mutation.busy} onClick={() => classify(tool.class)}>
            {t("tools.keep", { cls: t(`tools.class.${tool.class}`) })}
          </Button>
        ) : null}
        <ErrorText error={mutation.error} />
      </div>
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

export function IntegrationNewScreen() {
  const t = useT();
  const nav = useNav();
  return (
    <Page title={t("integrations.addTitle")} onBack={nav.pop}>
      <IntegrationForm
        onSaved={(id) => {
          nav.replace({ screen: "integration", id });
          // Connect and list tools right away; the detail screen updates live.
          api()
            .integrations.refresh(id)
            .catch(() => undefined);
        }}
      />
    </Page>
  );
}

export function IntegrationEditScreen({ id }: { readonly id: string }) {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["integrations"], () => api().integrations.list(), id);
  const view = q.data?.find((v) => v.integration.id === id);
  return (
    <Page
      title={
        view ? t("integrations.editTitle", { name: view.integration.name }) : t("integrations.edit")
      }
      onBack={nav.pop}
    >
      <IntegrationEditor
        id={id}
        onSaved={() => {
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
}: {
  readonly id: string;
  readonly onSaved: (id: string) => void;
}) {
  const t = useT();
  // Read once: a live update must not reset what the user is typing.
  const q = useQuery([], () => api().integrations.list(), id);
  if (!q.data) return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  const view = q.data.find((v) => v.integration.id === id);
  if (!view) return <p className="muted">{t("integrations.missing")}</p>;
  return <IntegrationForm key={id} initial={view.integration} onSaved={onSaved} />;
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

/**
 * Add an integration, or edit one when `initial` is given: the id stays, and
 * empty secret values keep the stored ones. Reused by onboarding.
 */
export function IntegrationForm({
  onSaved,
  initial,
}: {
  readonly onSaved: (id: string) => void;
  readonly initial?: Integration;
}) {
  const t = useT();
  const mutation = useMutation();
  const editing = initial !== undefined;
  const tr0 = initial?.transport;
  const [type, setType] = useState<"stdio" | "http">(tr0?.type ?? "stdio");
  const [id, setId] = useState(initial?.id ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [command, setCommand] = useState(tr0?.type === "stdio" ? tr0.command : "");
  const [args, setArgs] = useState(tr0?.type === "stdio" ? tr0.args.join("\n") : "");
  const [url, setUrl] = useState(tr0?.type === "http" ? tr0.url : "");
  const [hosts, setHosts] = useState(initial?.allowedLinkHosts.join(", ") ?? "");
  const [env, setEnv] = useState<readonly EnvRow[]>(
    storedRows(tr0?.type === "stdio" ? tr0.secretEnv : undefined),
  );
  const [headers, setHeaders] = useState<readonly EnvRow[]>(
    storedRows(tr0?.type === "http" ? tr0.secretHeaders : undefined),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const typeName = useId();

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
    const envRows = env.filter((r) => r.name.trim());
    const badEnv = envRows.find((r) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(r.name.trim()));
    if (badEnv) errs.env = t("integrationForm.envInvalid", { name: badEnv.name });
    const headerRows = headers.filter((r) => r.name.trim());
    const badHeader = headerRows.find((r) => !/^[A-Za-z0-9-]+$/.test(r.name.trim()));
    if (type === "http" && badHeader)
      errs.headers = t("integrationForm.headerInvalid", { name: badHeader.name });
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
  }, [type, id, name, command, url, hosts, env, headers]);

  const submit = async () => {
    const { errs, finalId, hostList, envRows, headerRows } = validate();
    setErrors(errs);
    if (Object.keys(errs).length > 0) {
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

  return (
    <form
      noValidate
      className="integration-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid2">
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
      </div>

      <fieldset className="choice-list horizontal">
        <legend>{t("integrationForm.type")}</legend>
        <label className="choice">
          <input
            type="radio"
            name={typeName}
            checked={type === "stdio"}
            onChange={() => setType("stdio")}
          />
          <span className="choice-text">
            <span>{t("integrationForm.stdio")}</span>
            <span className="hint">{t("integrationForm.stdioHint")}</span>
          </span>
        </label>
        <label className="choice">
          <input
            type="radio"
            name={typeName}
            checked={type === "http"}
            onChange={() => setType("http")}
          />
          <span className="choice-text">
            <span>{t("integrationForm.http")}</span>
            <span className="hint">{t("integrationForm.httpHint")}</span>
          </span>
        </label>
      </fieldset>

      {type === "stdio" ? (
        <>
          <Field label={t("integrationForm.command")} error={errors.command ?? null}>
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
          <fieldset className="env-list">
            <legend>{t("integrationForm.secrets")}</legend>
            <p className="hint">
              {t("integrationForm.secretsHint")}
              {editing ? ` ${t("integrationForm.secretsKeepHint")}` : ""}
            </p>
            {env.map((row, i) => (
              <div key={row.key} className="env-row">
                <input
                  className="input mono"
                  aria-label={t("integrationForm.envName", { n: i + 1 })}
                  placeholder="API_TOKEN"
                  value={row.name}
                  readOnly={row.stored}
                  spellCheck={false}
                  onChange={(e) =>
                    setEnv(env.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))
                  }
                />
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  aria-label={t("integrationForm.envValue", { n: i + 1 })}
                  placeholder={row.stored ? t("integrationForm.secretKept") : undefined}
                  value={row.value}
                  onChange={(e) =>
                    setEnv(
                      env.map((r) => (r.key === row.key ? { ...r, value: e.target.value } : r)),
                    )
                  }
                />
                <Button
                  small
                  variant="ghost"
                  icon="x"
                  aria-label={t("integrationForm.envRemove", { n: i + 1 })}
                  onClick={() => setEnv(env.filter((r) => r.key !== row.key))}
                />
              </div>
            ))}
            <Button
              small
              icon="plus"
              onClick={() =>
                setEnv([...env, { key: Date.now() + env.length, name: "", value: "" }])
              }
            >
              {t("integrationForm.envAdd")}
            </Button>
            {errors.env ? <span className="field-error">{errors.env}</span> : null}
          </fieldset>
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
          <fieldset className="env-list">
            <legend>{t("integrationForm.headers")}</legend>
            <p className="hint">
              {t("integrationForm.headersHint")}
              {editing ? ` ${t("integrationForm.secretsKeepHint")}` : ""}
            </p>
            {headers.map((row, i) => (
              <div key={row.key} className="env-row">
                <input
                  className="input mono"
                  aria-label={t("integrationForm.headerName", { n: i + 1 })}
                  placeholder="Authorization"
                  value={row.name}
                  readOnly={row.stored}
                  spellCheck={false}
                  onChange={(e) =>
                    setHeaders(
                      headers.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)),
                    )
                  }
                />
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  aria-label={t("integrationForm.headerValue", { n: i + 1 })}
                  placeholder={row.stored ? t("integrationForm.secretKept") : undefined}
                  value={row.value}
                  onChange={(e) =>
                    setHeaders(
                      headers.map((r) => (r.key === row.key ? { ...r, value: e.target.value } : r)),
                    )
                  }
                />
                <Button
                  small
                  variant="ghost"
                  icon="x"
                  aria-label={t("integrationForm.headerRemove", { n: i + 1 })}
                  onClick={() => setHeaders(headers.filter((r) => r.key !== row.key))}
                />
              </div>
            ))}
            <Button
              small
              icon="plus"
              onClick={() =>
                setHeaders([...headers, { key: Date.now() + headers.length, name: "", value: "" }])
              }
            >
              {t("integrationForm.headerAdd")}
            </Button>
            {errors.headers ? <span className="field-error">{errors.headers}</span> : null}
          </fieldset>
        </>
      )}

      <Field label={t("hosts.title")} hint={t("hosts.hint")} error={errors.hosts ?? null}>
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
