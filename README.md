# Wayline: a live queue for a whole hospital

Patients join a doctor's queue from their phone, see their place change live, and are told when to go in. When the doctor sends them on for tests or medicine, the same visit moves to the next department's queue by itself.

**[Try the live demo](https://wayline-production-562670aa.up.railway.app)** (no password needed). The [tour](https://wayline-production-562670aa.up.railway.app/tour) shows the patient's phone and the staff desk side by side, and walks you through one visit.

![The home page, with a live map of the hospital](docs/home.jpg)

| Tour: phone and desk together | Insights for administrators | Waiting-room screen |
|---|---|---|
| ![Tour](docs/tour.jpg) | ![Insights](docs/insights.jpg) | ![Waiting-room screen](docs/waiting-room.jpg) |

## What it does

- **Patients** join from anywhere, see their place and expected wait, check in by QR code, are told when to go in, follow each next stop, share their progress with family, and rate the visit.
- **Appointments** share the line with walk-ins. Patients book, move or cancel a time, say they're running late, and get a reminder an hour before.
- **Families** share one account. Each child or parent gets their own place in line, and alerts say whose turn it is.
- **People without the app** take a printed token from the entrance kiosk or reception. Its QR code opens a private tracking page.
- **Staff** call, recall, skip, finish and refer patients, with keyboard shortcuts. They find any patient by name, phone or token (Ctrl+K), move a whole line to another doctor, and leave advice the patient reads in the app.
- **Waiting rooms** get a full-screen board with a chime and spoken announcements.
- **Administrators** watch a live map of the hospital, study waits, busy hours, no-shows and ratings over 7, 30 or 90 days, download them as CSV, see an activity log, and manage departments, rooms, hours, days off, staff, and a notice shown on every screen.
- Light and dark colours, keyboard and screen-reader support, and layouts from phone to TV.

## The parts


| Part | Who uses it | Built with |
|---|---|---|
| `mobile/` | Patients | React Native, Expo |
| `web/` | Reception, doctors, lab, pharmacy, administrators, waiting-room screens | React, Vite |
| `server/` | Both | Node.js, Express, PostgreSQL, Socket.IO |

## Run it

You need Node.js 24 or later. PostgreSQL is included for development and runs on port 5433, separate from any other copy you have.

    npm run setup     # once
    npm run db        # terminal 1, keep open
    npm run seed      # once, adds a demo hospital
    npm run api       # terminal 2
    npm run web       # terminal 3, then open http://localhost:5173
    npm run mobile    # terminal 4, then press w for a browser or scan the code with Expo Go

A phone must be on the same Wi-Fi as the computer, and Windows Firewall must allow Node.js.

Demo accounts and their shared password are in `server/src/seed.ts`. Change `JWT_SECRET` and don't use the demo data outside your own computer.

**Try this:** log in to the app as the patient and join Dr. Sana Malik. On the website, log in as reception, check the patient in and call them. Finish the consultation with Laboratory and Pharmacy as next stops, and watch the phone.

## How it works

- **One visit, many tickets.** A visit holds a route such as doctor, lab, pharmacy. Finishing one stop creates the ticket for the next in the same transaction.
- **No double calls.** Every change locks its queue's row, and unique indexes stop a patient holding two places or a room having two patients.
- **Live, but private.** Sockets only announce "queue 3 changed". Each screen then fetches what its user may see, which also makes reconnecting simple. Waiting-room screens never receive names.
- **Fair order.** Priority patients come first, with a recorded reason. Then come booked patients whose time has arrived, then walk-ins in token order. One rule in SQL decides this for every screen. People who haven't arrived keep their place but aren't called.
- **Honest appointments.** Each slot has one booking, enforced by a unique index. Booked places are kept when walk-ins fill the day. Coming over 15 minutes late loses the slot unless the patient said so first.
- **Days off.** Changing a day warns about bookings in the way, then cancels them and tells those patients.
- **Wait estimates.** People ahead × the average of the last 20 consultations ÷ rooms, shown as a range.
- **Moving a line** locks both queues in the same order every time, so two moves in opposite directions can't block each other.
- **The kiosk** has no login. Its address holds a secret that can only add patients, and administrators can replace it.
- **Tracking links** hold a random code, show tokens but no name or advice, and stop at midnight.
- **Living demo.** With `DEMO_MODE=true`, an autopilot plays the staff of every queue except one, only while someone is watching, and steps aside where a visitor is working. Past visits are simulated queue by queue and are invented.
- **Audit log.** Every queue change is stored with who made it and when.

## Tests

With `npm run db` running: `npm test`. The tests use a separate database and include races: 30 people joining at once, two lab booths calling together, and double clicks. Others check that names never reach public pages.

## Managing the hospital

Log in as the administrator to add, edit or remove departments, queues (with rooms and weekly hours) and staff. Removing something hides it but keeps past visits intact, and a queue with patients in it can't be removed.

Doctors mark themselves as here or running late on their queue page. Patients see this at once, and it feeds into the wait estimate. Arrival and delay clear themselves each day; "Paused" and "Closed" stay until someone changes them.

## Password reset

Both apps send an 8-digit code by email. It works once, for 15 minutes and five tries, and a reset logs the person out everywhere. Without `SMTP_URL` in `server/.env`, the code is printed in the API terminal instead.

## Changing the database

Add a new numbered file to `server/migrations/`. The API runs new files when it starts. Never edit one that has already run.

## Put it online

The whole system builds into one container with a password-free public demo. [DEPLOY.md](DEPLOY.md) has the steps. GitHub runs the tests, and builds and starts the container, on every push.

## Not built yet

- Short-lived login tokens with refresh
- Push alerts while the app is closed. The code is in place, but needs `npx eas-cli@latest init`, Firebase and Apple credentials, and a development build (remote push doesn't work in Expo Go on Android)
- Holidays and one-off changes to a doctor's hours

## Hospital roadmap

**Next:** family members on one account, SMS for people without the app, more languages, several branches.

**Later:** radiology and billing, emergency triage levels, bed and ward status, lab-result alerts, digital prescriptions, online payment. These hold medical or payment data, so they need stronger privacy controls first.
