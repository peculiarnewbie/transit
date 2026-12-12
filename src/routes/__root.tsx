import { HeadContent, Outlet, Scripts, createRootRoute } from "@tanstack/solid-router";
import { onMount } from "solid-js";
import { HydrationScript } from "solid-js/web";

import styleCss from "../styles.css?url";

export const rootHead = () => ({
  meta: [
    { name: "viewport", content: "width=device-width, initial-scale=1" },
    { name: "color-scheme", content: "light" },
    { name: "theme-color", content: "#ffffff" },
    { name: "description", content: "Plan bus and rail trips in Jakarta." },
  ],
  links: [
    { rel: "icon", type: "image/svg+xml", href: "/transit.svg" },
    { rel: "stylesheet", href: styleCss },
    // StyleX serves collected rules from a virtual stylesheet in development only.
    ...(import.meta.env.DEV ? [{ rel: "stylesheet", href: "/virtual:stylex.css" }] : []),
  ],
});

export const Route = createRootRoute({
  head: rootHead,
  shellComponent: RootComponent,
});

function RootComponent() {
  onMount(() => {
    if (import.meta.env.DEV) void import("virtual:stylex:runtime");
  });
  return (
    <html lang="en">
      <head>
        <HydrationScript />
        <HeadContent />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  );
}
