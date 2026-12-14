import { Show, Suspense, createSignal, lazy, onMount } from "solid-js";
import * as stylex from "@stylexjs/stylex";

import type { RouteMapCanvasProps } from "./RouteMapCanvas.js";

const LazyRouteMapCanvas = lazy(() => import("./RouteMapCanvas.js"));

export type PassengerMapViewProps = Omit<RouteMapCanvasProps, "onReady" | "onFailure">;

/** Lazy MapLibre boundary: route guidance never waits for, or depends on, the map. */
export default function PassengerMapView(props: PassengerMapViewProps) {
  const [mounted, setMounted] = createSignal(false);
  const [status, setStatus] = createSignal<"loading" | "ready" | "failed">("loading");
  onMount(() => setMounted(true));

  return (
    <section aria-label="Peta" {...stylex.props(styles.frame)}>
      <Show when={mounted()}>
        <Suspense>
          <LazyRouteMapCanvas
            {...props}
            onReady={() => setStatus("ready")}
            onFailure={() => setStatus("failed")}
          />
        </Suspense>
      </Show>
      <Show when={status() !== "ready"}>
        <div
          role="status"
          {...stylex.props(styles.placeholder, status() === "failed" && styles.failed)}
        >
          {status() === "failed"
            ? "Peta tidak dapat dimuat. Panduan rute tetap bisa dipakai."
            : "Memuat peta…"}
        </div>
      </Show>
    </section>
  );
}

const styles = stylex.create({
  frame: {
    backgroundColor: "#eef0f2",
    height: "100%",
    inset: 0,
    overflow: "hidden",
    position: "absolute",
    width: "100%",
  },
  placeholder: {
    backgroundColor: "rgba(255, 255, 255, 0.92)",
    borderRadius: "999px",
    boxShadow: "0 1px 4px rgba(16, 24, 40, 0.16)",
    color: "#5b6773",
    fontSize: "0.8125rem",
    left: "50%",
    padding: "0.4rem 0.8rem",
    position: "absolute",
    top: "50%",
    transform: "translate(-50%, -50%)",
    whiteSpace: "nowrap",
  },
  failed: { whiteSpace: "normal", maxWidth: "80vw", textAlign: "center", borderRadius: "0.75rem" },
});
