# Xenith Client Hunt Portal

Check-in + submission portal for Client Hunt (XENITH 2.0, IIT Patna). Next.js 15 + Postgres, Xenith "Frozen Code" theme, runs on one laptop at the venue.

## Production (Vercel + Supabase)

For the live event the app runs on **Vercel** (Next.js 15), the database on **Supabase** (Transaction pooler for Vercel, Session pooler for
the local mail worker), logos in **Supabase Storage**, and rate limiting + the mail queue on Postgres (no Redis). Custom domains on Cloudflare work
in DNS-only or proxied mode.

* Step by step: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
* Every environment variable: [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) (examples: `.env.vercel.example`, `.env.worker.example`)
* Checks: `npm run typecheck`, `npm test`, `npm run test:e2e` (needs Postgres, `npm run build` first), `npm run check:env`, `bash tests/db/run-db-load.sh`, `npm run loadtest`
* The local Docker setup below keeps working unchanged (local database, `./uploads` folder).

## Flow

1. **Admin** imports `data.csv` from the old registration portal → every team gets a code (`CH-XXXX`) and a one-time QR; the leader is emailed both.
2. **Gate** scans the QR (`/gate`). The screen lists the team's members, all ticked; the volunteer unticks anyone who did not come (for example 3 of 4 turn up) and taps CHECK IN. That first check-in is final; any later scan shows ALREADY USED. Who was present is saved (`members.attended`), shown in the admin table ("3 of 4 present") and written to the activity log. The login email still goes to the team leader.
3. On check-in a **cron worker** generates a password, stores only its bcrypt hash and emails it to the leader.
4. Teams log in at `/login` with **team code + any member's email + password**. Their dashboard shows a countdown, then a button to the **problem statement PDF** once the owner's release time passes.
5. The **projector** (`/projector`, admin login) changes screen by itself from three times the **owner** sets (see below).
6. When the submission window opens, `/submit` accepts a **website/GitHub link** + a **logo** (image upload *or* a Google Drive link, checked on submit).
7. Everything that happens is written to the **activity log** (Admin > ACTIVITY LOG).

## Setup

```bash
npm install
cp .env.example .env        # fill in SMTP and passwords (the site address is detected automatically)
docker compose up -d        # Postgres on localhost:5433 (or point DATABASE_URL at any Postgres 13+)
npm run db:init             # creates tables (safe to re-run)
npm run build
npm start                   # terminal 1: web app on :3000
npm run worker              # terminal 2: mail/password cron worker  (keep it running!)
```

Staff: open `/staff` and sign in with a personal username and password. The first owner account comes from `OWNER_USERNAME` / `OWNER_PASSWORD` in `.env` (created by `npm run db:init`). The owner then adds everyone else under **/admin > USERS**; each account gets a password the owner chooses, or a generated one that is shown once.

## Roles

| Role | Can do |
|---|---|
| **Owner** | Everything, including creating/disabling accounts and resetting passwords, and **all event times, the problem-statement link and the projector screen** |
| **Admin** | Everything except account management and changing times (import, teams, projector, check-in, all scoring, all submissions, activity log). Admins can *see* the schedule, not change it |
| **Desk** | Check-in scanning only (`/gate`) |
| **Web evaluator** | Marks **Web out of 25** only; sees each team's project link, not the logo |
| **Graphics evaluator** | Marks **Graphics out of 15** only; sees each team's logo, not the project link |

**Demonstration out of 10** can be scored only by admin (and owner). Total = 10 + 25 + 15 = **50**. Half points are allowed; limits are enforced in the API and the database. Evaluators score blind: they see only their own category, never other marks or totals. The last active owner can't be demoted or disabled; changing a role, disabling an account or resetting a password signs that person out immediately. Everyone can change their own password at `/account`.

**Upgrading from the shared-password version:** the old `ADMIN_PASSWORD` / `GATE_PASSWORD` / `JUDGE_PASSWORD` are no longer used. Add `OWNER_USERNAME` and `OWNER_PASSWORD` to `.env`, run `npm run db:init` (adds `staff_users` and `scores`, and moves old demonstration marks into `scores`), rebuild and restart, then sign in as the owner and create the other accounts.

## Evaluation and projector

- `/evaluate` (evaluators, admin, owner): lists checked-in teams and a mark box per category the signed-in role may score. Web and graphics marks need the team to have submitted. Marks appear in the admin team table and the submissions CSV (`demo_marks_out_of_10`, `web_marks_out_of_25`, `graphics_marks_out_of_15`, `total_out_of_50`). Saving again overwrites; clearing the box removes the mark.
- `/projector` (admin login) shows one of four screens, chosen **automatically by the server clock** from the owner's three times (Admin > SCHEDULE & PROBLEM, all IST):

  | Screen | Shown | What it has |
  |---|---|---|
  | 1. **Pre-event** | until the *problem statement release* time | "PROBLEM STATEMENT WILL BE RELEASED IN hh:mm:ss" |
  | 2. **Problem statement** | release time until the *submission window opens* | QR that opens the owner's PDF link (and the link in text) + "SUBMISSION WINDOW OPENS IN hh:mm:ss" |
  | 3. **Submission window** | opening time until the *portal closes* | QR to `/submit` + live leaderboard + "PORTAL WILL CLOSE IN hh:mm:ss" |
  | 4. **Portal closed** | after the close time | "PORTAL CLOSED" + the final leaderboard |

  The screen flips at the exact second (the browser re-computes from the server-synced clock every half second). The leaderboard shows **SUBMITTED + time** or **NOT SUBMITTED**, ordered by each team's *first* submission time; it auto-scrolls when it doesn't fit; marks are never shown. The owner can also **pin** a screen (rehearsal, or showing something early) and set it back to AUTO.
