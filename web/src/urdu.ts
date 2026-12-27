// Urdu for the screens patients use without logging in. English is the key, so
// anything missing falls back to it. It's a draft: have a fluent speaker check it.
import { useEffect, useState } from 'react'
import { api } from './api.ts'

export type Language = 'en' | 'ur'
export type Say = (english: string, values?: Record<string, string | number>) => string

const URDU: Record<string, string> = {
  // Kiosk
  'Who are you here to see?': 'آپ کس سے ملنے آئے ہیں؟',
  'For anything else, or if you have an appointment, please go to reception.': 'کسی اور کام کے لیے، یا اگر آپ کی اپائنٹمنٹ ہے، تو استقبالیہ پر جائیں۔',
  'Connection lost. Please go to reception.': 'رابطہ منقطع ہو گیا ہے۔ براہِ کرم استقبالیہ پر جائیں۔',
  'What’s your name?': 'آپ کا نام کیا ہے؟', 'You’re joining the line for {name}.': 'آپ {name} کی قطار میں شامل ہو رہے ہیں۔',
  'Full name': 'پورا نام', 'Phone (optional)': 'فون نمبر (ضروری نہیں)', 'Go back': 'واپس جائیں', 'Get my token': 'ٹوکن لیں',
  'Text me when it’s nearly my turn': 'میری باری قریب ہو تو مجھے ایس ایم ایس بھیجیں',
  'This is a demo, so no text is really sent.': 'یہ ایک ڈیمو ہے، اس لیے کوئی ایس ایم ایس نہیں بھیجا جاتا۔',
  'You’re in line': 'آپ قطار میں ہیں', 'You’re next.': 'اگلی باری آپ کی ہے۔', '1 person is ahead of you.': 'آپ سے پہلے 1 شخص ہے۔', '{n} people are ahead of you.': 'آپ سے پہلے {n} لوگ ہیں۔',
  'The wait is {wait}.': 'انتظار {wait}۔', 'Go to {place}. Watch the screen there for your token.': '{place} جائیں۔ وہاں سکرین پر اپنا ٹوکن دیکھتے رہیں۔',
  'Print my token': 'ٹوکن پرنٹ کریں', 'Finish': 'ختم کریں', 'No wait': 'کوئی انتظار نہیں', '{n} waiting, {wait}': '{n} لوگ منتظر، {wait}',
  'up to {n} min': '{n} منٹ تک', '{n} min': '{n} منٹ', '{a} to {b} min': '{a} سے {b} منٹ',
  'Not working today': 'آج چھٹی ہے', 'Finished for today': 'آج کا وقت ختم ہو گیا', 'Closed to new patients': 'نئے مریضوں کے لیے بند', 'Paused for now': 'فی الحال رکا ہوا', 'Full for today': 'آج جگہ نہیں ہے',
  // Paper token
  'Scan to follow your place on your phone.': 'اپنی باری فون پر دیکھنے کے لیے سکین کریں۔',
  // Tracking page
  'Go to {room}': '{room} میں جائیں', 'It’s time to go in.': 'اندر جانے کا وقت ہو گیا ہے۔', 'Being seen': 'معائنہ ہو رہا ہے',
  'The turn was skipped': 'باری گزر گئی', 'Ask the staff to put the token back in the queue.': 'عملے سے کہیں کہ ٹوکن دوبارہ قطار میں ڈال دیں۔',
  'Booked for {time}': '{time} کی اپائنٹمنٹ', 'Checked in. The call comes close to that time.': 'آمد درج ہو گئی ہے۔ اسی وقت کے قریب بلایا جائے گا۔',
  'The sickest people are seen first, so the order can change. Tell staff at once if you feel worse.': 'زیادہ بیمار لوگوں کو پہلے دیکھا جاتا ہے، اس لیے ترتیب بدل سکتی ہے۔ طبیعت بگڑے تو فوراً عملے کو بتائیں۔',
  'Next to go in': 'اگلی باری', '1 person ahead': '1 شخص پہلے ہے', '{n} people ahead': '{n} لوگ پہلے ہیں',
  'The queue is paused. The place is kept.': 'قطار رکی ہوئی ہے۔ جگہ محفوظ ہے۔', 'Not checked in yet. Tell reception on arrival.': 'ابھی آمد درج نہیں ہوئی۔ پہنچنے پر استقبالیہ کو بتائیں۔', 'Expected wait: {wait}': 'متوقع انتظار: {wait}',
  'Connection lost. The place in line is safe, but this may be out of date.': 'رابطہ منقطع ہے۔ قطار میں جگہ محفوظ ہے، مگر یہ معلومات پرانی ہو سکتی ہیں۔',
  'Today’s visit is finished': 'آج کا دورہ مکمل ہو گیا', 'This token is no longer in line': 'یہ ٹوکن اب قطار میں نہیں ہے', 'How was the visit?': 'آپ کا تجربہ کیسا رہا؟',
  'Very bad': 'بہت برا', 'Bad': 'برا', 'Fine': 'ٹھیک', 'Good': 'اچھا', 'Very good': 'بہت اچھا', 'Thank you. The hospital sees the score without your name.': 'شکریہ۔ ہسپتال کو نمبر آپ کے نام کے بغیر دکھائی دیتا ہے۔',
  'Done': 'مکمل', 'Later': 'بعد میں', 'Left the queue': 'قطار چھوڑ دی', 'Missed': 'باری نکل گئی', 'Now': 'ابھی',
  'Stop the text messages': 'ایس ایم ایس بند کریں', 'Text messages have stopped for this visit.': 'اس دورے کے ایس ایم ایس بند ہو گئے ہیں۔',
  'Loading…': 'لوڈ ہو رہا ہے…',
  // Waiting-room screen
  'Please go in': 'اندر تشریف لائیں', 'Free': 'خالی', 'Paused': 'رکا ہوا', 'Closed': 'بند', 'Next': 'اگلے', 'Nobody is waiting': 'کوئی منتظر نہیں',
  // Asking for an ambulance
  'Need an ambulance?': 'ایمبولینس چاہیے؟',
  'Calling is fastest. Someone answers at once and stays on the line with you.': 'فون کرنا سب سے تیز طریقہ ہے۔ کوئی فوراً جواب دے گا اور آپ کے ساتھ لائن پر رہے گا۔',
  'Call for an ambulance': 'ایمبولینس کے لیے کال کریں',
  'You already asked for an ambulance.': 'آپ پہلے ہی ایمبولینس مانگ چکے ہیں۔',
  'See where it is': 'دیکھیں کہ وہ کہاں ہے',
  'This hospital doesn’t take ambulance requests online.': 'یہ ہسپتال آن لائن ایمبولینس کی درخواست نہیں لیتا۔',
  'Can’t call? Ask here': 'فون نہیں کر سکتے؟ یہاں درخواست کریں',
  'This is a demo. No real ambulance will come. In a real emergency, call 1122.': 'یہ ایک ڈیمو ہے۔ کوئی اصلی ایمبولینس نہیں آئے گی۔ اصل ایمرجنسی میں 1122 پر کال کریں۔',
  'What happened?': 'کیا ہوا ہے؟',
  'Where are you?': 'آپ کہاں ہیں؟',
  'Street, area and something nearby the driver can look for.': 'گلی، علاقہ اور قریب کی کوئی نشانی جسے ڈرائیور پہچان سکے۔',
  'Your exact place will be sent too.': 'آپ کا درست مقام بھی بھیجا جائے گا۔',
  'Don’t send it': 'نہ بھیجیں',
  'Finding your place…': 'آپ کا مقام تلاش ہو رہا ہے…',
  'Add my exact place': 'میرا درست مقام شامل کریں',
  'We couldn’t find your place. Describe it above instead.': 'آپ کا مقام نہیں مل سکا۔ اوپر لکھ کر بتائیں۔',
  'Your phone number': 'آپ کا فون نمبر',
  'Keep this phone free. The crew may call you.': 'یہ فون خالی رکھیں۔ عملہ آپ کو کال کر سکتا ہے۔',
  'Patient’s name, if you know it': 'مریض کا نام، اگر معلوم ہو',
  'Life may be in danger': 'جان کو خطرہ ہو سکتا ہے',
  'Sending…': 'بھیجا جا رہا ہے…',
  'Ask for an ambulance': 'ایمبولینس مانگیں',
  'We have your request': 'آپ کی درخواست مل گئی ہے',
  'An ambulance is on its way to you': 'ایمبولینس آپ کی طرف آ رہی ہے',
  'The crew is with you': 'عملہ آپ کے پاس ہے',
  'On the way to the hospital': 'ہسپتال کے راستے میں',
  'At the hospital': 'ہسپتال میں',
  'We can’t show this request': 'یہ درخواست نہیں دکھائی جا سکتی',
  'This request was cancelled': 'یہ درخواست منسوخ ہو گئی',
  'Stay where you are and keep your phone free. This page updates by itself.': 'جہاں ہیں وہیں رہیں اور فون خالی رکھیں۔ یہ صفحہ خود تازہ ہوتا ہے۔',
  'Send someone to the street to wave the driver in, if you can.': 'ہو سکے تو کسی کو گلی میں بھیجیں تاکہ وہ ڈرائیور کو راستہ دکھائے۔',
  'About {n} min to the hospital.': 'ہسپتال پہنچنے میں تقریباً {n} منٹ۔',
  'Connection lost. This may be out of date.': 'رابطہ منقطع ہے۔ یہ معلومات پرانی ہو سکتی ہیں۔',
  'No ambulance has been sent yet. Please call now.': 'ابھی تک کوئی ایمبولینس نہیں بھیجی گئی۔ براہِ کرم ابھی کال کریں۔',
  'I don’t need it any more': 'اب مجھے ضرورت نہیں',
  'This request can’t be found. Requests can be followed for 24 hours.': 'یہ درخواست نہیں ملی۔ درخواست 24 گھنٹے تک دیکھی جا سکتی ہے۔',
  'The ambulance has already left. Call the hospital to change this.': 'ایمبولینس نکل چکی ہے۔ تبدیلی کے لیے ہسپتال کو کال کریں۔',
  'We already have a request from this number. Call 1122 now.': 'اس نمبر سے درخواست پہلے ہی مل چکی ہے۔ ابھی 1122 پر کال کریں۔',
  'Too many requests are waiting. Call 1122 now.': 'بہت سی درخواستیں منتظر ہیں۔ ابھی 1122 پر کال کریں۔',
  'Too many requests from here. Call the emergency number now.': 'یہاں سے بہت زیادہ درخواستیں آئی ہیں۔ ابھی ایمرجنسی نمبر پر کال کریں۔',
  'Enter a phone number the crew can call.': 'ایسا فون نمبر لکھیں جس پر عملہ کال کر سکے۔',
  // Things that go wrong
  'You need a referral for this department.': 'اس شعبے کے لیے ڈاکٹر کی پرچی ضروری ہے۔', 'Enter a name.': 'نام لکھیں۔', 'Enter a valid phone number.': 'درست فون نمبر لکھیں۔',
  'To get texts, enter the full phone number with its country code, like +92 300 1234567.': 'ایس ایم ایس کے لیے ملک کے کوڈ کے ساتھ پورا نمبر لکھیں، جیسے ‎+92 300 1234567۔',
  'This link has ended. Links work only on the day of the visit.': 'یہ لنک ختم ہو چکا ہے۔ لنک صرف دورے کے دن کام کرتا ہے۔', 'That link isn’t valid.': 'یہ لنک درست نہیں ہے۔',
  '{name} is full for today.': '{name}: آج مزید جگہ نہیں ہے۔', '{name} isn’t taking new patients right now.': '{name}: ابھی نئے مریض نہیں لیے جا رہے۔', '{name} isn’t seeing patients today.': '{name}: آج مریض نہیں دیکھے جا رہے۔', '{name} has finished for today.': '{name}: آج کا وقت ختم ہو گیا ہے۔',
}
const PATTERNS = Object.keys(URDU).filter((k) => k.startsWith('{name} ')).map((k) => [k, k.slice(6)] as const)

