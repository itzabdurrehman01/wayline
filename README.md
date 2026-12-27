# Wayline: a live queue for a whole hospital

[![Tests](https://github.com/itzabdurrehman01/wayline/actions/workflows/ci.yml/badge.svg)](https://github.com/itzabdurrehman01/wayline/actions/workflows/ci.yml)

In a crowded public hospital, patients can wait for hours without knowing when their turn will come. Wayline lets them take a token from their phone, watch their place move live, and walk in on time. When the doctor sends them for tests or medicine, the same visit joins the next queue by itself.

It's a full-stack project: a **React Native** patient app, a **React** website with its own portal for patients and ten for staff, and a **Node.js, Express and PostgreSQL** server that keeps every screen up to date with **Socket.IO**.

### [Open the live site](https://wayline-production-562670aa.up.railway.app)

It shows a sample hospital. Its staff and patients are invented and simulated, and nobody can log in as them.

One visit in 30 seconds. The patient's phone is on the left and the staff desk is on the right:

![A patient joins the queue on a phone, staff check them in and call them, the doctor sends them on, and the laboratory already has them](docs/visit.gif)

## Try it in two minutes

1. Open the [home page](https://wayline-production-562670aa.up.railway.app) to watch the hospital live: tokens being called, and people moving between departments.
2. Make a [patient account](https://wayline-production-562670aa.up.railway.app/portal/patient) with Google or an email address. Join a queue, book a doctor, write down a reading, or share your record. Please use invented health details.
3. Staff portals need an account that an administrator has made. The pictures below show them.

## What it looks like

![The home page, with the ticket being called right now](docs/home.jpg)

| The patient’s website | The health record |
|---|---|
| ![The patient's home page: who do you need to see, beside the waits right now](docs/patient-home.jpg) | ![An invented patient's health overview, with each number against its usual range](docs/patient-results.jpg) |
| **The phone app** | **The emergency board** |
| ![Choosing a doctor, then waiting with token A-049 and three people ahead](docs/phone.jpg) | ![The sickest patients first, with free beds and ambulances on the way](docs/emergency.jpg) |
| **A doctor's desk and patient file** | **Bedside monitors** |
| ![A doctor's view of an invented patient's file, with readings and notes](docs/patient-file.jpg) | ![Bedside monitors, with the patients who need someone first](docs/monitors.jpg) |
| **Wards, in dark mode** | **Reports and forecast** |
| ![A live bed map showing free beds and overdue work](docs/wards.jpg) | ![Waits, patients seen, ratings and a seven-day forecast](docs/insights.jpg) |
| **Asking for an ambulance** | **Ward pages in Urdu** |
| ![Someone's request on a phone, and the same request at the reception desk](docs/ambulance.jpg) | ![A patient's ward page in Urdu, with a note that it's a draft](docs/urdu.jpg) |

## What it does

- **For patients:** tokens, appointments, video visits, live waits, family members, results with charts, bills, asking for a medicine again and questions to the hospital, on the website and in the phone app, in English and Urdu. On the website they also get today’s doses to tick off, readings from home that the doctor sees, a word when an earlier appointment frees up, a private link to show their record elsewhere, and help choosing a doctor.
- **For people without the app:** a kiosk, printed tokens, private tracking links and waiting-room screens with spoken calls, and a page for asking for an ambulance.
- **For clinicians:** patient files, prescriptions with an allergy check, lab orders, X-rays and scans, letters to other hospitals, vaccinations, pregnancy care, emergency triage, wards, theatres, a blood bank and bedside monitors.
- **For every job:** a page of what to do next, such as a nurse's round across all wards, a doctor's unread results, or today's bookings at reception.
- **For running the hospital:** billing, medicine stock with orders that suppliers answer online, the staff rota, ambulances, repairs, reports, a forecast and several branches, each with its own wards, medicine shelf and cash.

[See every feature](docs/FEATURES.md)

## How it fits together

```mermaid
flowchart LR
  app["Patient app<br/>React Native, Expo"]
  web["Website for patients and staff,<br/>kiosk and screens<br/>React, Vite"]
  api["Server<br/>Node.js, Express, Socket.IO"]
  db[("PostgreSQL")]
  clerk["Clerk<br/>Google and email login"]
  mon["Bedside monitors<br/>simulated on the live site"]

  app -->|"REST"| api
  web -->|"REST"| api
  api -.->|"queue 3 changed"| app
  api -.->|"queue 3 changed"| web
  api --> db
  web -.->|"proves who you are"| clerk
  api -.->|"checks the login"| clerk
  mon -->|"readings"| api
```

Live messages carry no patient details. They only say that something changed, and each screen then asks the server for what its user may see.

| Part | Built with |
|---|---|
| [`mobile/`](mobile) | TypeScript, React Native, Expo Router |
| [`web/`](web) | TypeScript, React, React Router, Vite, Three.js, plain CSS |
| [`server/`](server) | TypeScript, Node.js 24, Express 5, PostgreSQL, Socket.IO, Zod |
| Delivery | Docker, GitHub Actions, Railway, Neon |

## The hard parts

**Two people clicking at the same moment.** Every change to a queue locks its row, and database indexes refuse two patients in one room or one patient in two places. Theatre bookings use an exclusion constraint, so a surgeon can't be in two operations at once. [Queue code](server/src/queue.ts), [ward and theatre tables](server/migrations/010_emergency_wards.sql)

**Keeping health records private.** The server decides what each person may open. Staff see a file only while treating that patient, each role sees only the parts it needs, and every opening is logged where the patient can see it. [Records code](server/src/records.ts)

**A login that can't be used to become a doctor.** Clerk proves who someone is, and Wayline decides what they may do. Signing up only ever creates a patient. A staff account has to exist already, and the right password at the wrong portal gives no login. [Clerk code](server/src/clerk.ts)

**A login that ends when it should.** Logins last 15 minutes and renew themselves with a code that works once. If a stolen code is used again, that device is logged out. People can see their devices and log any of them out. [Session code](server/src/sessions.ts)

**Never trusting a message about money.** A message that says a bill was paid only makes the server ask the payment company itself. The amount credited is the one saved when the payment began. [Payment code](server/src/checkout.ts)

**Hundreds of phones at once.** The first load test showed that every new patient refreshed every phone in the queue. Combining refreshes that come close together nearly halved the time for 500 people to join, from 5.1 seconds. Being called is never delayed. [Realtime code](server/src/realtime.ts)

**Money that always adds up.** Amounts are whole cents, one database view works out every balance, and payments are only ever added. A mistake is put right with a refund, never an edit. [Billing code](server/src/billing.ts)

[Read the other design decisions](docs/DESIGN.md)

## Tests

There are 165 server tests, run against a real PostgreSQL database. They include races, such as 30 people joining at once, two desks taking the same payment, and two patients wanting the last bed. Others check what each role can open, and that names never reach public pages.

Another 45 tests drive the finished site in Chrome. They open every page of every portal on a computer and a phone, check the accessibility rules in light and dark, and play out visits between two people, including a video call between two browsers, a supplier answering an order and an ambulance being sent.

On every push, GitHub runs the tests, checks the types, bundles the Android app, then builds and starts the whole system in a container.

**Load test:** 500 phones connected, 500 people joining in the same instant and 10 doctors calling patients, all on one laptop:

| | Half within | 95% within |
|---|---|---|
| 500 people joining at once | 2.2 s | 2.3 s |
| From "Call next" to the patient's phone | 0.02 s | 0.31 s |
| A doctor's click | 0.23 s | 0.63 s |

No request failed, and all 500 tokens were different. Results vary by a few tenths of a second between runs. Run it yourself with `npm run load` in `server/`.

## Run it

You need Node.js 24 or later. PostgreSQL is included for development and runs on port 5433, separate from any other copy you have.

    npm run setup     # once
    npm run db        # terminal 1, keep open
    npm run seed      # once, adds a sample hospital
    npm run api       # terminal 2
    npm run web       # terminal 3, then open http://localhost:5173
    npm run mobile    # terminal 4, then press w for a browser or scan the code with Expo Go

With the database running, `npm test` runs the tests. A phone must be on the same Wi-Fi as the computer, and Windows Firewall must allow Node.js.

The sample hospital has no logins. To make yourself its administrator, run `npm run create-admin -- "Full Name" name@example.com` in `server/`, which prints a first password.

To put it online, follow [DEPLOY.md](DEPLOY.md). The whole system builds into one container. [PLAN.md](PLAN.md) shows the seven phases it was built in.

## Not built yet

Wayline is a portfolio project. It hasn't been certified for medical use, so it shouldn't hold real patients' data as it stands. The Urdu is a draft. A fluent speaker still has to check it, and a medical translator must check the clinical pages. Outside the sample hospital those stay in English until the hospital turns them on.

<details>
<summary>What's missing</summary>

- Real online payment, text messages, email to suppliers and alerts in the phone app. The code is ready, but each needs an account. [How to turn them on](docs/SERVICES.md)
- Payment has been tested against a stand-in, not with a real Safepay account
- A running video relay for networks that block direct calls. It's in `compose.yaml` and works, but the live site's host can't run one
- A check of the app on real phones
- Backups on the live site
- The vaccination schedule was compared with public pages about Pakistan's programme. A health worker must check it before real use
- A lab's own reference ranges. The ones included are typical adult values, shown for the sample hospital

</details>

## Licence

[MIT](LICENSE). The hospital photos keep their own licences, listed below.

## Credits

The bedside monitor engine is a TypeScript port of [VitalWatch](https://github.com/muhmmadalikhan94/vitalwatch), © 2026 Muhammad Ali Khan, MIT licence. The hospital photos are from Wikimedia Commons: Nishtar Hospital by QamarHafeez (CC BY-SA 4.0), Aga Khan University Hospital by khadim-un-nabi Rao (CC BY-SA 3.0) and Services Hospital by S.M. Samee (CC BY-SA 4.0). They were cropped, resized and tinted, and those hospitals have no connection with Wayline. DHQ Hospital Mehrabad and everyone in it are invented.
