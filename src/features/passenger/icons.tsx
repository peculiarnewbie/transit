import type { JSX } from "solid-js";

type IconName =
  | "back"
  | "bus"
  | "chevronDown"
  | "chevronRight"
  | "close"
  | "history"
  | "info"
  | "landmark"
  | "locate"
  | "mapPin"
  | "area"
  | "swap"
  | "tap"
  | "walk";

// Factories, not shared nodes: Solid JSX creates real DOM nodes that cannot be reused.
const paths: Record<IconName, () => JSX.Element> = {
  back: () => <path d="M15 5l-7 7 7 7" />,
  bus: () => (
    <>
      <rect x="5" y="3.5" width="14" height="14" rx="3" />
      <path d="M5 11h14M8 17.5V20M16 17.5V20" />
      <circle cx="8.5" cy="14.2" r="0.6" fill="currentColor" />
      <circle cx="15.5" cy="14.2" r="0.6" fill="currentColor" />
    </>
  ),
  chevronDown: () => <path d="M6 9l6 6 6-6" />,
  chevronRight: () => <path d="M9 6l6 6-6 6" />,
  close: () => <path d="M6 6l12 12M18 6L6 18" />,
  history: () => (
    <>
      <path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" />
      <path d="M4 4v4.5h4.5M12 8v4.5l3 2" />
    </>
  ),
  info: () => (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.5v.5" />
    </>
  ),
  landmark: () => (
    <>
      <path d="M4 20h16M6 20v-8M10 20v-8M14 20v-8M18 20v-8M3.5 9.5L12 4l8.5 5.5z" />
    </>
  ),
  locate: () => (
    <>
      <circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="7" />
      <path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5" />
    </>
  ),
  mapPin: () => (
    <>
      <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  area: () => (
    <>
      <path d="M4 6.5l5-2.5 6 2.5 5-2.5v13.5l-5 2.5-6-2.5-5 2.5z" />
      <path d="M9 4v13.5M15 6.5V20" />
    </>
  ),
  swap: () => <path d="M8 4v15M4.5 7.5L8 4l3.5 3.5M16 20V5M12.5 16.5L16 20l3.5-3.5" />,
  tap: () => (
    <>
      <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
    </>
  ),
  walk: () => (
    <>
      <circle cx="13" cy="4.5" r="1.8" fill="currentColor" stroke="none" />
      <path d="M10.5 21l2-6.5 2.5 2.5v4M8 12.5l2-4.5 3.5-1 2.5 3.5 2.5 1M12.5 14.5L13.5 9" />
    </>
  ),
};

export function Icon(props: { readonly name: IconName; readonly size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={props.size ?? 20}
      height={props.size ?? 20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
      style={{ "flex-shrink": 0 }}
    >
      {paths[props.name]()}
    </svg>
  );
}
