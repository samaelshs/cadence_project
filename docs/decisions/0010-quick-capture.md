# ADR 0010 — Quick capture: Claude Haiku proposes, the user confirms

**Date:** 2026-12-13 · **Status:** accepted

## Context

Adding things through the edit forms is slow, especially on the phone, and a thought that isn't captured right away is often lost. The user wants to type or say a note and have Cadence file it, and to ask "what now, and why?". Cost should stay around a few euros a month even with heavy use.

## Decision

1. **Claude Haiku 5.5 through the Claude API**, called from a server route (`/api/capture`), so the API key never reaches the browser. About $0.001 per request (≈4K tokens in, ≈1K out); low effort, since this is extraction, not deep reasoning. The model is one constant (`CAPTURE_MODEL`), so switching to Sonnet later is a one-line change.
2. **Claude proposes, the user confirms.** The answer is JSON in a format described in the system prompt: a short reply plus a list of changes of known kinds (new obligation with first step, step, deadline, water, doctor, book/move/cancel appointment, prep, note). Cadence checks the JSON with a zod schema, change by change, and drops malformed ones (saying so). The app turns each change into ordinary actions and runs them through the same validators as the forms (`toProposals`); anything that fails is shown but can't be ticked. Nothing is applied until "Apply". Proposals are checked again against the current state at apply time.
3. **Compact context, built in the browser.** `captureContext` writes a plain-text view of the state (now, window, current suggestion and reasons, tracks, obligations with slack, open steps, doctors, appointments, the next 7 days of calendar) with ids. Calendar titles and notes are marked as data, and the system prompt says never to follow instructions in them; confirmation is the real safeguard.
4. **Who and how much.** Only signed-in accounts whose email is in `CAPTURE_ALLOWED_EMAILS` can call it (anyone can create an account with an email address, so sign-in alone isn't enough). Spending is recorded per user and month in `ai_usage` and capture stops at `CAPTURE_MONTHLY_CAP_USD`; an Anthropic Console spend limit is the second line. The box shows this month's spend.
5. **Short threads for follow-ups.** When Claude asks a question, the next note is sent with the earlier notes and answers (up to 4, checked on the server), so "Friday 12:00" is understood as the answer; the latest answer carries the full set of changes. Apply, Discard or "start over" ends the thread. Each note in a thread is a separate request, so a three-step exchange costs three.
6. **Dictation**: the browser's speech recognition where available (Chrome, Android), plus the keyboard's own voice input everywhere. The mic is a toggle: tap to start, tap again when done. Browsers end recognition after a pause, so it restarts until tapped off.
7. **The box is called Verse** (2026-12-16). Claude says whether its reply waits for an answer (`ask`); while it does, the thread stays open until Close, Apply or Discard. A reply that answers and asks nothing closes with OK.
8. **Checklist items** (`add_checklist_item`, today only or every day) and untimed reminders (`add_todo` with no time: Verse never asks for one).

Structured outputs (the API constraining the answer to the schema) were tried first and rejected by the API: ten change kinds compile to a grammar that's "too large". Describing the format in the prompt and validating locally avoids that limit, and the confirm step catches whatever slips through.

## Consequences

- Needs an Anthropic API account and key, separate from the Claude subscription.
- Waiting-on items and gap tasks can't be added this way yet: they're still seed-owned (a seed merge would drop app-created ones).
- Haiku can misread a note; the confirm step turns that into one tap of "Discard". If it happens often, switch the model constant.

## Alternatives considered

- **A Cadence connector (MCP) for the Claude apps**: uses the subscription instead of the API, but needs OAuth on Cadence's side for the phone app. Later, once these actions have proven themselves here.
- **Letting Claude apply changes directly (tool loop)**: fewer taps, but a misread would change the plan silently.
- **Larger models by default**: 15–40× the cost for a task Haiku handles; kept as an option.
