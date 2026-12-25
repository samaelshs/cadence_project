# ADR 0009 — Appointments: check offered slots in Cadence, one tap into Google Calendar

**Date:** 2026-12-13 · **Status:** accepted; partly superseded by [ADR 0021](0021-summary-card.md) (the evening-before reminder in point 5 is now in the 20:00 evening check)

## Context

Doctors offer a date and time over the phone or in person; checking it means looking at the calendar, the energy plan and upcoming deadlines by hand. Several doctors repeat every few weeks, each with its own prep ("bring bloodwork results") and notes. Calendar sync (ADR 0007) is read-only.

## Decision

1. **Doctor profiles** (`doctors` in the state): name, what for, place, usual length, travel each way, standing prep. Archived rather than deleted, so past appointments keep their doctor.
2. **Slot check** (`checkSlot`, pure): for an offered start time it reports clashes with calendar events and other Cadence appointments (travel included), the energy windows it falls in, sleep, the day's plan capacity before and after, deadlines that day or the next, and timed routines (e.g. medication) you'd be out for. Verdict: *clash* (conflict or sleep), *fits, at a cost* (½ h+ of focus capacity or a timed routine), else *free*. Nearby deadlines are listed but don't change the verdict: they belong to the day, not to the slot. Several offered slots are compared side by side.
3. **Booking writes to Cadence; Google Calendar gets one tap.** The "Add to Google Calendar" button opens Google's documented event-template link (`calendar.google.com/calendar/render?action=TEMPLATE…`) with title, time (UTC), place, prep and notes filled in; the user taps Save. No OAuth, no Google Cloud project, no stored tokens.
4. **Counted once.** Planned appointments count as busy time in capacity and "busy now" immediately. When the same event later arrives through the calendar feed, the busy spans merge, so it isn't counted twice; the slot check skips feed events that start within 10 minutes of a Cadence appointment.
5. **Reminders**: the evening before at 19:00 (time, when to leave, open prep, notes) and an urgent "leave at HH:MM" from 30 minutes before leaving.
6. **After the visit**: a planned appointment that has ended asks "how did it go?" (went / went and book the next / didn't happen) with a notes field, for things like measurements.

## Consequences

- Moving or cancelling an appointment that's already in Google Calendar needs one manual change there; the app says so.
- Appointment details live in the synced state like everything else; the public example seed has none.

## Alternatives considered

- **Google Calendar API with OAuth (write access)**: silent creation and updates, but needs a Cloud project, consent screen, token storage and refresh: a lot of setup and risk for saving one tap.
- **A separate .ics feed from Cadence that Google subscribes to**: Google refreshes subscribed feeds only every several hours, so a new appointment would show up late.
