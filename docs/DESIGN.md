# How Wayline works, and why

[Back to the README](../README.md)

Each point is a rule the system keeps, and the reason behind it.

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
- **Living demo.** With `DEMO_MODE=true`, an autopilot plays the staff of every queue, only while someone is watching, and steps aside where real staff are working. The invented staff have no logins: every start closes any account of theirs, and the browser tests open their own on a database on the same computer. Past visits are simulated queue by queue and are invented.
- **Audit log.** Every queue change is stored with who made it and when.
- **Two-step login** for staff uses standard authenticator apps. A code works once, wrong tries are limited, and an administrator can require it for everyone. Until someone sets it up, the server refuses them everything else.
- **Permissions** such as refunds, discounts, stock and reports are given person by person, and checked by the server. No permission lets a cashier open a health record.
- **Backups count only when they restore.** Each night's encrypted copy is restored into a temporary database, and every table is compared with the original.
- **Error reports** from the server and from people's screens are grouped by kind, with names, numbers and typed text removed.
- **Record exchange** is read-only HL7 FHIR R4. Another system needs its own key and sees only patients who allowed sharing. Every read is recorded for the patient.
- **Rules for old records.** Closing an account removes the login and contact details at once. The health record is erased after the number of years the hospital sets, leaving only counts.
- **The forecast** averages the same weekday and hour over eight weeks, with recent weeks counting more. It's tested against the last 28 days and shown next to the simplest guess, the same as last week.
- **Portals are checked by the server.** A right password at the wrong door gives no login, only the way to the right one. Hiding a menu item is never the protection.
- **Clerk proves who someone is; Wayline decides what they may do.** The browser swaps Clerk's token for a Wayline login. Only a confirmed email counts, and staff accounts must already exist, so nobody can register as a doctor. An address is never used as a name. The first administrator is the address in `ADMIN_EMAIL`, only while there is no other, and no password is ever set for it.
- **The monitor engine** is a TypeScript port of [VitalWatch](https://github.com/muhmmadalikhan94/vitalwatch) by Muhammad Ali Khan (MIT). A test replays the same readings through both, and every risk and alert matches. It learned from simulated patients only and isn't a medical device. The demo's readings are simulated.
- **Rushes.** Changes to one queue within half a second refresh each phone once, but being called is never held back.

## Changing the database

Add a new numbered file to `server/migrations/`. The API runs new files when it starts. Never edit one that has already run.
- **Doses are never guessed.** Times of day come from the prescription only when its words are certain. "Before meals" or "if needed" is shown as the doctor wrote it, without boxes or reminders, and no alert names a medicine.
- **Readings from home stay apart.** Doctors see them marked as unchecked, never mixed with those taken by staff. Dangerous numbers bring advice at once, because nobody watches them as they arrive.
- **A shared record is a link, not an account.** Only a hash of its code is kept. Wrong, old and stopped links give the same answer, and the patient hears the first time it's opened.
