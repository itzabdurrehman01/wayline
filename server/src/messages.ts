// Everything the hospital tells a patient, in each language. The Urdu is a
// draft: a fluent speaker should check it before real patients rely on it.
export type Language = 'en' | 'ur'
export type Facts = {
  person?: string | null; token?: string; queue?: string; room?: string | null; minutes?: number
  day?: string; time?: string; link?: string; app?: boolean; code?: string; video?: boolean; slot?: 'morning' | 'afternoon' | 'evening' | 'night'; shownTo?: string
}
type Words = (f: Facts) => [title: string, body: string]

const DAYS = { en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], ur: ['اتوار', 'پیر', 'منگل', 'بدھ', 'جمعرات', 'جمعہ', 'ہفتہ'] }
const MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ur: ['جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'دسمبر'],
}
export function dayText(day: string, language: Language) {
  const [y, m, d] = day.split('-').map(Number)
  return `${DAYS[language][new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTHS[language][m - 1]}`
}

const SLOT = { morning: 'صبح', afternoon: 'دوپہر', evening: 'شام', night: 'رات' }
const MESSAGES = {
  // A locked screen shows these to anyone nearby, so they never name the medicine.
  doses: {
    en: (f) => [f.person ? `Time for ${f.person}’s medicines` : 'Time for your medicines', `Open your ${f.slot} list and tick what was taken.`],
    ur: (f) => [f.person ? `${f.person} کی دوا کا وقت` : 'آپ کی دوا کا وقت', `${SLOT[f.slot!]} کی فہرست کھولیں اور جو دوا لی ہے اس پر نشان لگائیں۔`],
  },
  earlier: {
    en: (f) => [f.person ? `An earlier time for ${f.person}` : 'An earlier time is free', `${f.queue}, ${dayText(f.day!, 'en')} at ${f.time}. The first person to take it gets it.`],
    ur: (f) => [f.person ? `${f.person} کے لیے پہلے کا وقت` : 'پہلے کا وقت خالی ہوا ہے', `${f.queue}، ${dayText(f.day!, 'ur')}، وقت ${f.time}۔ جو پہلے لے گا، وقت اسی کا ہوگا۔`],
  },
  recordOpened: {
    en: (f) => ['Your shared record was opened', `The link you made for ${f.shownTo} was used. If that’s a surprise, stop the link.`],
    ur: (f) => ['آپ کا شیئر کیا ہوا ریکارڈ کھولا گیا', `${f.shownTo} کے لیے بنایا گیا لنک استعمال ہوا ہے۔ اگر آپ کو اس کی توقع نہ تھی تو لنک بند کر دیں۔`],
  },
  joined: {
    en: (f) => ['You’re in line', `Token ${f.token}, ${f.queue}. Follow your place: ${f.link}`],
    ur: (f) => ['آپ قطار میں ہیں', `ٹوکن ${f.token}، ${f.queue}۔ اپنی باری یہاں دیکھیں: ${f.link}`],
  },
  near: {
    en: (f) => [f.person ? `Almost ${f.person}’s turn` : 'Almost your turn', `Token ${f.token} is nearly up. ${f.video ? 'Keep your video visit open.' : 'Please be near the room.'}`],
    ur: (f) => [f.person ? `${f.person} کی باری قریب ہے` : 'آپ کی باری قریب ہے', `ٹوکن ${f.token} کی باری آنے والی ہے۔ براہِ کرم ${f.video ? 'ویڈیو معائنہ کھلا رکھیں' : 'کمرے کے قریب رہیں'}۔`],
  },
  called: {
    en: (f) => [f.person ? `It’s ${f.person}’s turn` : 'It’s your turn', f.video ? 'The doctor is ready. Open your video visit now.' : `Token ${f.token}, please go to ${f.room}.`],
    ur: (f) => [f.person ? `${f.person} کی باری آ گئی ہے` : 'آپ کی باری آ گئی ہے', f.video ? 'ڈاکٹر تیار ہیں۔ اپنا ویڈیو معائنہ ابھی کھولیں۔' : `ٹوکن ${f.token}، براہِ کرم ${f.room} میں جائیں۔`],
  },
  paused: {
    en: (f) => ['Your queue is paused', `${f.queue} is delayed. You keep your place.`],
    ur: (f) => ['آپ کی قطار رکی ہوئی ہے', `${f.queue} میں تاخیر ہے۔ آپ کی جگہ محفوظ ہے۔`],
  },
  arrived: {
    en: (f) => [`${f.queue} has arrived`, 'Patients are being seen now.'],
    ur: (f) => [`${f.queue} آ گئے ہیں`, 'اب مریضوں کو دیکھا جا رہا ہے۔'],
  },
  late: {
    en: (f) => [`${f.queue} is running late`, `Expect a delay of about ${f.minutes} minutes. You keep your place.`],
    ur: (f) => [`${f.queue} کو دیر ہو گئی ہے`, `تقریباً ${f.minutes} منٹ کی تاخیر متوقع ہے۔ آپ کی جگہ محفوظ ہے۔`],
  },
  moved: {
    en: (f) => [`${f.person ? `${f.person} is` : 'You’re'} now with ${f.queue}`, `The new token is ${f.token}. You don’t need to do anything.`],
    ur: (f) => [`${f.person ? `${f.person} کی` : 'آپ کی'} قطار بدل گئی ہے`, `اب قطار ${f.queue} کی ہے اور نیا ٹوکن ${f.token} ہے۔ آپ کو کچھ کرنے کی ضرورت نہیں۔`],
  },
  booked: {
    en: (f) => ['Your appointment is booked', `${f.queue}, ${dayText(f.day!, 'en')} at ${f.time}. ${f.video ? 'It’s by video: open Appointments in Wayline 15 minutes before.' : 'Please tell reception when you arrive.'}`],
    ur: (f) => ['آپ کی اپائنٹمنٹ طے ہو گئی ہے', `${f.queue}، ${dayText(f.day!, 'ur')}، وقت ${f.time}۔ ${f.video ? 'یہ ویڈیو پر ہے: 15 منٹ پہلے وے لائن میں اپائنٹمنٹس کھولیں۔' : 'پہنچنے پر استقبالیہ کو بتائیں۔'}`],
  },
  rebooked: {
    en: (f) => ['Your appointment has moved', `${f.queue}, now ${dayText(f.day!, 'en')} at ${f.time}. ${f.video ? 'It’s by video: open Appointments in Wayline 15 minutes before.' : 'Please tell reception when you arrive.'}`],
    ur: (f) => ['آپ کی اپائنٹمنٹ کا وقت بدل گیا ہے', `${f.queue}، اب ${dayText(f.day!, 'ur')}، وقت ${f.time}۔ ${f.video ? 'یہ ویڈیو پر ہے: 15 منٹ پہلے وے لائن میں اپائنٹمنٹس کھولیں۔' : 'پہنچنے پر استقبالیہ کو بتائیں۔'}`],
  },
  code: {
    en: (f) => ['Your Wayline code', `${f.code} turns on texts for this number. If you didn’t ask for it, ignore this.`],
    ur: (f) => ['آپ کا وے لائن کوڈ', `${f.code} سے اس نمبر پر ایس ایم ایس شروع ہوں گے۔ اگر آپ نے یہ نہیں مانگا تو اسے نظر انداز کریں۔`],
  },
  summary: {
    en: () => ['Your discharge summary is ready', 'Open your health record to read it.'],
    ur: () => ['آپ کی ڈسچارج سمری تیار ہے', 'پڑھنے کے لیے اپنا ہیلتھ ریکارڈ کھولیں۔'],
  },
  cancelled: {
    en: (f) => [f.person ? `${f.person}’s appointment was cancelled` : 'Your appointment was cancelled', `${f.queue}, ${dayText(f.day!, 'en')} at ${f.time}. ${f.app ? 'Book another time in the app, or call the hospital.' : 'Call the hospital to book another time.'}`],
    ur: (f) => [f.person ? `${f.person} کی اپائنٹمنٹ منسوخ ہو گئی ہے` : 'آپ کی اپائنٹمنٹ منسوخ ہو گئی ہے', `${f.queue}، ${dayText(f.day!, 'ur')}، وقت ${f.time}۔ ${f.app ? 'ایپ میں دوسرا وقت لیں یا ہسپتال کو فون کریں۔' : 'دوسرا وقت لینے کے لیے ہسپتال کو فون کریں۔'}`],
  },
  reminder: {
    en: (f) => [`${f.person ? `${f.person}’s` : 'Your'} appointment is at ${f.time}`, `${f.queue} is expecting you. If you’re running late, ${f.app ? 'tell us in the app' : 'call the hospital'}.`],
    ur: (f) => [`${f.person ? `${f.person} کی` : 'آپ کی'} اپائنٹمنٹ ${f.time} بجے ہے`, `${f.queue} آپ کے منتظر ہیں۔ دیر ہو رہی ہو تو ${f.app ? 'ایپ میں بتائیں' : 'ہسپتال کو فون کریں'}۔`],
  },
  result: {
    en: (f) => [`${f.person ? `${f.person}’s` : 'Your'} test result is ready`, 'Open your health record to see it.'],
    ur: (f) => [`${f.person ? `${f.person} کی` : 'آپ کی'} ٹیسٹ رپورٹ تیار ہے`, 'دیکھنے کے لیے اپنا ہیلتھ ریکارڈ کھولیں۔'],
  },
  corrected: {
    en: (f) => [`${f.person ? `${f.person}’s` : 'Your'} test result was corrected`, 'Open your health record to see it.'],
    ur: (f) => [`${f.person ? `${f.person} کی` : 'آپ کی'} ٹیسٹ رپورٹ درست کی گئی ہے`, 'دیکھنے کے لیے اپنا ہیلتھ ریکارڈ کھولیں۔'],
  },
  answered: {
    en: () => ['The hospital answered you', 'Open your questions to read it.'],
    ur: () => ['ہسپتال نے آپ کو جواب دیا ہے', 'پڑھنے کے لیے اپنے سوالات کھولیں۔'],
  },
  repeatReady: {
    en: (f) => [`${f.person ? `${f.person}’s` : 'Your'} medicine is approved`, 'Open your medicines and take a token for the pharmacy.'],
    ur: (f) => [`${f.person ? `${f.person} کی` : 'آپ کی'} دوا منظور ہو گئی ہے`, 'اپنی دوائیں کھولیں اور فارمیسی کا ٹوکن لیں۔'],
  },
  vaccine: {
    en: (f) => [`${f.person} has a vaccination due`, `From ${dayText(f.day!, 'en')}. Bring the vaccination card. It’s free.`],
    ur: (f) => [`${f.person} کے حفاظتی ٹیکے لگنے ہیں`, `${dayText(f.day!, 'ur')} سے۔ ٹیکوں کا کارڈ ساتھ لائیں۔ یہ مفت ہیں۔`],
  },
  repeatRefused: {
    en: () => ['The doctor replied about a medicine', 'Open your medicines to read what to do next.'],
    ur: () => ['ڈاکٹر نے دوا کے بارے میں جواب دیا ہے', 'آگے کیا کرنا ہے، یہ پڑھنے کے لیے اپنی دوائیں کھولیں۔'],
  },
} satisfies Record<string, Record<Language, Words>>

export type Kind = keyof typeof MESSAGES
export const wordsFor = (kind: Kind, language: Language, facts: Facts) => (MESSAGES[kind][language] as Words)(facts)

/** Worth a text. The rest only reach the app. Health news is never texted: a number can be mistyped or shared. */
export const TEXTED: ReadonlySet<Kind> = new Set(['joined', 'near', 'called', 'late', 'moved', 'booked', 'cancelled', 'reminder', 'vaccine'])
