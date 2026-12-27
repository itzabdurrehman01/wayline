# Everything Wayline does

[Back to the README](../README.md)

- **Eleven portals,** one for each kind of person: patients, reception, nursing, doctors, emergency, laboratory, X-ray and scans, pharmacy, billing, support services and administration. Each has its own login page, first page, menu and alerts, and an account opens only its own.
- **Bedside monitors** learn what is usual for each patient, ignore a slipped sensor, and call a nurse when several signs change together. Nurses see an early warning score, the reasons for each alert, and who answered it.
- **Notices** from the administrator run along the top of the home page, in English and Urdu, and reach staff on their first page.
- **Login with Google or an email code** through Clerk, when a hospital sets it up, beside Wayline's own passwords.
- **Patients** join from anywhere, see their place and expected wait, check in by QR code, are told when to go in, follow each next stop, share their progress with family, and rate the visit.
- **The patient website** does the same on a wide screen, and adds charts of results and readings, a printable visit summary, a hospital card with a QR code, and a price list. Its home page starts with who the patient needs to see beside the waits right now, then what needs doing next, the family, and the latest health numbers against the usual range. An overview puts findings, tests and medicines on one line through time.
- **Between visits,** patients ask for a medicine again, and their doctor approves it or says why not. They can also write to the hospital, and reception answers.
- **Medicines today** lists each dose to tick off, shows the last week, and can remind the patient. Prescriptions with unclear times are shown as written, never guessed.
- **Readings from home:** blood pressure, sugar and weight, with charts. Doctors and nurses see them in the file, marked as unchecked, and a dangerous number brings advice at once.
- **An earlier appointment:** patients who ask are told when a time frees up, and the first to take it gets it.
- **Showing the record elsewhere:** a private link or QR code that lasts an hour, a day or a week. The patient can stop it and see when it was opened.
- **"Which doctor do I need?"** asks about danger signs first, then points to the right clinic. It's a guide, not a diagnosis.
- **A page of work for every job:** today's bookings and patient questions (reception), one round across all wards (nurses), results to read and medicines asked for (doctors), a live emergency board, tests to do, medicines to prepare, a cashier's own books and insurer claims, and the history of each machine (support).
- **Everyone who works there** can see who is on duty now and who comes next.
- **Appointments** share the line with walk-ins. Patients book, move or cancel a time, say they're running late, and get a reminder an hour before.
- **Families** share one account. Each child or parent gets their own place in line, and alerts say whose turn it is.
- **People without the app** take a printed token from the entrance kiosk or reception. Its QR code opens a private tracking page.
- **Staff** call, recall, skip, finish and refer patients, with keyboard shortcuts. They find any patient by name, phone or token (Ctrl+K), move a whole line to another doctor, and leave advice the patient reads in the app.
- **One patient file** follows each person across visits. Nurses record readings while people wait, doctors write notes, prescribe and order tests, and the lab and pharmacy see the work before the patient arrives. Results and medicines appear in the patient's app.
- **Emergency** is always open. A nurse sorts people into five levels, each with a target time, and the sickest are called first.
- **Wards** have a live bed map. Doctors admit, order medicines and write the discharge summary, which the patient reads in the app. Nurses see what is due or late, record each dose and task, and print a handover sheet.
- **Ward orders** go straight to the lab, the scan room and the pharmacy. Packs sent to a ward come off the shelf and go on the bill.
- **X-rays and scans** are ordered with a question to answer. The imaging team adds pictures and a report, and the doctor signs that it was read.
- **Letters to other hospitals** open with a private code, without an account, and the other hospital can reply. Patients read them, and their scans, in the app and on the website.
- **Vaccinations** follow a schedule for each child, with reminders for the family.
- **Pregnancy care** keeps each check-up, warns about signs of danger and records births.
- **Video visits** connect the patient's and doctor's browsers directly, or through a relay where a network blocks that. Nothing is recorded.
- **Operating theatres** are booked by the hour, with the surgeon and equipment.
- **Medicine stock** is counted by batch. The pharmacy sees what is low or about to expire, emails or prints orders for suppliers and records deliveries. A supplier answers from a private link, with a delivery day. Handing out a medicine takes packs from the batch that expires first.
- **The staff rota** decides when patients can join and book. Staff ask for leave and swap shifts, and an administrator approves.
- **Equipment, repairs and cleaning** share one job list. When a machine is out of order, doctors and theatres see it before they plan with it.
- **The blood bank** counts bags by group and expiry date, keeps them for a patient, offers only groups that match, and warns when a test disagrees with the patient's file.
- **Ambulances** are followed from the call to the door, so emergency knows who is coming and when. On arrival the patient joins the emergency queue. If the hospital turns it on, anyone can ask for one on the website and follow it.
- **Visitors** get a printed pass at reception, within each ward's visiting hours and limits.
- **Bills build themselves** from finished consultations, test results, medicines handed over, operations and nights on a ward. Cashiers take cash or card, give discounts and refunds with a reason, split a bill with an insurer, print it, and count the drawer at the end. Patients see their bill in the app.
- **English and Urdu,** right to left, in the patient app, the kiosk, printed tokens and tracking pages, side by side on waiting-room screens. The app also has larger text and a simpler home screen. The Urdu is a draft that a fluent speaker still has to check.
- **Staff pages in Urdu.** Ward, record and treatment pages have their own switch, off until a medical translator has checked the words. The demo shows them, marked as a draft. Medicines, doses, test names and people's own notes are never translated, risky words keep the English beside them, and letters stay in English.
- **Alerts in the browser** arrive even after the page is closed.
- **Logins renew themselves,** and everyone can see and log out their devices.
- **The API describes itself** at `/developers`, from its own routes.
- **Text messages** for people without the app: their place, their turn, and their appointments, only if they ask.
- **Weak connections.** The patient app opens without a signal and shows the last known place, with its time. Leaving, cancelling or running late is sent once the signal returns.
- **Calendar files** come with appointment emails, and from a button in the app.
- **Waiting rooms** get a full-screen board with a chime and spoken announcements, in both languages if the device has an Urdu voice.
- **Administrators** watch a live map of the hospital, study waits, busy hours, no-shows and ratings over 7, 30 or 90 days, download them as CSV, search who did what, read what patients say, and manage departments, rooms, hours, days off, staff, and a notice shown on every screen.
- **Several branches** run in one system. Each has its own departments, map, kiosk, wards, medicine shelf and cash, and packs can be moved between shelves, while patient files and reports are shared.
- **A forecast** shows arrivals by hour for the next seven days, how wrong it has been, and where the rota is too thin.
- **Patients own their data.** They choose whether other clinics can read their record and see who did, take a copy of everything, and close their account.
- Light and dark colours, keyboard and screen-reader support, and layouts from phone to TV.

## Managing the hospital

Log in as the administrator to add, edit or remove departments, queues (with rooms and weekly hours) and staff. Removing something hides it but keeps past visits intact, and a queue with patients in it can't be removed.

Doctors mark themselves as here or running late on their queue page. Patients see this at once, and it feeds into the wait estimate. Arrival and delay clear themselves each day; "Paused" and "Closed" stay until someone changes them.

## Password reset

Both apps send an 8-digit code by email. It works once, for 15 minutes and five tries, and a reset logs the person out everywhere. Without `SMTP_URL` in `server/.env`, the code is printed in the API terminal instead.
