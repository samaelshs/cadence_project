# ADR 0012 — Medication, separate from the checklist

**Date:** 2026-12-14 · **Status:** accepted; partly superseded by [ADR 0021](0021-summary-card.md) (point 3 now applies only to medication marked "must be taken on time"; point 5: weekly doses are announced on the summary card)

## Context

Medication lived in the daily checklist as ordinary routines. A routine nudges once, 15 minutes after its time, and only records *that* it was ticked. For a dose that isn't enough: a missed dose matters, a double dose matters too, and some doses are weekly (an injection) or optional (a supplement taken when remembered).

## Decision

1. **A `Medication`** has a name, an optional dose and time, weekdays (every day if omitted), an optional flag, how often to repeat (default 60 min) and for how long (default 6 h), notes, and the day tracking started. It's app-owned: added and edited in the app, never in the seed, so changing a dose doesn't need a deploy.
2. **A dose log** keeps *when* each dose was taken (`doseLog[date][id] = instant`). Marking a dose taken twice keeps the first time, so a double tap or a replay changes nothing, and "did I already take it?" has an answer.
3. **Reminders repeat until taken.** At the time, then every `repeatMinutes`, urgent from the second one, until `untilMinutes` after the time. Doses at the same time come as one notification, and a newer one replaces the older (same tag). Medication reminders go first in a tick, so the per-tick limit can't drop them. Quiet windows still apply.
4. **"Taken" on the notification.** The reminder carries a signed, expiring token (same HMAC scheme as the water buttons, with its own purpose prefix), and the server applies `setDoses` through the usual `reduce` and `rev` check.
5. **Weekly doses** (one weekday only) are announced at 19:00 the evening before.
6. **Optional** medication is listed and logged, never reminded and never counted as missed.
7. **Last 7 days** per required medication: taken, missed, or not scheduled. Days before tracking started are "not tracked", never "missed".

## Consequences

- Medication still listed as checklist routines in the seed should be removed there, or it shows twice.
- Adherence isn't in the Reports view yet; the panel's 7-day strip covers it for now.
- This is a reminder tool, not medical advice: what and when is set by the user.
