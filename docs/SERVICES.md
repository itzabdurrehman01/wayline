# Turning on the outside services

Wayline runs without any of these. Each one switches itself on when its keys are in the server's settings: `server/.env` on your own computer, or **Variables** on Railway. Never put a key in the code, in a commit or in a chat. **System health** in the administration portal shows which ones are on.

| Service | What you need | Cost |
|---|---|---|
| Alerts in the browser | Nothing | Free |
| Video visits | Nothing. A relay helps on difficult networks | Free without a relay |
| Alerts in the phone app | Expo, Firebase and, for iPhones, Apple | Expo and Firebase have free plans. Apple charges each year |
| Text messages | Twilio, or another SMS company | Paid for each text |
| Online payment | A Safepay merchant account | A fee on each payment |
| Login for more than 100 people | A Clerk production instance and your own domain | Free plan available. A domain costs money |

Check current prices on each company's site before you sign up.

## Alerts in the browser

They already work. A patient presses **Turn on alerts** in Settings, and their browser shows "It's your turn" even after the page is closed. On an iPhone, the patient first adds the site to the home screen.

## Video visits

An administrator ticks **Also by video** for a doctor under Hospital setup. Patients then choose **By video** when they book, and join from Appointments up to 15 minutes before.

Sound and picture go straight between the two browsers, encrypted. Nothing is recorded or passes through the server. To find each other, browsers ask Google's public STUN server for their own internet address. Set `STUN_URL` to use another.

Some mobile and office networks block direct calls. For those, run a [coturn](https://github.com/coturn/coturn) relay with `use-auth-secret`, then set:

    TURN_URL=turns:turn.example.com:5349
    TURN_SECRET=the same secret as in coturn

## Online payment through Safepay

Stripe doesn't open accounts for businesses in Pakistan, so Wayline uses [Safepay](https://getsafepay.com). A hospital needs a merchant account, and Safepay decides who gets one.

1. Create an account in Safepay's **sandbox** first. It takes test cards only.
2. In its dashboard, open **Developers**. Copy the public key and the secret key into `SAFEPAY_KEY` and `SAFEPAY_SECRET`.
3. Add an endpoint with the address `https://your-site/api/payments/safepay`. Copy its shared secret into `SAFEPAY_WEBHOOK_SECRET`.
4. Pay a test bill, and check that it turns into a receipt.
5. When everything works, use the live keys and set `SAFEPAY_LIVE=true`.

Card details are typed on Safepay's page and never reach this server. A bill is credited only after the server asks Safepay itself. Give refunds in Safepay's dashboard first, then record them at the cashier's desk. While `DEMO_MODE` is on, live keys are ignored, so the public demo can never take real money.

This was written from Safepay's public documents and libraries, and tested against a stand-in. **It has not been tried with a real Safepay account yet,** so do step 4 with care.

## Alerts in the phone app

The code is in place. It needs an installed app, because Expo Go can't receive alerts on Android.

1. Create a free account at [expo.dev](https://expo.dev). In `mobile/`, run `npx eas-cli@latest login`, then `npx eas-cli@latest init`.
2. For Android, create a project at [Firebase](https://console.firebase.google.com) and add an Android app named `io.github.itzabdurrehman01.wayline`. Save its `google-services.json` in `mobile/`, and name it in `app.json` as `android.googleServicesFile`.
3. In Firebase, make a service account key. Give it to Expo with `npx eas-cli@latest credentials`. Never commit that key.
4. For iPhones, you need the Apple Developer Program. `eas credentials` then makes the alert key.
5. Build with `npx eas-cli@latest build --platform android --profile preview`, install it on a phone, and log in.

## Text messages through Twilio

1. Create an account at [twilio.com](https://www.twilio.com). A trial account texts only numbers you have confirmed.
2. Get a number or sender name that may text Pakistan. Twilio lists the rules for each country.
3. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` and `PHONE_COUNTRY=92`.

Texts are never sent while `DEMO_MODE` is on. To use a Pakistani SMS company, change only `provider.send` in `server/src/texts.ts`.

## Clerk for real use

Development keys, which start with `pk_test_`, allow 100 users. For more:

1. Buy a domain and point it at the site. Clerk's production keys don't work on a `railway.app` address.
2. In Clerk's dashboard, create a **production** instance and add the DNS records it shows.
3. For Google login, create your own OAuth client in Google Cloud and enter it in Clerk.
4. Replace `CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` with the live ones.

## Keeping the site online

Railway's trial ends after 30 days or $5 of usage. Choose a plan under **Settings, Billing** before then, or the site stops. The database is at Neon, so it isn't affected.