/** How to say things in one language, including the hospital's own names. */
export function sayIn(language: Language, names: Record<string, string>): Say {
  const word = (text: string) => language === 'ur' ? URDU[text] ?? names[text] : undefined
  return (english, values = {}) => {
    let found = word(english) ?? english
    if (language === 'ur' && found === english) for (const [key, ending] of PATTERNS) if (english.endsWith(ending)) return sayIn(language, names)(key, { name: english.slice(0, -ending.length) })
    for (const [k, v] of Object.entries(values)) found = found.replaceAll(`{${k}}`, typeof v === 'string' ? word(v) ?? v : String(v))
    return found
  }
}

/** The hospital's names in Urdu. Empty when the hospital hasn't switched Urdu on. */
export function useNames() {
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => {
    const load = () => { api<Record<string, string>>('/names').then(setNames).catch(() => {}) } // the next try is soon
    load()
    const timer = setInterval(load, 5 * 60_000)
    return () => clearInterval(timer)
  }, [])
  return names
}

export const waitIn = (say: Say, w: { low: number; high: number }) => w.low < 5 ? say('up to {n} min', { n: w.high }) : w.low >= w.high ? say('{n} min', { n: w.high }) : say('{a} to {b} min', { a: w.low, b: w.high })
/** "Outpatients, ground floor". Each part is a name of its own. */
export const placeIn = (say: Say, language: Language, department: string, location: string) => language === 'ur' ? `${say(department)}، ${say(location)}` : `${department}, ${location.toLowerCase()}`
export const direction = (language: Language) => ({ lang: language, dir: language === 'ur' ? 'rtl' : 'ltr' }) as const
