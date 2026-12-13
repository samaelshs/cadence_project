# Setup: Supabase, Vercel and the phone

About 20 minutes, once. Nothing here needs a credit card.

## 1. Supabase project

1. [supabase.com/dashboard](https://supabase.com/dashboard) → **New project**. Name: `cadence`. Region: **Central EU (Frankfurt)**. Save the database password in your password manager (the app doesn't need it).
2. **SQL Editor** → New query → paste the whole of [`supabase/migrations/0001_app_state.sql`](../supabase/migrations/0001_app_state.sql) → **Run**. Expect "Success. No rows returned".
3. **Authentication → Emails → Templates → Magic Link**: add the one-time code to the message body, e.g. a line `Your Cadence code: {{ .Token }}` above the link. (The installed app signs in with this code; links open in the browser instead.)
4. **Project Settings → API keys**: copy the **Project URL** and the **Publishable key** (`sb_publishable_…`). Never use the `secret` / `service_role` key in the app.

## 2. Local `.env.local`

In the project folder, copy `.env.example` to `.env.local` and paste the two values:

```
NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxx
```

`.env.local` is git-ignored. Restart `npm run dev`.

## 3. First sign-in: on the laptop

Sign in **on the laptop first**: that's where `seed/personal.json` lives, so your real data is uploaded to your account. (A device showing example data never uploads it.)

Then, in Supabase, **Authentication → Sign In / Providers → "Allow new users to sign up": off**. Your account keeps working; nobody else can create one on your deployment.

## 4. Vercel

1. [vercel.com/new](https://vercel.com/new) → import `cadence_project` from GitHub.
2. **Environment Variables**: add the same two `NEXT_PUBLIC_…` values.
3. Deploy. Production deploys from `main`; other branches get preview URLs.
4. In Supabase, **Authentication → URL Configuration**: set **Site URL** to the Vercel URL and add it plus `http://localhost:3000` under Redirect URLs.

## 5. Phone (Android, Chrome)

Open the Vercel URL → menu ⋮ → **Install app** (or "Add to home screen"). Open Cadence from the home screen, sign in with the emailed code. Your data downloads from the account.
