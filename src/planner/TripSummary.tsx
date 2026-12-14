import { Show } from "solid-js";
import BusFront from "lucide-solid/icons/bus-front";
import TrainFront from "lucide-solid/icons/train-front";
import type { Line } from "./model.js";
import { badge, isRail, routeColor, serviceTitle, type Translate } from "./display.js";

export function ServiceBadge(props: { ride: Line; short?: boolean }) {
  return (
    <span class="service" title={props.ride.name} style={{ background: routeColor(props.ride) }}>
      <Show when={isRail(props.ride.mode)} fallback={<BusFront size={15} strokeWidth={2.25} />}>
        <TrainFront size={15} strokeWidth={2.25} />
      </Show>
      {props.short ? badge(props.ride) : serviceTitle(props.ride)}
    </span>
  );
}
export function Duration(props: { minutes: number; t: Translate }) {
  return (
    <span class="duration">
      <Show when={props.minutes >= 60}>
        {Math.floor(props.minutes / 60)}
        <small>{props.t("hr", "jam")}</small>{" "}
      </Show>
      <Show when={props.minutes % 60 || !props.minutes}>
        {props.minutes % 60}
        <small>{props.t("min", "mnt")}</small>
      </Show>
    </span>
  );
}
