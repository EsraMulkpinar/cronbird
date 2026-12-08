import { useEffect, useState } from "react";
import type { HandoffResult, HandoffTargetId } from "../../../shared/api.js";
import { api, useMutation, useQuery } from "../data.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import {
  Button,
  ErrorText,
  Field,
  LeaveConfirm,
  LoadError,
  Loading,
  Page,
  useLeaveGuard,
} from "../ui/ui.js";

/**
 * Hand an inbox item to a coding agent. The user sees and can edit the exact
 * prompt; the agent works in a new git worktree and nothing is pushed.
 */
export function HandoffScreen({ itemId }: { readonly itemId: string }) {
  const t = useT();
  const nav = useNav();
  const q = useQuery([], () => api().handoff.draft(itemId), itemId);
  const mutation = useMutation();
  const [target, setTarget] = useState<HandoffTargetId>("copy");
  const [repoPath, setRepoPath] = useState("");
  const [prompt, setPrompt] = useState("");
  const [result, setResult] = useState<HandoffResult | null>(null);
  // An edited prompt is not lost by a stray Back or Escape.
  const guard = useLeaveGuard(q.data !== undefined && prompt !== q.data.prompt);

  useEffect(() => {
    if (!q.data) return;
    setPrompt(q.data.prompt);
    setRepoPath(q.data.repoPath ?? "");
    const first = q.data.targets.find((x) => x.available && x.id !== "copy");
    setTarget(first?.id ?? "copy");
  }, [q.data]);

  if (!q.data) {
    return (
      <Page title={t("handoff.title")} onBack={nav.pop}>
        {q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />}
      </Page>
    );
  }

  const needsRepo = target !== "copy";
  const start = () =>
    mutation.run(async () => {
      setResult(null);
      const r = await api().handoff.start({ itemId, target, repoPath, prompt });
      setResult(r);
      if (r.ok) guard.done();
    });

  return (
    <Page
      title={t("handoff.title")}
      onBack={nav.pop}
      footer={
        guard.leaving ? (
          <LeaveConfirm onStay={guard.stay} onLeave={guard.leave} />
        ) : (
          <Button
            variant="primary"
            busy={mutation.busy}
            disabled={!prompt.trim() || (needsRepo && !repoPath.trim())}
            onClick={start}
          >
            {target === "copy" ? t("handoff.copy") : t("handoff.start")}
          </Button>
        )
      }
    >
      <h3 className="item-title">{q.data.title}</h3>
      <p className="lead">{t("handoff.intro")}</p>

      <fieldset className="choice-list">
        <legend className="field-label">{t("handoff.target")}</legend>
        {q.data.targets.map((x) => (
          <label key={x.id} className={x.available ? "choice" : "choice is-disabled"}>
            <input
              type="radio"
              name="handoff-target"
              value={x.id}
              checked={target === x.id}
              disabled={!x.available}
              onChange={() => setTarget(x.id)}
            />
            <span>
              {t(`handoff.target.${x.id}`)}
              {!x.available ? <span className="muted"> — {t("handoff.notFound")}</span> : null}
            </span>
          </label>
        ))}
      </fieldset>

      {needsRepo ? (
        <Field label={t("handoff.repo")} hint={t("handoff.repoHint")}>
          {(id, describedBy) => (
            <div className="handoff-repo">
              <input
                id={id}
                aria-describedby={describedBy}
                className="input mono"
                value={repoPath}
                placeholder="/path/to/repository"
                onChange={(e) => setRepoPath(e.target.value)}
              />
              <Button
                icon="folder"
                onClick={() =>
                  mutation.run(async () => {
                    const chosen = await api().handoff.chooseFolder();
                    if (chosen) setRepoPath(chosen);
                  })
                }
              >
                {t("handoff.choose")}
              </Button>
            </div>
          )}
        </Field>
      ) : null}

      <Field label={t("handoff.prompt")} hint={t("handoff.promptHint")}>
        {(id, describedBy) => (
          <textarea
            id={id}
            aria-describedby={describedBy}
            className="input mono"
            rows={12}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        )}
      </Field>

      <ErrorText error={mutation.error} />
      {result ? (
        result.ok ? (
          <p className="notice" role="status">
            {target === "copy" ? t("handoff.copied") : t("handoff.started")}
            {result.message && target !== "copy" ? (
              <span className="mono"> {result.message}</span>
            ) : null}
          </p>
        ) : (
          <ErrorText error={result.error} />
        )
      ) : null}
    </Page>
  );
}
