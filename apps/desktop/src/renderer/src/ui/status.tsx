import type { Action, ConnectionState, RunSummary } from "../../../shared/api.js";
import { useT } from "../locale.js";
import { Chip, Spinner, type Tone } from "./ui.js";

const ACTION_TONE: Record<Action["state"], Tone> = {
  proposed: "wait",
  approved: "busy",
  executing: "busy",
  done: "ok",
  failed: "fail",
  unknown: "fail",
  stale: "neutral",
  dismissed: "neutral",
};

export function ActionStateChip({
  state,
  trial = false,
}: {
  readonly state: Action["state"];
  /** A test run's proposal: it can never be sent. */
  readonly trial?: boolean;
}) {
  const t = useT();
  if (trial && state === "proposed") return <Chip tone="info">{t("action.state.trial")}</Chip>;
  return <Chip tone={ACTION_TONE[state]}>{t(`action.state.${state}`)}</Chip>;
}

const RUN_TONE: Record<RunSummary["status"], Tone> = {
  running: "busy",
  succeeded: "ok",
  failed: "fail",
  cancelled: "neutral",
};

export function RunStatusChip({ status }: { readonly status: RunSummary["status"] }) {
  const t = useT();
  return (
    <Chip tone={RUN_TONE[status]}>
      {status === "running" ? <Spinner /> : null}
      {t(`run.status.${status}`)}
    </Chip>
  );
}

/**
 * Whether an integration is connected. `plain` (the Apps list) says only
 * that; the detail screen also counts the tools.
 */
export function ConnectionChip({
  connection,
  checking = false,
  plain = false,
}: {
  readonly connection: ConnectionState;
  /** A check is running: says so instead of an old or unknown state. */
  readonly checking?: boolean;
  readonly plain?: boolean;
}) {
  const t = useT();
  if (checking && connection.state !== "connected") {
    return (
      <Chip>
        <Spinner />
        {t("integration.checking")}
      </Chip>
    );
  }
  switch (connection.state) {
    case "connected":
      return (
        <Chip tone="ok">
          {plain
            ? t("integration.connectedPlain")
            : t.plural("integration.connected", connection.toolCount)}
        </Chip>
      );
    case "needs-auth":
      return <Chip tone="wait">{t("integration.needsAuth")}</Chip>;
    case "error":
      return <Chip tone="fail">{t("integration.error")}</Chip>;
    case "unknown":
      return <Chip>{t("integration.unknown")}</Chip>;
  }
}
