import { useT } from "../locale.js";
import { Icon, type IconName } from "./icons.js";

const STEPS: readonly { readonly key: "connect" | "schedule" | "approve"; icon: IconName }[] = [
  { key: "connect", icon: "plug" },
  { key: "schedule", icon: "clock" },
  { key: "approve", icon: "check" },
];

/** The three steps of Cronbird in plain words: shown on first run and in empty screens. */
export function HowItWorks({ compact = false }: { readonly compact?: boolean }) {
  const t = useT();
  return (
    <section className={compact ? "how is-compact" : "how"} aria-label={t("how.title")}>
      {compact ? <h3 className="how-title">{t("how.title")}</h3> : null}
      <ol className="how-steps">
        {STEPS.map(({ key, icon }, i) => (
          <li key={key} className="how-step">
            <span className="how-icon" aria-hidden="true">
              <Icon name={icon} />
            </span>
            <span className="how-text">
              <span className="how-step-title">
                {i + 1}. {t(`how.${key}.title`)}
              </span>
              <span className="how-step-body">{t(`how.${key}.body`)}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
