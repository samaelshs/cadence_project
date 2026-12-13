# ADR 0005 — Editing tasks in the app: the app owns what it touches

**Date:** 2026-12-13 · **Status:** accepted

## Context

Until now, tasks came only from `seed/personal.json` on the laptop. A seed change was merged into the state, with the seed as the source of truth: seed fields overwrote the state, and items missing from the seed were removed. With editing on the phone, that rule would silently undo phone edits the next time the laptop opened the app with its seed.

## Decision

1. **Ownership per item.** Every obligation or step id created, edited or deleted in the app goes into `state.edited`. A seed merge then leaves it exactly as the app has it: an edited item keeps the app's version, an item created in the app is kept, and an item deleted in the app is not brought back.
2. **Items the app never touched still follow the seed**, so bulk changes in `personal.json` keep working.
3. **Edits are "set" actions carrying the whole item** (`upsertObligation`, `upsertStep`, `deleteStep`), so replaying one after a sync conflict gives the same result. New ids are made in the UI and carried by the action, so every device creates the same item.
4. **Validation is a pure function** shared by the form (to show errors) and the reducer (to reject bad input), so a broken item can't enter the state even through a replayed action.
5. **Obligations are not deleted**: their status is set to `dropped`, which keeps their logged hours. Steps can be deleted; steps waiting on them are unblocked. The running step can't be deleted.

## Consequences

- Once you have edited an item in the app, changing it in `personal.json` has no effect. That's intended: the app is now the place to edit.
- Tracks, routines, fillers, resources and settings are still seed-only (later).

## Alternatives considered

- **Seed as one-time import** (ignore the seed once the account has data): simplest, but bulk editing in JSON stays useful while the in-app editor is young.
- **Field-level merge** (seed wins for fields the app didn't change): more precise, much harder to explain and test.
