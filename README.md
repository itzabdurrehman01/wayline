# Wayline: a live queue for a district hospital

Patients join a doctor's queue from their phone, see their place change live, and are told when to go in. When the doctor sends them on for tests or medicine, the same visit moves to the next department's queue by itself.

**[Try the live demo](https://wayline-production-562670aa.up.railway.app)** (no password needed). The [tour](https://wayline-production-562670aa.up.railway.app/tour) shows the patient's phone and the staff desk side by side, and walks you through one visit.

![The home page, with the ticket being called right now](docs/home.jpg)

| One door for each team | Bedside monitors |
|---|---|
| ![Ten portals](docs/portals.jpg) | ![Bedside monitors, with the patients who need someone first](docs/monitors.jpg) |

| Tour: phone and desk together | Insights for administrators | Waiting-room screen |
|---|---|---|
| ![Tour](docs/tour.jpg) | ![Insights](docs/insights.jpg) | ![Waiting-room screen](docs/waiting-room.jpg) |

![A doctor's view of an invented patient's file, with an allergy warning, readings and lab results](docs/patient-file.jpg)

## What it does

- **Ten portals,** one for each kind of person: patients, reception, nursing, doctors, emergency, laboratory, pharmacy, billing, support services and administration. Each has its own login page, first page, menu and alerts, and an account opens only its own.
- **Bedside monitors** learn what is usual for each patient, ignore a slipped sensor, and call a nurse when several signs change together. Nurses see an early warning score, the reasons for each alert, and who answered it.
- **Notices** from the administrator run along the top of the home page, in English and Urdu, and reach staff on their first page.
- **Login through Clerk,** when a hospital sets it up, beside Wayline's own passwords.
- **Patients** join from anywhere, see their place and expected wait, check in by QR code, are told when to go in, follow each next stop, share their progress with family, and rate the visit.
- **Appointments** share the line with walk-ins. Patients book, move or cancel a time, say they're running late, and get a reminder an hour before.
- **Families** share one account. Each child or parent gets their own place in line, and alerts say whose turn it is.
- **People without the app** take a printed token from the entrance kiosk or reception. Its QR code opens a private tracking page.
- **Staff** call, recall, skip, finish and refer patients, with keyboard shortcuts. They find any patient by name, phone or token (Ctrl+K), move a whole line to another doctor, and leave advice the patient reads in the app.
- **One patient file** follows each person across visits. Nurses record readings while people wait, doctors write notes, prescribe and order tests, and the lab and pharmacy see the work before the patient arrives. Results and medicines appear in the patient's app.
- **Emergency** is always open. A nurse sorts people into five levels, each with a target time, and the sickest are called first.
- **Wards** have a live bed map. Doctors admit, order medicines and write the discharge summary, which the patient reads in the app. Nurses see what is due or late, record each dose and task, and print a handover sheet.
- **Operating theatres** are booked by the hour, with the surgeon and equipment.
- **Medicine stock** is counted by batch. The pharmacy sees what is low or about to expire, prints orders for suppliers and records deliveries. Handing out a medicine takes packs from the batch that expires first.
- **The staff rota** decides when patients can join and book. Staff ask for leave and swap shifts, and an administrator approves.
- **Equipment, repairs and cleaning** share one job list. When a machine is out of order, doctors and theatres see it before they plan with it.
- **The blood bank** counts bags by group and expiry date, keeps them for a patient, offers only groups that match, and warns when a test disagrees with the patient's file.
- **Ambulances** are followed from the call to the door, so emergency knows who is coming and when. On arrival the patient joins the emergency queue.
- **Visitors** get a printed pass at reception, within each ward's visiting hours and limits.
- **Bills build themselves** from finished consultations, test results, medicines handed over, operations and nights on a ward. Cashiers take cash or card, give discounts and refunds with a reason, split a bill with an insurer, print it, and count the drawer at the end. Patients see their bill in the app.
- **English and Urdu,** right to left, in the patient app, the kiosk, printed tokens and tracking pages, side by side on waiting-room screens. The app also has larger text and a simpler home screen. The Urdu is a draft that a fluent speaker still has to check.
- **Text messages** for people without the app: their place, their turn, and their appointments, only if they ask.
- **Weak connections.** The patient app opens without a signal and shows the last known place, with its time. Leaving, cancelling or running late is sent once the signal returns.
- **Calendar files** come with appointment emails, and from a button in the app.
- **Waiting rooms** get a full-screen board with a chime and spoken announcements, in both languages if the device has an Urdu voice.
- **Administrators** watch a live map of the hospital, study waits, busy hours, no-shows and ratings over 7, 30 or 90 days, download them as CSV, see an activity log, and manage departments, rooms, hours, days off, staff, and a notice shown on every screen.
- **Several branches** run in one system. Each has its own departments, map and kiosk, while patient files and reports are shared.
- **A forecast** shows arrivals by hour for the next seven days, how wrong it has been, and where the rota is too thin.
- **Patients own their data.** They choose whether other clinics can read their record and see who did, take a copy of everything, and close their account.
- Light and dark colours, keyboard and screen-reader support, and layouts from phone to TV.

## The parts

| Part | Who uses it | Built with |
|---|---|---|
| `mobile/` | Patients | React Native, Expo |
| `web/` | Reception, nurses, doctors, lab, pharmacy, cashiers, support team, administrators, waiting-room screens | React, Vite |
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
- **Days off.** Changing a day warns about bookings in the way, then cancels them, tells those patients, and lists anyone who needs a phone call. Taking a doctor's shift off the rota does the same.
- **Wait estimates.** People ahead × the average of the last 20 consultations ÷ rooms, shown as a range.
- **Moving a line** locks both queues in the same order every time, so two moves in opposite directions can't block each other.
- **The kiosk** has no login. Its address holds a secret that can only add patients, and administrators can replace it.
- **Patient files open only for people treating that patient, that day.** The lab sees allergies and tests, the pharmacy sees allergies and medicines, only doctors see working notes, and reception and administrators see no health details. Every opening is logged, and patients can see who it was.
- **One patient to a bed.** Unique indexes decide it, not a screen, so two nurses giving the last bed at once can't both succeed. A bed that is left must be cleaned before it's used again.
- **No clashes in theatre.** A database exclusion constraint refuses any overlap of theatre, surgeon, equipment or patient, including 30 minutes for cleaning.
- **Doses are never recorded twice.** Each planned time takes one answer: given, or not given with a reason. Medicines given only when needed have a minimum gap.
- **Emergency patients see no wait estimate.** The order can change at any moment, so the app says so and tells them to speak up if they feel worse.
- **Stock can't go below zero.** Taking packs locks the medicine, so two pharmacists can't hand out the last one twice. Expired batches are never given, and every change is stored with a name.
- **Blood matching compares groups only.** It doesn't replace the laboratory's crossmatch, and when the tested group differs from the patient's file, the lab must confirm a second sample.
- **Allergy check.** Prescribing something that matches a recorded allergy, or its family (amoxicillin for a penicillin allergy), needs a written reason. It compares names only and isn't a drug-interaction checker.
- **Records hang on the visit.** When reception finds that a new file belongs to a returning patient, moving the visit moves its readings, notes and results with it.
- **Results keep their history.** A corrected result keeps the earlier one, and two people can't save the same result or hand out the same medicine twice.
- **Money is whole cents,** and one database view works out every balance, so the cashier, the app and the daily report can't disagree. Each item is charged once, at the price on that day.
- **Payments are only ever added.** A mistake is put right by a refund, which goes back the way it was paid. Each change locks the bill, and a repeated press counts once.
- **Cash drawers** are counted before the expected amount is shown, and any difference needs a note.
- **Online payment is pretend.** The public demo shows the flow without asking for a card or moving money, and it's switched off everywhere else.
- **Texts need consent.** Reception or the patient ticks a box, any text about today's visit links to a page that stops them, one number gets at most 20 a day, and health results are never texted. Each is tried once, because a late "it's your turn" is worse than none. Patients who turn texts on in the app first read back a code sent to that number. At the desk and kiosk the number is taken as given. The public demo writes texts but never sends one.
- **Translations fall back to English,** one phrase at a time. The hospital's own names, such as rooms and departments, are translated by its administrator. What clinicians write is never translated.
- **What a phone keeps** for weak connections is the place in line, appointments and family names, never health records or bills. Logging out erases it. A change sent twice, because the first answer got lost, counts once.
- **Tracking links** hold a random code, show tokens but no name or advice, and stop at midnight.
- **Living demo.** With `DEMO_MODE=true`, an autopilot plays the staff of every queue except one, only while someone is watching, and steps aside where a visitor is working. Past visits are simulated queue by queue and are invented.
- **Audit log.** Every queue change is stored with who made it and when.
- **Two-step login** for staff uses standard authenticator apps. A code works once, wrong tries are limited, and an administrator can require it for everyone. Until someone sets it up, the server refuses them everything else.
- **Permissions** such as refunds, discounts, stock and reports are given person by person, and checked by the server. No permission lets a cashier open a health record.
- **Backups count only when they restore.** Each night's encrypted copy is restored into a temporary database, and every table is compared with the original.
- **Error reports** from the server and from people's screens are grouped by kind, with names, numbers and typed text removed.
- **Record exchange** is read-only HL7 FHIR R4. Another system needs its own key and sees only patients who allowed sharing. Every read is recorded for the patient.
- **Rules for old records.** Closing an account removes the login and contact details at once. The health record is erased after the number of years the hospital sets, leaving only counts.
- **The forecast** averages the same weekday and hour over eight weeks, with recent weeks counting more. It's tested against the last 28 days and shown next to the simplest guess, the same as last week.
- **Portals are checked by the server.** A right password at the wrong door gives no login, only the way to the right one. Hiding a menu item is never the protection.
- **Clerk proves who someone is; Wayline decides what they may do.** The browser swaps Clerk's token for a Wayline login. Only a confirmed email counts, and staff accounts must already exist, so nobody can register as a doctor.
- **The monitor engine** is a TypeScript port of [VitalWatch](https://github.com/muhmmadalikhan94/vitalwatch) by Muhammad Ali Khan (MIT). A test replays the same readings through both, and every risk and alert matches. It learned from simulated patients only and isn't a medical device. The demo's readings are simulated.
- **Rushes.** Changes to one queue within half a second refresh each phone once, but being called is never held back.

## Tests

With `npm run db` running: `npm test`. The tests use a separate database and include races: 30 people joining at once, two lab booths calling together, and double clicks. Others follow one patient from nurse to pharmacy, check what each role can open, take the same payment from two desks at once, give one bed to two patients, hand out the last pack twice, book two surgeons into one theatre, match a day's cash to the cent, and check that names never reach public pages.

## Load test

`npm run load` in `server/` makes its own database, connects 500 phones, lets all 500 people join in the same instant, and has 10 doctors call patients. On one laptop running the server, the database and all 500 phones:

| | Half within | 95% within |
|---|---|---|
| 500 people joining at once | 2.2 s | 2.3 s |
| From "Call next" to the patient's phone | 0.02 s | 0.31 s |
| A doctor's click | 0.23 s | 0.63 s |

No request failed, and all 500 tokens were different. The first run showed that every join refreshed every phone in that queue and took 5.1 seconds. Combining those refreshes nearly halved it. Results vary by a few tenths of a second between runs.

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

- Lab tests ordered from a ward, and charges for each ward medicine
- Taking ward doses out of the medicine stock, and sending orders to suppliers. Orders are printed or saved as a PDF
- A public page for calling an ambulance. Staff enter the calls
- Video visits, which need an account with a video service
- Short-lived login tokens with refresh
- Separate wards, theatres, stock and cash for each branch. They're shared by the whole hospital
- Backups on the public demo, which holds only invented people
- Push alerts while the app is closed. The code is in place, but needs `npx eas-cli@latest init`, Firebase and Apple credentials, and a development build (remote push doesn't work in Expo Go on Android)
- Real online payment, which needs an account with a payment provider
- A lab's own reference ranges. The ones included are typical adult values, shown for the demo

## Hospital roadmap

[PLAN.md](PLAN.md) lists seven phases, and all seven are built. What still needs an outside account is listed above.

## Credits

The bedside monitor engine comes from VitalWatch, © 2026 Muhammad Ali Khan, MIT licence. The hospital photos are from Wikimedia Commons: Nishtar Hospital by QamarHafeez (CC BY-SA 4.0), Aga Khan University Hospital by khadim-un-nabi Rao (CC BY-SA 3.0) and Services Hospital by S.M. Samee (CC BY-SA 4.0). They were cropped, resized and tinted, and those hospitals have no connection with Wayline. DHQ Hospital Mehrabad and everyone in it are invented.

Wayline is a portfolio project. It hasn't been certified for medical use, so it shouldn't hold real patients' data as it stands.
