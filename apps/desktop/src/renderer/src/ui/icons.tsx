/** Small line icons drawn on a 16px grid. Decorative: always paired with text or a label. */
const PATHS = {
  back: <path d="M10 3 5 8l5 5" />,
  chevron: <path d="m4 6 4 4 4-4" />,
  next: <path d="m6 4 4 4-4 4" />,
  settings: (
    <>
      <path d="M2.5 4.5h11M2.5 11.5h11" />
      <circle cx="6" cy="4.5" r="1.75" fill="var(--surface)" />
      <circle cx="10.5" cy="11.5" r="1.75" fill="var(--surface)" />
    </>
  ),
  plug: <path d="M6 1.5V5M10 1.5V5M4.5 5h7v2.5a3.5 3.5 0 0 1-7 0zM8 11v3.5" />,
  external: <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4" />,
  folder: (
    <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
  ),
  play: <path d="M5 3.2v9.6L12.5 8z" />,
  flask: (
    <path d="M6 1.8h4M7 2v4.2l-3.6 6A1.2 1.2 0 0 0 4.4 14h7.2a1.2 1.2 0 0 0 1-1.8L9 6.2V2M5 10h6" />
  ),
  check: <path d="m3 8.5 3 3 7-7" />,
  x: <path d="m4 4 8 8M12 4l-8 8" />,
  refresh: <path d="M13.2 8A5.2 5.2 0 1 1 11.6 4.3M13.2 2.2v2.6h-2.6" />,
  plus: <path d="M8 3v10M3 8h10" />,
  warning: <path d="M8 2.2 14.3 13H1.7zM8 6.3v3.2M8 11.2v.3" />,
  eye: (
    <>
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  trash: <path d="M2.5 4.5h11M6.3 4.5V2.8h3.4v1.7M4.2 4.5l.7 9h6.2l.7-9" />,
  history: (
    <>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M8 4.8V8l2.2 1.5" />
    </>
  ),
  pencil: <path d="m10.5 2.5 3 3L6 13H3v-3z" />,
  stop: <rect x="4" y="4" width="8" height="8" rx="1" />,
  key: (
    <>
      <circle cx="5" cy="10.5" r="2.8" />
      <path d="M7 8.5 13.5 2M11 4.5l1.8 1.8" />
    </>
  ),
  bird: (
    <path d="M2 10.5c2.2 0 3.6-.8 4.6-2.4C7.8 6 9 4 11.4 4c1.3 0 2.1.7 2.6 1.5l-1.5.5c.2 2.8-1.7 6-6 6.5-1.8.2-3.4-.4-4.5-2zM11.3 5.8h.1" />
  ),
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 14 }: { readonly name: IconName; readonly size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
