# Wayline: the full plan

Wayline starts from one problem: patients wait for hours without knowing when they'll be seen or where to go next. Everything here either shortens that wait, or helps staff with what happens around it.

**Status:** *Live* is on the public site. Everything else is planned.
**Size:** S, M or L compares the work between items. It isn't a time estimate.

## 1. What exists today (live)

| Who | What they can do |
|---|---|
| Patient | Join a queue from home, see place and expected wait, check in by QR code, get called, follow lab and pharmacy stops, book, move or cancel an appointment, say they're running late, share progress with family, rate the visit, see past visits |
| Reception | Add walk-ins, mark urgent cases, check people in, book by phone, print check-in posters, give a tracking link to people without the app |
| Doctor, lab, pharmacy | Call, call again, skip, finish, send on to the next stop, pause the queue, say they've arrived or are late |
| Administrator | Live map, waits and busy hours, no-shows, ratings, CSV export, activity log, departments, rooms, weekly hours, days off, staff |
| Waiting room | Full-screen board with chime and spoken calls |

## 2. The phases

### Phase 1: Front desk and new design (live)

| Feature | Why a hospital needs it | Size | Status |
|---|---|---|---|
| Family accounts | A parent holds places for two children from one phone | M | Live |
| Find any patient | "Where is my mother?" answered by name, phone or token | S | Live |
| Move patients to another doctor | A doctor is called to surgery and 15 people are waiting | M | Live |
| Entrance kiosk | People without a phone take their own token | M | Live |
| Printed token slips | Many patients want paper | S | Live |
| Advice after the visit | "Take with food, come back in a week", kept in the app | S | Live |
| Hospital details and notices | Address, phone, emergency number, "Car park closed today" | S | Live |
| New design | Bold yellow hospital-sign opening, coloured door signs for each role, clearer staff screens | M | Live |

**Finished when:** a visitor without a phone takes a slip at the kiosk, reception finds them by name and moves them to another doctor, and they still get called in the right order.

### Phase 2: Patient record and consultation (live)

| Feature | Why a hospital needs it | Size | Status |
|---|---|---|---|
| Patient file with a hospital number | One record across visits, not a new name every time | M | Live |
| Allergies, conditions, current medicines | The doctor sees dangers before prescribing | M | Live |
| Nurse station: temperature, blood pressure, pulse, weight | Taken while waiting, on the doctor's screen before the patient sits down | M | Live |
| Consultation notes and diagnosis | The doctor writes once, and the next doctor can read it | M | Live |
| Prescriptions sent to the pharmacy | Medicine is being prepared before the patient arrives | L | Live |
| Lab orders and results | The lab sees what to test, and the patient gets results in the app | L | Live |
| Follow-up booking | "Come back in two weeks" booked before leaving the room | S | Live |
| Printed prescription and visit summary | Needed for outside pharmacies and employers | S | Live |
| Record of who opened each file | Privacy: every view is logged | M | Live |

**New data:** patients, allergies, vitals, consultations, prescriptions and their items, lab orders, lab results, file views.
**Finished when:** one patient goes from nurse to doctor to lab to pharmacy, and nobody asks them the same question twice.

### Phase 3: Billing (live)

| Feature | Why a hospital needs it | Size | Status |
|---|---|---|---|
| Price list by service | Same price at every desk | S | Live |
| Bill that builds itself | Consultation, tests and medicines add up as the visit moves | M | Live |
| Payments at the counter | Cash or card recorded, partial payments, receipts | M | Live |
| Discounts and refunds with a reason | Every change has a name beside it | S | Live |
| Daily cash closing | Expected cash against counted cash for each cashier | M | Live |
| Insurance and company accounts | Split the bill between patient and payer | L | Live |
| Online payment, in test mode | Shows the full flow without real money | M | Live |

**Finished when:** the day's bills, payments and refunds match to the last coin.

### Phase 4: Reaching every patient (live, except what needs an account)

| Feature | Why a hospital needs it | Size | Needs from you | Status |
|---|---|---|---|---|
| Urdu, right to left, in app, kiosk and screens | Many patients don't read English | L | A fluent reader to check it | Live as a draft |
| Spoken calls in more than one language | Older patients listen, they don't read | S | | Live |
| SMS or WhatsApp alerts | Works without the app | M | A paid provider account | SMS live in the demo without sending, needs the account |
| Email confirmations with a calendar file | Fewer missed appointments | S | An email account for sending | Live, sending needs the account |
| Larger text and simple mode | For poor sight or little phone experience | S | | Larger text live, simple mode live |
| Works on a weak connection | The last known place stays visible, changes send later | M | | Live |
| Video consultation | Follow-ups without travelling | L | A video service | Not started, needs the service |
| Android app file | Installs without a browser | S | A free Expo account | Settings ready, needs the account |

