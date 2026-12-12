import { createFileRoute } from "@tanstack/solid-router";

import Planner from "../planner/Planner.js";

export const Route = createFileRoute("/")({
  component: Home,
  head: () => ({
    meta: [
      { title: "Transit — Jakarta trip planner" },
      {
        name: "description",
        content:
          "Find routes on TransJakarta, MRT, LRT and KRL with adjustable walking and transfer limits.",
      },
    ],
  }),
});

function Home() {
  return <Planner />;
}
