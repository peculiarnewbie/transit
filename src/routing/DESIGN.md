# Routing core design

The engine uses a deterministic, time-dependent multi-label search over the
canonical ordered route patterns. A label records the current stop, arrival
time, walking, boardings, boarded route sequence, and ordered legs. Expanding a
label scans only patterns serving that stop, finds the next valid scheduled or
frequency-based departure, and creates labels at downstream stops. Explicit
snapshot transfers form walking edges; parent-station aliases currently permit
zero-cost movement between sibling platforms.

This is a bounded multi-label search: the boarding count is the round, and
`maximumTransfers` bounds it. Labels are compared per stop, first boarded route,
required-line progress, and preference cost, using arrival, walking, and boardings.
Each bucket retains at most eight labels and search is capped at 50,000 expansions.
The best complete journey is retained for each boarded route sequence, including
its egress cost. Search can stop when every remaining arrival time exceeds the
worst retained result's full score. Results are score-ranked and limited; this is
not a guarantee of a complete Pareto frontier. See [the audit](../../docs/routing-audit.md)
for the remaining station, frequency, and search-budget limitations.

Scheduled trips use their service-day seconds directly, including values after
24:00. Scheduled trips with frequency windows reuse their validated stop-time
offsets and calculate the next run arithmetically without enumerating every
departure. `FrequencyOnly` and `TopologyOnly` services are not timed because the
canonical variants contain no inter-stop travel durations; routing them would
require invented arrival times.

Locked transit legs are validated against route, pattern, trip, calendar, stop
order, and exact scheduled/frequency timing. Only the unlocked prefix and suffix
are searched, and the locked legs are copied unchanged into the result.
