# ADR 0007 — Calendar: read-only iCal feeds that shrink capacity

**Date:** 2026-12-13 · **Status:** accepted

## Context

Capacity was a fixed number per weekday, adjusted by hand for class days (Mon/Fri 2 h instead of 4.5 h). In January, exams and revision change every week, and the plan's "spare hours" stop being honest. The classes are already in Google Calendar.

## Decision

1. **Read the calendar through its secret iCal address**, not Google sign-in. The server fetches the feed (`.ics`) hourly from the scheduled tick, plus on "Refresh now". No Google Cloud project, no unverified-app screen, and no 7-day token expiry (Google's rule for apps in testing mode). Read-only is all capacity needs.
2. **The address is a credential**: it's stored in `calendar_feeds` (own rows only, row-level security), never in the synced state document, and only `https://calendar.google.com/calendar/ical/…​.ics` is accepted, so the server can't be made to fetch anything else. Redirects are refused, there's a timeout and a size limit.
3. **The server parses the next 90 days** (`ical.js`: weekly repeats, cancelled and moved sessions, time zones) and stores the events in the state with a `setCalendar` action, **only if they changed**, so hourly checks cause no sync traffic. If any feed fails, the previous events are kept.
4. **Capacity model**: a day keeps the share of its base hours that matches the free share of its **focus windows** (those allowing heavy or medium work). Each stretch of events gets **travel time before and after** (default 20 min, a setting: 40 on rainy days, 0 for online). Back-to-back events merge into one trip. **Manual overrides always win.** All-day events are shown but never counted. A 6-hour class day comes out at about 2 h on a 4.5 h base, close to the hand-set value.
5. **The engine is unchanged**: `effectiveCapacity` only adds per-date overrides, and the app, slack, pacing and server reminders all use it.
6. Reminders: no "window starts" nudge during an event; water nudges arrive silently.

## Consequences

- With a calendar connected, the weekday template should describe a **free** day (Mon/Fri back to 4.5), or classes count twice.
- Up to an hour of delay for calendar changes (or tap "Refresh now").
- Rainy days need the travel setting changed by hand.
- Writing to the calendar (focus blocks, deadlines) would need Google sign-in (OAuth): later, if wanted.

## Alternatives considered

- **Google sign-in (OAuth) with the Calendar API**: two-way and more precise (busy/free, declined events), but needs a Google Cloud project, verification or a warning screen, and careful refresh-token storage.
- **Subtract busy hours 1:1**: a 6-hour class day would have negative capacity; the proportional model matches the hand-set numbers better.
