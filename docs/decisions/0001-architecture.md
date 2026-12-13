# ADR 0001 — Architecture and stack

**Date:** 2026-12-13 · **Status:** accepted

## Context

Cadence must run on an Android phone, an Android tablet and a Windows laptop, send reminders that actually reach me, and be usable within about a week. It is also a public portfolio project, built by one person with an AI pair, with a learning guide written afterwards.

## Decision

1. **One web app, installed as a PWA** (Next.js + React + TypeScript), rather than separate native apps. On Android, a PWA installs to the home screen, works offline and receives Web Push notifications. One codebase covers every device.
2. **Supabase** for Postgres, authentication and scheduled jobs. Row-level security keeps personal data private even though the code is public. The free tier is enough for one user.
3. **Vercel** for hosting: zero-config for Next.js, free for personal use.
4. **A pure engine.** All prioritization logic lives in `src/engine` as plain functions with no I/O: data in, ranking and reasons out. That makes it testable without a database, reusable from a server job or an MCP server, and easy to explain.
5. **ntfy** as a second push channel for high-priority alerts, because it can be configured to break through Do Not Disturb on Android.

## Consequences

- No native-only features in v0.1 (e.g. detecting which app is in the foreground). The Android hyperfocus guard (v0.4) will need a small companion such as Tasker or a native helper.
- Text primary keys plus `user_id` assume a single user; if Cadence ever becomes multi-user, keys move to `(user_id, id)` or UUIDs.
- Supabase and Vercel are external services; the engine has no dependency on them, so either can be swapped (e.g. for Azure) without touching the logic.

## Alternatives considered

- **Native Android app (Kotlin):** better system integration, but phone-only and slower to build.
- **A Claude artifact with built-in storage:** fastest to start, but weak phone notifications and tied to one platform.
- **Azure (Static Web Apps + Functions + Postgres):** familiar from the thesis, but more setup for the same result. Kept as a fallback.