- **Problem statement:** the owner pastes a **link to the PDF** (no more typing the brief). The projector QR opens that link directly, and teams only get the link on their dashboard after the release time (the page itself doesn't contain it before then). Use a short link: a shorter URL makes a simpler QR that scans better from across a room. Only `http(s)` links are accepted.
- **Times are owner-only.** An admin gets *403* if they try to change them. The three times must be in order (release <= opens < closes).
- The submit QR opens `/submit`; logged-out teams are sent to login and brought straight back.

## Activity log

Admin > **EXPORT CHECKED-IN MEMBERS** downloads one CSV row per member of every checked-in team (name, email, phone, leader/member, PRESENT / ABSENT, plus the team's code, name, semester, check-in time, size and leader details). **EXPORT ATTENDEES ONLY** keeps just the people who walked in at the gate. Admin > **FINAL LEADERBOARD** ranks teams by total marks out of 50 (only teams with all three categories marked are ranked; ties share a rank and are flagged; unfinished teams are listed below, unranked) and **EXPORT LEADERBOARD CSV** downloads it. Admin and owner only. In **EDIT** on a team that has checked in, each member has a PRESENT / ABSENT button; people you add there default to PRESENT. Changes show in the exports immediately.

Admin > **ACTIVITY LOG** (admins and owner can read it; nobody can edit it; **EXPORT CSV** downloads it). Each line has the time (IST), who, what, details and the IP. It records: staff and team logins (including failed attempts and why), logouts, password changes, gate check-ins (OK / already used / invalid), CSV imports, resent mails, every change to the times, the PDF link or the pinned screen (old value -> new value), **phase changes by the clock** (problem released, window opened, portal closed), submissions saved or rejected, scores saved or cleared, and staff accounts created or changed. Passwords and tokens are never written to it. Phase changes are logged by the worker (`npm run worker`) and by any open projector, so keep the worker running.

Before the event: log in as the **owner**, open **SCHEDULE & PROBLEM**, set the three times and paste the PDF link, then open `/projector` and use the pin buttons to rehearse each screen (set it back to AUTO afterwards).

## Venue checklist

- **Clock:** the portal opens by the *laptop's* clock. Enable automatic time sync and check it before the event.
- **Camera scanning needs HTTPS** (browsers block cameras on plain `http://` LAN addresses, except `localhost`). Options: scan on the laptop itself at `http://localhost:3000/gate`; use a USB barcode scanner (the manual box is auto-focused); or put HTTPS in front (Caddy `tls internal`, or a Cloudflare tunnel).
- **Site address is automatic.** Every URL the portal shows (projector QR and text, admin panel, CSV logo links, the login link in emails) is the address you opened the portal on: a LAN IP, a domain, or an HTTPS tunnel. If you open it as `localhost`, it shows the laptop's network address instead, since `localhost` is useless to anyone else. Emails use the last address an organiser used on the projector, admin panel or gate. Open the projector from the address you want teams to use. Only set `PUBLIC_URL` to force a fixed address (origin only, no path).
- **Network:** teams must be able to reach that address; the laptop needs internet for sending mail and for checking GitHub/Drive links.
- **Mail:** failures retry 5× with growing delay. Admin → Teams shows MAIL FAILED with the error; "RESEND QR" / "NEW PASSWORD" re-queue.
- Run `npm run test` (unit) and `npm run test:e2e` (needs Postgres + built app + free ports 3000/2525) after configuring.

## Rules worth knowing

- QR token is random (192 bits); the one-time rule is enforced by a single atomic DB update, so simultaneous scans can't both succeed.
- Re-sending credentials generates a **new** password and invalidates the old one.
- Project link: https only, public hosts only (private/internal addresses refused). 404/410/5xx → rejected. If the check can't be completed (timeout, GitHub rate limit, bot protection) it is accepted and flagged **LINK UNVERIFIED** in the admin panel.
- Drive logo: must be a single image file shared as "Anyone with the link"; the portal downloads the first bytes anonymously and verifies it's PNG/JPG/GIF/WebP. If Drive can't be reached the team is asked to retry or upload instead.
- Logo uploads: PNG/JPG/GIF/WebP only (checked by file contents, not name), ≤ 4 MB (Vercel's request limit), SVG refused. Teams may re-submit until the close time.
- The 3D world (`src/components/VoxelScene.tsx`) is Three.js with block textures drawn in code (no Minecraft assets). It's skipped on `/gate` and `/admin`, pauses when the tab is hidden, honours *reduced motion*, and falls back to the plain gradient if WebGL is unavailable.
- Theme colours/fonts are tokens at the top of `src/app/globals.css` — swap in the official Xenith palette there.
