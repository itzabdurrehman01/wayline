# Put Wayline online

You get one link for your CV. `https://<your-name>.up.railway.app` opens the staff website, and `/app` on the same address opens the patient app. Both show a sample hospital with invented, simulated staff. Nobody can log in as them. Patients make their own accounts, and you are the administrator.

This uses two free services: **Neon** for the database and **Railway** for the app.

## 1. Put the code on GitHub

Create an empty repository at <https://github.com/new> (no README), then in this folder:

    git remote add origin https://github.com/<you>/<repository>.git
    git push -u origin main

Open the repository's **Actions** tab. The three jobs should turn green.

## 2. Create the database

1. Sign up at <https://neon.com> and create a project. Pick the region closest to you.
2. Press **Connect**, turn **Connection pooling off**, and copy the connection string. The address must not contain `-pooler`.

Treat that string like a password. Never put it in Git.

## 3. Create the app

1. Sign up at <https://railway.com> with your GitHub account. The trial needs no card.
2. Choose **New** and pick your repository. Railway builds the `Dockerfile` and copies most settings from `render.yaml`. The first start fails, because the database is still missing.
3. Open the service's **Variables** and add:
   - `DATABASE_URL`: the string from Neon
   - `HOSPITAL_TZ`: your time zone, such as `Asia/Karachi` or `Europe/London`. Tokens restart at midnight there.
   - `ADMIN_EMAIL` = your own email address. If the hospital has no administrator, this address becomes it. Log in at `/portal/admin` through Clerk with the same address
   - If they aren't listed already: `DEMO_MODE` = `true`, and `JWT_SECRET` = a long random string
4. In **Settings**, choose the region closest to your database, and turn on **Wait for CI** so only tested code goes live.
5. Press **Deploy**. If the service has no public address, create one under **Settings > Networking**.

The first start creates the tables and the sample hospital.

**Render** also works: choose **New > Blueprint** and pick your repository. It may ask for a card, even for the free plan.

## 4. Check it

- Open `/api/health`. It should show `{"ok":true}`.
- Open the site on your computer and `/app` on your phone. Join Dr. Sana Malik on the phone, enter as Reception on the computer, check yourself in, and call patients until it's your turn.

From now on, every push to `main` goes live. With **Wait for CI** on, that happens only after the tests pass.

## Before you share the link

- **Watch the allowance.** Railway's trial lasts 30 days or $5 of usage. After that, its free plan includes $5 a month, and the site stops if that runs out. Check **Usage** now and then.
- **The first visit can be slow.** On the free plan the site sleeps after 5 to 10 quiet minutes. Open the link before an interview.
- **Add a short screen recording** to the README, so people see it work even while it's waking.
- **Queue names are public.** Any visitor can add a walk-in and others will see that name until midnight.

## Running it for a real hospital

Not with the free setup, and not before a privacy and security review for your country. At a minimum:

- Start with a new, empty database, and set `DEMO_MODE` to `false`. With `true`, the staff are simulated and nothing is really sent.
- Set `ADMIN_EMAIL`, or create the first administrator with `npm run create-admin -- "Full Name" name@example.com` in `server/`, with `DATABASE_URL` and `JWT_SECRET` set.
- Set `SMTP_URL` and `MAIL_FROM`, or password resets and appointment emails with calendar files won't arrive.
- To offer text messages, set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM`, plus `PHONE_COUNTRY` (92 for Pakistan) so local numbers work. Twilio charges for each text, and Urdu texts cost more because fewer letters fit in one. On hosts other than Railway, set `PUBLIC_URL` so links in texts work. Texts are never sent while `DEMO_MODE` is on.
- For online payment, video relays, phone alerts and Clerk's production keys, follow [docs/SERVICES.md](docs/SERVICES.md).
- To log in through Clerk, create your own application at [dashboard.clerk.com](https://dashboard.clerk.com), choose email as the way to sign in, and require it to be verified. Put `CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` in the server's settings, never in the code, and set `PUBLIC_URL`. Staff also need a Wayline account with the same email: `npm run create-admin` makes the first one, and that person adds the rest. In the public demo, Clerk makes patient accounts only.
- To connect bedside monitors, set `MONITOR_KEY` and have your gateway send readings with it. The engine learned from simulated patients, so it must not guide real care.
- Have a fluent speaker check the Urdu in `server/src/messages.ts`, `web/src/urdu.ts` `mobile/src/lib/language.ts` and `web/src/say/staff-words.ts`.
- Require two-step login: turn it on for yourself under your name, then for everyone in **Hospital setup**.
- Set how many years records are kept in **Records and privacy**. The number comes from your country's law.
- Set `BACKUP_DIR` and `BACKUP_KEY` (16 characters or more). Each night the server saves an encrypted copy, restores it beside the real database and compares every table. The folder must survive a redeploy and should be on different storage from the database, and the database user must be allowed to create databases. Keep the key in a password manager, not only on the server. The newest 14 are kept.
- Practise a full restore: create an empty database, then run `npm run restore -- <file> <its address>` in `server/`, with `BACKUP_KEY` set.
- Set `ALERT_EMAIL` to hear about new errors. `.github/workflows/uptime.yml` can also check the site every hour and make GitHub email you when it's down. Set the repository variable `SITE_URL` to turn it on.
- Use paid plans. Run one app instance only: live updates aren't shared between several.

## Try the deployed version on your own computer

With Docker Desktop running:

    docker compose up --build

Then open <http://localhost:4000>. `docker compose down` stops it, and `docker compose down -v` also deletes its data.

## The phone app

The link above covers the demo in a browser. For an installable Android app:

1. In `mobile/eas.json`, replace the address with your own.
2. In `mobile/`, run `npx eas-cli@latest build --platform android --profile preview`. It needs a free Expo account and asks to set the project up the first time.

You get a link to an APK file that installs on any Android phone.
