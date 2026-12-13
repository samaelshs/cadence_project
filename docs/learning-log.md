# Learning log

One entry per piece of work: what was built, and the concepts you'd need to understand it. The learning guide at v1.0 is written from this log.

---

## 2026-12-13 — Foundation: scaffold, domain model, prioritization engine

**Built**
- Next.js app scaffold (`create-next-app`: TypeScript, Tailwind, ESLint, App Router, `src/`).
- `src/domain/types.ts`: the whole domain as TypeScript types.
- `src/engine/`: time and capacity maths, earliest-deadline-first slack, pace lines, sibling lag, the dispatcher (scoring, filters, diversified drawer), "can't now", wait-time companions, filler pool.
- 22 unit tests (Vitest), one Postgres migration with row-level security, ADRs 0001–0002.

**Concepts to learn**
1. **Pure functions and functional core / imperative shell.** The engine never reads the clock or the database; callers pass `now` and the data. That's why it can be tested with fixed dates. Look up: "functional core, imperative shell".
2. **TypeScript structural types, union types and discriminated unions.** `CantNowReason` is a discriminated union on `kind`; `switch (reason.kind)` narrows the type in each branch.
3. **Date handling without timezone bugs.** Calendar dates are strings; arithmetic is done in UTC; `Intl.DateTimeFormat` with `timeZone: "Europe/Athens"` converts real instants to local time.
4. **Earliest Deadline First (EDF) and demand-bound feasibility.** From real-time scheduling: with one worker, all deadlines can be met if, for every deadline, total work due by then ≤ capacity until then. `computeSlack` is that test, reporting the leftover.
5. **Weighted scoring and explainability.** A linear score made of named terms is easy to explain and tune. Compare with learned rankers, which are opaque.
6. **Greedy diversification (MMR-style).** Choosing the drawer one item at a time, penalising tracks already chosen. Look up "Maximal Marginal Relevance".
7. **Unit testing with fixtures.** A small fake world (`engine.test.ts`) where every expected number can be worked out by hand.
8. **Postgres enums, arrays, JSONB and row-level security (RLS).** RLS policies (`user_id = auth.uid()`) are what make a public repo plus a shared database safe.

**Decisions:** ADR 0001 (stack), ADR 0002 (prioritization).

**Mistake worth remembering:** the first weights let a lagging medium-load study block beat heavy thesis work during the peak window. A test caught it, and the fix is recorded in ADR 0002. Tests that encode *intent* ("peak 1 is for heavy work") catch design bugs, not just code bugs.
