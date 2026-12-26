# Put Wayline online

You get one link for your CV. `https://<your-name>.onrender.com` opens the staff website, and `/app` on the same address opens the patient app. Both run as a public demo: visitors pick a role and need no password.

This uses two free services: **Neon** for the database and **Render** for the app. Render has a free database too, but it expires after 30 days.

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

1. Sign up at <https://render.com> with your GitHub account.
2. Choose **New > Blueprint** and pick your repository. Render reads `render.yaml`.
3. Fill in what it asks for:
   - `DATABASE_URL`: the string from Neon
   - `HOSPITAL_TZ`: your time zone, such as `Asia/Karachi` or `Europe/London`. Tokens restart at midnight there.
4. Press **Apply** and wait for the first build.

The first start creates the tables and the demo hospital.

## 4. Check it

- Open `/api/health`. It should show `{"ok":true}`.
- Open the site on your computer and `/app` on your phone. Join Dr. Sana Malik on the phone, enter as Reception on the computer, check yourself in, and call patients until it's your turn.

From now on, every push to `main` goes live after its tests pass.

## Before you share the link

- **The first visit is slow.** Render's free plan sleeps after 15 minutes without visitors and takes about a minute to wake. Open the link before an interview, or say so beside it on your CV.
- **Add a short screen recording** to the README, so people see it work even while it's waking.
- **Queue names are public.** Any visitor can add a walk-in and others will see that name until midnight.

## Running it for a real hospital

Not with the free setup, and not before a privacy and security review for your country. At a minimum:

- Start with a new, empty database, and set `DEMO_MODE` to `false`. Demo accounts have a published password.
- Create the first administrator with `npm run create-admin -- "Full Name" name@example.com` in `server/`, with `DATABASE_URL` and `JWT_SECRET` set.
- Set `SMTP_URL` and `MAIL_FROM`, or password resets won't arrive.
- Use paid plans with backups. Run one app instance only: live updates aren't shared between several.

## Try the deployed version on your own computer

With Docker Desktop running:

    docker compose up --build

Then open <http://localhost:4000>. `docker compose down` stops it, and `docker compose down -v` also deletes its data.

## The phone app

The link above covers the demo in a browser. For an installable Android app:

1. In `mobile/eas.json`, replace the example address with your Render address.
2. In `mobile/`, run `npx eas-cli@latest build --platform android --profile preview`. It needs a free Expo account and asks to set the project up the first time.

You get a link to an APK file that installs on any Android phone.
