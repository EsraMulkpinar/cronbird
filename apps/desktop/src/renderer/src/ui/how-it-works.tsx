import { useT } from "../locale.js";
import { Icon, type IconName } from "./icons.js";

const STEPS: readonly { readonly key: "connect" | "schedule" | "approve"; icon: IconName }[] = [
  { key: "connect", icon: "plug" },
  { key: "schedule", icon: "clock" },
  { key: "approve", icon: "check" },
];

/** The three steps of Cronbird, one short line each. Shown on the welcome step. */
export function HowItWorks() {
  const t = useT();
  return (
    <ol className="how" aria-label={t("how.title")}>
      {STEPS.map(({ key, icon }) => (
        <li key={key} className="how-step">
          <span className="how-icon" aria-hidden="true">
            <Icon name={icon} size={20} />
          </span>
          <span className="how-step-title">{t(`how.${key}.title`)}</span>
          <span className="how-step-body">{t(`how.${key}.body`)}</span>
        </li>
      ))}
    </ol>
  );
}
