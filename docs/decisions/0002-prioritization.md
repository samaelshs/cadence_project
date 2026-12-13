# ADR 0002 — Deterministic, explainable prioritization

**Date:** 2026-12-13 · **Status:** accepted

## Context

The person using Cadence works best with explicit rules and visible reasoning. A ranking that can't be explained isn't trusted, and a ranking that isn't trusted isn't followed. The main failure modes it must handle are: distant deadlines feeling unreal, parallel workstreams silently dropping out of view, and big tasks stalling at the start.

## Decision

Ranking is a **weighted sum of named factors**, computed by pure functions. Every suggestion carries its list of reasons with points.

**Hard filters** (a step is never suggested if any applies): done, blocked by an unfinished step, needs a resource that is down, snoozed, load not allowed in the current energy window, longer than the time available, heavier than the current load ceiling.

**Scored factors** (each roughly 0–3, times a weight in `WEIGHTS`):

| Factor | What it measures |
|---|---|
| `urgency` | Earliest-deadline-first slack: `3·e^(−slackDays/7)`, or 3 if over capacity; scaled by deadline kind |
| `behindPace` | Hours behind the capacity-weighted pace line |
| `siblingLag` | Percentage points behind the sibling group's average |
| `neglect` | Days since the track was touched vs. its weekly quota |
| `windowFit` | Load class is the window's preferred load |
| `continuity` | Step already in progress (has a breadcrumb) |
| `unblocks` | Number of open steps waiting on this one |

**Slack is computed earliest-deadline-first over all obligations together.** For each deadline, slack = capacity from today to that date − remaining work of everything due on or before it. This is the standard feasibility test for one worker with deadlines: if every slack is ≥ 0, some order meets them all. It stops two obligations from both claiming the same free hours.

**The drawer is diversified.** Each extra pick from the same track is multiplied by 0.6, so the backups span different tracks and loads.

**AI is an assistant, not the authority.** Claude (v0.3) will help break tasks down and run reviews, but the ranking itself stays deterministic.

## Tuning note

The first test run showed sibling lag (max 1.2 points) beating window fit (0.6), so a medium study block outranked heavy thesis work in the middle of the peak window. Sibling lag is meant to pick *which sibling* goes next, not to override the energy model. Weights changed to `windowFit 1.0`, `siblingLag 0.5`, lag scaling `×5`. The test "suggests heavy work in peak 1" pins this behaviour.

## Consequences

- Weights are guesses until real usage data exists. "Can't now" answers and overrides are logged so they can be tuned.
- Explanations come for free: the same numbers that rank a step describe why.
