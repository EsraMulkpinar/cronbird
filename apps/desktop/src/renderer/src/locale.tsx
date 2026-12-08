import { createContext, type ReactNode, useContext, useEffect, useMemo } from "react";
import type { Language } from "../../shared/api.js";
import { resolveLocale, type Translator, translator } from "./i18n.js";

const LocaleContext = createContext<Translator>(translator("en"));

export function LocaleProvider({
  language,
  children,
}: {
  readonly language: Language;
  readonly children: ReactNode;
}) {
  const locale = resolveLocale(language, navigator.languages);
  const t = useMemo(() => translator(locale), [locale]);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return <LocaleContext value={t}>{children}</LocaleContext>;
}

export function useT(): Translator {
  return useContext(LocaleContext);
}