### Phase 5: Emergency and wards (live)

| Feature | Why a hospital needs it | Size | Status |
|---|---|---|---|
| Emergency triage in five levels | The sickest go first, with a target time for each level | L | Live |
| Bed map by ward | See free, occupied and being cleaned at a glance | M | Live |
| Admission, transfer and discharge | A bed is never given twice | L | Live |
| Nurse task list and medicine rounds | What is due, what is late, who gave it | L | Live |
| Shift handover notes | Nothing is lost at 8 pm | S | Live |
| Operating theatre schedule | Room, surgeon and equipment free at the same time | L | Live |
| Discharge summary | Goes to the patient and their usual doctor | M | Live |
| Visitor passes | Visiting hours and limits for each ward | S | Live |

**Not included:** lab tests ordered from a ward, charges for each ward medicine, and sending the letter to the usual doctor by email. Staff print it, and the patient reads it in the app.

### Phase 6: Stock, people and equipment (live)

| Feature | Why a hospital needs it | Size | Status |
|---|---|---|---|
| Medicine stock with batches and expiry dates | Warns before running out or expiring | L | Live |
| Purchase orders and suppliers | Reorder at the right level | M | Live |
| Staff rota, leave and shift swaps | Doctors' hours feed straight into bookings | L | Live |
| Equipment list with service dates | A broken scanner is known before the patient arrives | M | Live |
| Blood bank by group and expiry | Finding a match in an emergency | M | Live |
| Ambulance requests and status | Emergency knows who is coming | M | Live |
| Cleaning and repair requests | A bed or room is free sooner | S | Live |

**Not included:** taking ward doses out of stock, sending orders to suppliers, and a public page for calling an ambulance.

### Phase 7: Running it for real

| Feature | Why a hospital needs it | Size | Status |
|---|---|---|---|
| Two-step login for staff | A stolen password isn't enough | M | Live, switched off in the demo |
| Finer permissions | A cashier sees bills, never diagnoses | M | Live |
| Consent, data export and deletion rules | Patients' legal rights over their data | M | Live |
| Automatic backups with a practised restore | A backup nobody has restored is only a hope | M | Live, switched off in the demo |
| Error and uptime alerts | Know before the front desk calls | S | Live |
| Load test at 500 patients at once | Proof, with a number for the CV | S | Done, results in the README |
| Several branches | One system, separate queues, joint reports | L | Live |
| Exchange with other systems (HL7 FHIR) | The standard way hospital software shares records | L | Live |
| Forecast of tomorrow's busy hours | Staff placed before the rush, using your own past visits | M | Live |

**Not included:** wards, theatres, stock and cash for each branch. They're shared by the whole hospital. Alert emails need an email account, and backups need storage away from the database.

### After Phase 7: a district hospital (built, not live yet)

| Feature | Why a hospital needs it | Size | Status |
|---|---|---|---|
| A portal for each team | People see their own work first, and nothing that isn't theirs | L | Built |
| Bedside monitors from VitalWatch | Fewer false alarms, and an earlier warning | L | Built |
| Notices | One message reaches the public site and every team | S | Built |
| Login through Clerk | One managed login for patients and staff | M | Built, needs a Clerk account |
| New design, rupees and Pakistani details | It should feel made for the people who use it | L | Built |

## 3. What I'd leave out

- **Automatic diagnosis or treatment advice.** It can harm people, and it is regulated as a medical device in many countries.
- **Real card payments.** Test mode shows the same skill without the risk.
- **Real patient data on the public demo.** The site invites strangers in without a password.

A real hospital would also need a legal and clinical safety review before using Phases 2, 3 and 5. For a CV project, invented patients are the right choice.

## 4. Order I recommend

1. **Phase 1.** Built.
2. **The core of Phase 2:** patient file, nurse station, prescriptions, lab results. This turns a queue into a hospital system.
3. **The core of Phase 3:** price list, automatic bill, counter payments, daily closing.
4. **From Phase 4:** Urdu and the Android app file.
5. **From Phase 7:** the load test and backups.

Then stop, and write the CV entry. A smaller system where everything works is stronger in an interview than a large one with gaps. Phases 5 and 6 make good answers to "What would you build next?"

## 5. Rules for every phase

- The server decides who may see or change something. Hiding a button is never the only protection.
- Two people acting at once can't both succeed, and a test proves it.
- Every change records who made it and when.
- Each screen works on a phone, by keyboard, and in light and dark colours.
- Nothing goes live until all tests pass on GitHub, and you have agreed.
