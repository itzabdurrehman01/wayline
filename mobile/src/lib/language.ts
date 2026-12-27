// The app's words. English is the key, so anything missing falls back to it.
// The Urdu is a draft: have a fluent speaker check it before patients rely on it.
import { WORDS } from './words'

export type Language = 'en' | 'ur'
type Values = Record<string, string | number>

const URDU: Record<string, string> = {
  // Signing in
  'Join the queue from anywhere. We’ll tell you when to go in, and where to go next.': 'کہیں سے بھی قطار میں شامل ہوں۔ ہم بتائیں گے کہ کب اندر جانا ہے اور اس کے بعد کہاں۔',
  'This is a public demo. You’ll be an invented patient, and no details are needed.': 'یہ ایک عوامی ڈیمو ہے۔ آپ ایک فرضی مریض ہوں گے اور کسی معلومات کی ضرورت نہیں۔',
  'Start as a patient': 'مریض کے طور پر شروع کریں', 'Log in': 'لاگ اِن کریں', 'Create account': 'اکاؤنٹ بنائیں', 'Send code': 'کوڈ بھیجیں', 'Set new password': 'نیا پاس ورڈ رکھیں', 'Set a new password': 'نیا پاس ورڈ رکھیں',
  'Enter your email and we’ll send you a code.': 'اپنا ای میل لکھیں، ہم آپ کو ایک کوڈ بھیجیں گے۔', 'Your name': 'آپ کا نام', 'Email': 'ای میل', 'Phone (optional)': 'فون نمبر (ضروری نہیں)', '8-digit code': '8 ہندسوں کا کوڈ',
  'New password': 'نیا پاس ورڈ', 'Password': 'پاس ورڈ', 'Create an account': 'نیا اکاؤنٹ بنائیں', 'More ways to log in': 'لاگ اِن کے دوسرے طریقے', 'Forgot password': 'پاس ورڈ بھول گئے', 'Send another code': 'دوسرا کوڈ بھیجیں', 'Back to log in': 'لاگ اِن پر واپس',
  'If {email} has an account, a code is on its way. It works for 15 minutes.': 'اگر {email} کا اکاؤنٹ ہے تو کوڈ بھیج دیا گیا ہے۔ یہ 15 منٹ تک کام کرے گا۔', 'Password changed. Log in with your new one.': 'پاس ورڈ بدل گیا۔ نئے پاس ورڈ سے لاگ اِن کریں۔',
  'This app is for patients. Staff use the Wayline website.': 'یہ ایپ مریضوں کے لیے ہے۔ عملہ وے لائن کی ویب سائٹ استعمال کرے۔',
  // Page titles and home
  'Scan to check in': 'آمد درج کرنے کے لیے سکین کریں', 'Choose a time': 'وقت چنیں', 'Past visits': 'پچھلے دورے', 'Health record': 'ہیلتھ ریکارڈ', 'Bills': 'بل', 'Your family': 'آپ کا خاندان', 'Settings': 'ترتیبات', 'Log out': 'لاگ آؤٹ',
  'You’re offline. Your place is safe, but this may be out of date.': 'آپ آف لائن ہیں۔ آپ کی جگہ محفوظ ہے، مگر یہ معلومات پرانی ہو سکتی ہیں۔',
  'The visit': 'آج کا دورہ', 'Today’s visit is finished': 'آج کا دورہ مکمل ہو گیا', 'Advice from {name}': '{name} کا مشورہ',
  // Video visits, alerts and paying online
  'online': 'آن لائن',
  'Pay on the website': 'ویب سائٹ پر ادائیگی کریں',
  'Open the video visit': 'ویڈیو معائنہ کھولیں',
  'The doctor is ready': 'ڈاکٹر تیار ہیں',
  'Open your video visit now.': 'اپنا ویڈیو معائنہ ابھی کھولیں۔',
  'Keep this page open. The doctor will call you by video.': 'یہ صفحہ کھلا رکھیں۔ ڈاکٹر آپ کو ویڈیو پر بلائیں گے۔',
  'Video visit': 'ویڈیو معائنہ',
  'No video visit is open.': 'کوئی ویڈیو معائنہ کھلا نہیں ہے۔',
  'When the doctor finishes, the visit appears in your health record.': 'ڈاکٹر کے فارغ ہونے پر یہ معائنہ آپ کے صحت کے ریکارڈ میں آ جاتا ہے۔',
  'Sound and picture go straight between you and the doctor. Nothing is recorded.': 'آواز اور تصویر سیدھی آپ اور ڈاکٹر کے درمیان جاتی ہے۔ کچھ بھی ریکارڈ نہیں ہوتا۔',
  'To see the other side, open the doctor’s portal in another window. The sample doctor doesn’t appear on camera.': 'دوسری طرف دیکھنے کے لیے ڈاکٹر کا پورٹل دوسری ونڈو میں کھولیں۔ نمونے کے ڈاکٹر کیمرے پر نہیں آتے۔',
  'How': 'کیسے',
  'At the hospital': 'ہسپتال میں',
  'By video': 'ویڈیو پر',
  'Join by video': 'ویڈیو پر شامل ہوں',
  'Open Appointments 15 minutes before your time and press “Join by video”. You need a camera and a microphone.': 'اپنے وقت سے 15 منٹ پہلے اپائنٹمنٹس کھولیں اور ”ویڈیو پر شامل ہوں“ دبائیں۔ آپ کو کیمرا اور مائیکروفون چاہیے۔',
  'In the demo you can join a video visit at once. Normally it opens 15 minutes before.': 'ڈیمو میں آپ ویڈیو معائنہ فوراً کھول سکتے ہیں۔ عام طور پر یہ 15 منٹ پہلے کھلتا ہے۔',
  'This doctor doesn’t see patients by video.': 'یہ ڈاکٹر ویڈیو پر مریض نہیں دیکھتے۔',
  'Your video visit opens 15 minutes before its time.': 'آپ کا ویڈیو معائنہ وقت سے 15 منٹ پہلے کھلتا ہے۔',
  'This video visit isn’t open.': 'یہ ویڈیو معائنہ کھلا نہیں ہے۔',
  'Allow the camera and microphone when your browser asks.': 'براؤزر پوچھے تو کیمرے اور مائیکروفون کی اجازت دیں۔',
  'Opening the video visit…': 'ویڈیو معائنہ کھل رہا ہے…',
  'Waiting for the other person to join.': 'دوسرے فرد کے شامل ہونے کا انتظار ہے۔',
  'Connecting…': 'رابطہ ہو رہا ہے…',
  'Connected': 'رابطہ ہو گیا',
  'The video visit was opened in another window.': 'ویڈیو معائنہ دوسری ونڈو میں کھولا گیا ہے۔',
  'You left the video. The visit is still open.': 'آپ ویڈیو سے نکل گئے۔ معائنہ اب بھی کھلا ہے۔',
  'Your browser blocked the camera or microphone. Allow them for this site, then try again.': 'براؤزر نے کیمرا یا مائیکروفون روک دیا ہے۔ اس سائٹ کو اجازت دے کر دوبارہ کوشش کریں۔',
  'No microphone was found. Connect one, then try again.': 'مائیکروفون نہیں ملا۔ لگا کر دوبارہ کوشش کریں۔',
  'The two networks couldn’t connect. Try another connection, or carry on by phone.': 'دونوں نیٹ ورک نہیں جڑ سکے۔ دوسرا کنکشن آزمائیں، یا فون پر بات کریں۔',
  'Your camera': 'آپ کا کیمرا',
  'Join again': 'دوبارہ شامل ہوں',
  'Mute': 'آواز بند کریں',
  'Unmute': 'آواز کھولیں',
  'Turn camera off': 'کیمرا بند کریں',
  'Turn camera on': 'کیمرا کھولیں',
  'Leave the video': 'ویڈیو سے نکلیں',
  'Alerts on this device': 'اس ڈیوائس پر اطلاعات',
  'Get told when it’s your turn, even after you close this page.': 'یہ صفحہ بند کرنے کے بعد بھی اپنی باری کی اطلاع پائیں۔',
  'This browser can’t show alerts. On an iPhone, add Wayline to your home screen first.': 'یہ براؤزر اطلاعات نہیں دکھا سکتا۔ آئی فون پر پہلے وے لائن کو ہوم سکرین پر لگائیں۔',
  'Turn off alerts': 'اطلاعات بند کریں',
  'Checking your payment…': 'آپ کی ادائیگی دیکھی جا رہی ہے…',
  'Your payment hasn’t arrived yet. If you paid, it appears here within a few minutes. Don’t pay again.': 'آپ کی ادائیگی ابھی نہیں پہنچی۔ اگر آپ نے ادا کر دیا ہے تو چند منٹ میں یہاں آ جائے گی۔ دوبارہ ادا نہ کریں۔',
  'The payment service isn’t answering. Try again soon, or pay at the cashier.': 'ادائیگی کی سروس جواب نہیں دے رہی۔ تھوڑی دیر بعد کوشش کریں، یا کیشیئر پر ادا کریں۔',
  'Go to {room}': '{room} میں جائیں', 'It’s your turn. The staff are expecting you.': 'آپ کی باری ہے۔ عملہ آپ کا منتظر ہے۔', 'You’re being seen': 'آپ کا معائنہ ہو رہا ہے',
  'Your turn was skipped': 'آپ کی باری گزر گئی', 'Ask the staff to put you back in the queue.': 'عملے سے کہیں کہ آپ کو دوبارہ قطار میں ڈال دیں۔',
  'Booked for {time}': '{time} کی اپائنٹمنٹ', 'You’re checked in. Your turn comes close to that time.': 'آپ کی آمد درج ہو گئی ہے۔ آپ کی باری اسی وقت کے قریب آئے گی۔',
  'You’re next': 'اگلی باری آپ کی ہے', '1 person ahead of you': 'آپ سے پہلے 1 شخص ہے', '{n} people ahead of you': 'آپ سے پہلے {n} لوگ ہیں', 'The queue is paused. You keep your place.': 'قطار رکی ہوئی ہے۔ آپ کی جگہ محفوظ ہے۔',
  'When you arrive, scan the poster or tell reception. You won’t be called before you check in.': 'پہنچنے پر پوسٹر سکین کریں یا استقبالیہ کو بتائیں۔ آمد درج ہونے سے پہلے آپ کو نہیں بلایا جائے گا۔',
  'Leave the queue? You’ll lose token {token}.': 'قطار چھوڑ دیں؟ ٹوکن {token} ختم ہو جائے گا۔', 'Leave the queue': 'قطار چھوڑیں', 'Keep my place': 'میری جگہ رہنے دیں',
  'The doctor is here': 'ڈاکٹر موجود ہیں', 'The doctor is running about {n} min late': 'ڈاکٹر تقریباً {n} منٹ دیر سے آئیں گے', 'The doctor isn’t here yet. Hours today: {a} to {b}': 'ڈاکٹر ابھی نہیں آئے۔ آج کے اوقات: {a} سے {b}', 'The doctor isn’t here yet': 'ڈاکٹر ابھی نہیں آئے',
  'Up to {n} min': '{n} منٹ تک', 'About {n} min': 'تقریباً {n} منٹ', 'About {a} to {b} min': 'تقریباً {a} سے {b} منٹ',
  'You’re offline. This is from {time}. Your place is safe.': 'آپ آف لائن ہیں۔ یہ معلومات {time} کی ہیں۔ آپ کی جگہ محفوظ ہے۔',
  'Waiting for a signal: {what}': 'سگنل کا انتظار ہے: {what}', 'We’ll send it as soon as you’re connected.': 'رابطہ ہوتے ہی ہم اسے بھیج دیں گے۔', 'Undo': 'واپس لیں', 'This couldn’t be done: {what}': 'یہ نہیں ہو سکا: {what}', 'It was from another day.': 'یہ کسی اور دن کا تھا۔',
  '{n} min late for {name}': '{name} کے لیے {n} منٹ دیر', 'Cancel {name}, {day}': '{name}، {day} کی منسوخی', 'Leave the queue for {name}': '{name} کی قطار چھوڑنا',
  // Joining and booking
  'Who would you like to see?': 'آپ کس سے ملنا چاہتے ہیں؟', 'Not working today': 'آج چھٹی ہے', 'Finished for today': 'آج کا وقت ختم ہو گیا', 'Full for today': 'آج جگہ نہیں ہے', 'Paused': 'رکا ہوا', 'Closed': 'بند',
  '{n} waiting. {wait}': '{n} لوگ منتظر۔ {wait}', 'Next appointment: today at {time}': 'اگلی اپائنٹمنٹ: آج {time}', 'Next appointment: {day} at {time}': 'اگلی اپائنٹمنٹ: {day}، {time}', 'Join now': 'شامل ہوں', 'Book': 'وقت لیں',
  'Already at the hospital?': 'کیا آپ ہسپتال میں ہیں؟', 'Scan a poster to join': 'شامل ہونے کے لیے پوسٹر سکین کریں', 'For {name}': '{name} کے لیے',
  'There are no free times in the next two weeks. You can still join the queue on the day.': 'اگلے دو ہفتوں میں کوئی وقت خالی نہیں۔ آپ اسی دن قطار میں شامل ہو سکتے ہیں۔', 'Day': 'دن', 'Time': 'وقت',
  'Check in when you arrive and you’ll go next once your time comes. If you’re more than 15 minutes late, you join the end of the line, unless you tell us in the app.': 'پہنچنے پر آمد درج کریں، آپ کا وقت آتے ہی اگلی باری آپ کی ہو گی۔ اگر آپ 15 منٹ سے زیادہ دیر سے آئے تو آپ قطار کے آخر میں ہوں گے، سوائے اس کے کہ ایپ میں بتا دیں۔',
  'Move to {day} at {time}': '{day}، {time} پر منتقل کریں', 'Book {day} at {time}': '{day}، {time} کا وقت لیں', 'Go back': 'واپس جائیں',
  'Appointment': 'اپائنٹمنٹ', 'Appointments': 'اپائنٹمنٹس', 'Today at {time}': 'آج {time}', '{day} at {time}': '{day}، {time}',
  'Your time has passed. Check in when you arrive and you’ll join the end of the line.': 'آپ کا وقت گزر گیا ہے۔ پہنچنے پر آمد درج کریں، آپ قطار کے آخر میں شامل ہوں گے۔', 'We’ve told them you’re about {n} min late. Your turn is kept.': 'ہم نے بتا دیا ہے کہ آپ تقریباً {n} منٹ دیر سے آئیں گے۔ آپ کی باری محفوظ ہے۔',
  'How late will you be?': 'آپ کو کتنی دیر ہو گی؟', '{n} min': '{n} منٹ', 'Cancel this appointment? Someone else can then take the time.': 'یہ اپائنٹمنٹ منسوخ کریں؟ پھر یہ وقت کوئی اور لے سکے گا۔', 'Cancel appointment': 'اپائنٹمنٹ منسوخ کریں', 'Keep it': 'رہنے دیں',
  'Add to calendar': 'کیلنڈر میں ڈالیں', 'I’m running late': 'مجھے دیر ہو رہی ہے', 'Move': 'وقت بدلیں', 'Cancel': 'منسوخ کریں',
  // The visit
  'Done': 'مکمل', 'You are here': 'آپ یہاں ہیں', 'Your turn': 'آپ کی باری', 'Being seen': 'معائنہ جاری', 'Skipped': 'باری گزر گئی', 'Missed': 'باری نکل گئی', 'Left the queue': 'قطار چھوڑ دی', 'Later': 'بعد میں',
  'How was your visit?': 'آپ کا تجربہ کیسا رہا؟', 'Very bad': 'بہت برا', 'Bad': 'برا', 'Fine': 'ٹھیک', 'Good': 'اچھا', 'Very good': 'بہت اچھا', 'Thank you. The hospital sees your score without your name.': 'شکریہ۔ ہسپتال کو نمبر آپ کے نام کے بغیر دکھائی دیتا ہے۔',
  'Share with family': 'خاندان کو بھیجیں', 'Follow my hospital visit': 'میرا ہسپتال کا دورہ یہاں دیکھیں', 'Link copied. It works until midnight and never shows your name.': 'لنک کاپی ہو گیا۔ یہ آدھی رات تک کام کرتا ہے اور آپ کا نام کبھی نہیں دکھاتا۔', 'Couldn’t share it. The link is {link}': 'بھیجا نہیں جا سکا۔ لنک یہ ہے: {link}',
  'Your visits will appear here after you join a queue.': 'قطار میں شامل ہونے کے بعد آپ کے دورے یہاں نظر آئیں گے۔', 'Advice: {text}': 'مشورہ: {text}',
  'Phone': 'فون', 'Emergency': 'ایمرجنسی', 'Me': 'میں', 'Edit family': 'خاندان میں تبدیلی', 'Add family': 'خاندان شامل کریں',
  // Scanning
  'Wayline needs the camera to read the check-in poster. You can also check in at reception.': 'پوسٹر پڑھنے کے لیے کیمرے کی اجازت چاہیے۔ آپ استقبالیہ پر بھی آمد درج کرا سکتے ہیں۔', 'Allow camera': 'کیمرے کی اجازت دیں',
  'Point the camera at the poster by your waiting area.': 'کیمرہ انتظار گاہ کے پاس لگے پوسٹر کی طرف کریں۔', 'Point the camera at the poster by your waiting area to check in {name}.': '{name} کی آمد درج کرنے کے لیے کیمرہ انتظار گاہ کے پاس لگے پوسٹر کی طرف کریں۔', 'Scan again': 'دوبارہ سکین کریں',
  // Family
  'People you look after': 'جن کا آپ خیال رکھتے ہیں', 'Add a child or a parent to join queues and book for them from this phone. Each person gets their own place in line.': 'بچے یا والدین کو شامل کریں تاکہ اسی فون سے ان کے لیے قطار میں شامل ہوں یا وقت لیں۔ ہر فرد کی قطار میں اپنی جگہ ہوتی ہے۔',
  'Remove {name}? Their past visits stay in your list.': '{name} کو ہٹا دیں؟ ان کے پچھلے دورے آپ کی فہرست میں رہیں گے۔', 'Remove': 'ہٹائیں', 'Keep': 'رہنے دیں', 'Remove {name}': '{name} کو ہٹائیں', 'Their full name': 'ان کا پورا نام', 'Add person': 'شامل کریں',
  // Bills
  'No bills yet. After you see a doctor, the cost appears here.': 'ابھی کوئی بل نہیں۔ ڈاکٹر سے ملنے کے بعد خرچ یہاں نظر آئے گا۔', 'Price to follow': 'قیمت بعد میں', 'Discount': 'رعایت', '{name} pays {n}%': '{name} {n}% ادا کرے گا',
  'Refund by {way}': 'رقم واپس: {way}', 'Paid by {way}': 'ادائیگی: {way}', 'cash': 'نقد', 'card': 'کارڈ', 'online (test)': 'آن لائن (آزمائشی)', 'The hospital owes you': 'ہسپتال نے آپ کو دینے ہیں', 'Left to pay': 'باقی رقم', 'So far': 'اب تک', 'Paid in full': 'مکمل ادا ہو گیا',
  'Your visit isn’t finished, so this may change.': 'آپ کا دورہ ابھی مکمل نہیں ہوا، اس لیے یہ رقم بدل سکتی ہے۔', 'Pay at the cashier.': 'کیشیئر پر ادا کریں۔', 'This is a pretend payment for the demo. No money moves, and you won’t be asked for a card.': 'یہ ڈیمو کے لیے فرضی ادائیگی ہے۔ کوئی رقم منتقل نہیں ہوتی اور کارڈ نہیں مانگا جائے گا۔',
  'Pay {money} in test mode': '{money} کی آزمائشی ادائیگی کریں', 'Not now': 'ابھی نہیں', 'Pay online': 'آن لائن ادا کریں', 'To pay': 'واجب الادا', 'See the bill': 'بل دیکھیں',
  // Emergency and wards
  'You’re in line': 'آپ قطار میں ہیں',
  'The sickest people are seen first, so the order can change. Tell staff at once if you feel worse.': 'زیادہ بیمار لوگوں کو پہلے دیکھا جاتا ہے، اس لیے ترتیب بدل سکتی ہے۔ طبیعت بگڑے تو فوراً عملے کو بتائیں۔',
  'You’re staying in hospital': 'آپ ہسپتال میں داخل ہیں',

  'Waiting for a bed': 'بستر کا انتظار ہے',
  'A nurse will take you there when it’s ready.': 'تیار ہوتے ہی نرس آپ کو وہاں لے جائے گی۔',
  'Visitors can come from {a} to {b}, up to {n} at a time. They get a pass at reception.': 'ملاقات کا وقت {a} سے {b} تک ہے، ایک وقت میں زیادہ سے زیادہ {n} افراد۔ پاس استقبالیہ سے ملتا ہے۔',
  'Hospital stay, {a} to {b}': 'ہسپتال میں قیام، {a} سے {b}',
  'Medicines at home': 'گھر پر دوائیں',
  'Advice': 'مشورہ',
  'Written by {name}': 'تحریر: {name}',
  // Health record. What doctors wrote is never translated.
  'This is a public demo, where any visitor can play the doctor. Please add only invented details.': 'یہ ایک عوامی ڈیمو ہے جہاں کوئی بھی ڈاکٹر بن سکتا ہے۔ براہِ کرم صرف فرضی معلومات لکھیں۔', 'Hospital number {n}. Reception can find your file with it.': 'ہسپتال نمبر {n}۔ استقبالیہ اس سے آپ کی فائل ڈھونڈ سکتا ہے۔',
  'What staff wrote, including medicine directions, is shown exactly as they wrote it.': 'عملے کی لکھی ہوئی باتیں، جیسے دوا لینے کا طریقہ، بالکل ویسے ہی دکھائی جاتی ہیں جیسے لکھی گئیں۔ سمجھ نہ آئے تو فارمیسی سے پوچھیں۔',
  'Born {day}': 'پیدائش {day}', 'Date of birth not added yet': 'تاریخِ پیدائش ابھی نہیں لکھی گئی', 'blood group {group}': 'بلڈ گروپ {group}', 'Change details': 'معلومات بدلیں', 'Add date of birth': 'تاریخِ پیدائش لکھیں',
  'Test results': 'ٹیسٹ کے نتائج', 'A value outside the usual range isn’t always a problem. Ask your doctor what it means for you.': 'معمول سے باہر نتیجہ ہمیشہ مسئلہ نہیں ہوتا۔ اپنے ڈاکٹر سے پوچھیں کہ اس کا آپ کے لیے کیا مطلب ہے۔', 'Prescribed medicines': 'تجویز کردہ ادویات', 'What doctors found': 'ڈاکٹروں کی تشخیص',
  'Latest readings': 'تازہ ترین پیمائش', 'Blood pressure': 'بلڈ پریشر', 'Temperature': 'درجہ حرارت', 'Pulse': 'نبض', 'Oxygen': 'آکسیجن', 'Weight': 'وزن', '{n} per min': '{n} فی منٹ', 'Taken {day}': '{day} کو لی گئی',
  'Who opened this record': 'یہ ریکارڈ کس نے کھولا', 'Nobody at the hospital has opened it.': 'ہسپتال میں کسی نے اسے نہیں کھولا۔', 'Last on {day}': 'آخری بار {day}', 'Last on {day}, {n} times in all': 'آخری بار {day}، کل {n} بار', 'Only staff looking after you that day can open it.': 'صرف وہی عملہ اسے کھول سکتا ہے جو اس دن آپ کی دیکھ بھال کر رہا ہو۔',
  'Write the date as day/month/year, like 25/3/1990.': 'تاریخ دن/مہینہ/سال کی شکل میں لکھیں، جیسے 25/3/1990۔', 'Date of birth (day/month/year)': 'تاریخِ پیدائش (دن/مہینہ/سال)', 'Sex': 'جنس', 'Female': 'خاتون', 'Male': 'مرد', 'Other': 'دیگر', 'female': 'خاتون', 'male': 'مرد', 'other': 'دیگر', 'Save details': 'معلومات محفوظ کریں',
  'Tell your doctors': 'اپنے ڈاکٹروں کو بتائیں', 'Allergies': 'الرجی', 'Long-term conditions': 'پرانی بیماریاں', 'Medicines you take': 'آپ جو ادویات لیتے ہیں', 'None added': 'کچھ نہیں لکھا گیا', 'Added by the hospital': 'ہسپتال نے شامل کیا',
  'Allergy': 'الرجی', 'Condition': 'بیماری', 'Medicine': 'دوا', 'Name': 'نام', 'What happens (optional)': 'کیا ہوتا ہے (ضروری نہیں)', 'Detail (optional)': 'تفصیل (ضروری نہیں)', 'Save': 'محفوظ کریں', 'Add something': 'کچھ شامل کریں',
  'Today': 'آج', 'Collected': 'وصول ہو گئی', 'Not given': 'نہیں دی گئی', 'Collect it at the pharmacy': 'فارمیسی سے لے لیں', 'Not collected': 'وصول نہیں کی گئی', 'Waiting for the laboratory': 'لیبارٹری کا انتظار ہے', 'Not done': 'نہیں ہوا', 'Outside the usual': 'معمول سے باہر', 'Usual': 'معمول',
  'The laboratory corrected this result.': 'لیبارٹری نے یہ نتیجہ درست کیا ہے۔', 'Your tests': 'آپ کے ٹیسٹ', 'Your medicines': 'آپ کی ادویات', 'Open health record': 'ہیلتھ ریکارڈ کھولیں',
  // Settings
  'Language': 'زبان', 'This Urdu is a draft. If something isn’t clear, ask the staff.': 'یہ اردو ترجمہ ابھی ابتدائی ہے۔ کوئی بات واضح نہ ہو تو عملے سے پوچھیں۔', 'Text size': 'حروف کا سائز', 'Normal': 'عام', 'Large': 'بڑا',
  'Text messages': 'ایس ایم ایس', 'Get a text when your turn is near, when you’re called and about your appointments. Health results are never texted.': 'باری قریب ہونے پر، بلائے جانے پر اور اپائنٹمنٹ کے بارے میں ایس ایم ایس پائیں۔ ٹیسٹ کے نتائج کبھی ایس ایم ایس نہیں کیے جاتے۔',
  'Home screen': 'پہلی سکرین', 'Everything': 'سب کچھ', 'Only what I need now': 'صرف ابھی کی ضرورت',
  'We sent a code to {phone}. Enter it to turn on texts.': 'ہم نے {phone} پر کوڈ بھیجا ہے۔ ایس ایم ایس شروع کرنے کے لیے اسے لکھیں۔', '6-digit code': '6 ہندسوں کا کوڈ', 'Confirm number': 'نمبر کی تصدیق کریں', 'Use another number': 'دوسرا نمبر لکھیں',
  'Wait a minute before asking for another code.': 'دوسرا کوڈ مانگنے سے پہلے ایک منٹ انتظار کریں۔', 'We couldn’t text that number. Check it and try again.': 'اس نمبر پر ایس ایم ایس نہیں جا سکا۔ نمبر دیکھ کر دوبارہ کوشش کریں۔', 'That code is wrong or has expired. Ask for a new one.': 'کوڈ غلط ہے یا اس کا وقت ختم ہو گیا ہے۔ نیا کوڈ مانگیں۔',
  'This is a demo, so no text is really sent.': 'یہ ایک ڈیمو ہے، اس لیے کوئی ایس ایم ایس نہیں بھیجا جاتا۔', 'Mobile number with country code': 'ملک کے کوڈ کے ساتھ موبائل نمبر', 'Turn on texts': 'ایس ایم ایس شروع کریں', 'Turn off texts': 'ایس ایم ایس بند کریں', 'Texts go to {phone}.': 'ایس ایم ایس {phone} پر آئیں گے۔',
  // Things that go wrong
  'Can’t reach the hospital. Check your connection.': 'ہسپتال سے رابطہ نہیں ہو رہا۔ اپنا انٹرنیٹ دیکھیں۔', 'Something went wrong. Try again.': 'کچھ غلط ہو گیا۔ دوبارہ کوشش کریں۔', 'That email and password don’t match.': 'ای میل اور پاس ورڈ مطابقت نہیں رکھتے۔', 'That email already has an account. Log in instead.': 'اس ای میل کا اکاؤنٹ پہلے سے ہے۔ لاگ اِن کریں۔',
  'Enter a valid email address.': 'درست ای میل لکھیں۔', 'Enter a name.': 'نام لکھیں۔', 'Enter a valid phone number.': 'درست فون نمبر لکھیں۔', 'Use at least 8 characters for the password.': 'پاس ورڈ کم از کم 8 حروف کا رکھیں۔',
  'To get texts, enter the full phone number with its country code, like +92 300 1234567.': 'ایس ایم ایس کے لیے ملک کے کوڈ کے ساتھ پورا نمبر لکھیں، جیسے ‎+92 300 1234567۔', 'You need a referral for this department.': 'اس شعبے کے لیے ڈاکٹر کی پرچی ضروری ہے۔', 'This QR code isn’t from this hospital.': 'یہ کیو آر کوڈ اس ہسپتال کا نہیں ہے۔',
  'That time isn’t free any more. Choose another.': 'یہ وقت اب خالی نہیں رہا۔ کوئی اور چنیں۔', 'That appointment is no longer booked.': 'یہ اپائنٹمنٹ اب موجود نہیں۔', 'You can say you’re late only on the day, before your time has passed.': 'دیر کی اطلاع صرف اسی دن، وقت گزرنے سے پہلے دی جا سکتی ہے۔',
  '{name} is full for today.': '{name}: آج مزید جگہ نہیں ہے۔', '{name} isn’t taking new patients right now.': '{name}: ابھی نئے مریض نہیں لیے جا رہے۔', '{name} isn’t seeing patients today.': '{name}: آج مریض نہیں دیکھے جا رہے۔', '{name} has finished for today.': '{name}: آج کا وقت ختم ہو گیا ہے۔',
  // Your data
  'Your data': 'آپ کا ڈیٹا',
  'Open': 'کھولیں',
  'Choose who can read your health record, take a copy, or close your account.': 'چنیں کہ آپ کا ہیلتھ ریکارڈ کون پڑھ سکتا ہے، نقل لیں، یا اکاؤنٹ بند کریں۔',
  'Share with other clinics': 'دوسرے کلینکس کے ساتھ شیئر کریں',
  'Clinics and laboratories connected to this hospital can read this health record only if you allow it. You can stop at any time.': 'اس ہسپتال سے جڑے کلینک اور لیبارٹریاں یہ ہیلتھ ریکارڈ صرف آپ کی اجازت سے پڑھ سکتی ہیں۔ آپ کسی بھی وقت اجازت ختم کر سکتے ہیں۔',
  'Allow': 'اجازت دیں',
  'Don’t allow': 'اجازت نہ دیں',
  '{name} read it, last on {day}': '{name} نے اسے پڑھا، آخری بار {day}',
  'No other system has read it.': 'کسی اور نظام نے اسے نہیں پڑھا۔',
  'A copy of everything': 'ہر چیز کی نقل',
  'See, print or download what the hospital keeps about you and your family. The link works for 10 minutes.': 'ہسپتال کے پاس آپ اور آپ کے گھر والوں کا جو ریکارڈ ہے اسے دیکھیں، پرنٹ کریں یا ڈاؤن لوڈ کریں۔ لنک 10 منٹ تک کام کرتا ہے۔',
  'Open my copy': 'میری نقل کھولیں',
  'Your choices so far': 'اب تک کے آپ کے فیصلے',
  'Sharing with other health systems': 'دوسرے طبی نظاموں کے ساتھ شیئر کرنا',
  'Yes': 'ہاں',
  'No': 'نہیں',
  'Close your account': 'اپنا اکاؤنٹ بند کریں',
  'Your login, contact details, family list and coming appointments are removed. Hospitals must keep health records for some years, so the record of your care stays there without your account.': 'آپ کا لاگ اِن، رابطے کی معلومات، گھر والوں کی فہرست اور آنے والی اپائنٹمنٹس ہٹا دی جائیں گی۔ ہسپتالوں کو ہیلتھ ریکارڈ کچھ سال رکھنا ہوتا ہے، اس لیے آپ کے علاج کا ریکارڈ اکاؤنٹ کے بغیر وہیں رہے گا۔',
  'This hospital erases them {n} years after the last visit.': 'یہ ہسپتال آخری دورے کے {n} سال بعد انہیں مٹا دیتا ہے۔',
  'Close my account': 'میرا اکاؤنٹ بند کریں',
  'This can’t be undone.': 'یہ واپس نہیں ہو سکتا۔',
  'Close it for good': 'ہمیشہ کے لیے بند کریں',
  'Keep my account': 'میرا اکاؤنٹ رہنے دیں',
  'Someone on this account is in a queue or on a ward. Close it after the visit.': 'اس اکاؤنٹ کا کوئی فرد ابھی قطار یا وارڈ میں ہے۔ دورے کے بعد بند کریں۔',
  'That password isn’t right.': 'یہ پاس ورڈ درست نہیں ہے۔',
}
const PATTERNS = Object.keys(URDU).filter((k) => k.startsWith('{name} i') || k.startsWith('{name} has')).map((k) => [k, k.slice(6)] as const)
const DAYS = { en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], ur: ['اتوار', 'پیر', 'منگل', 'بدھ', 'جمعرات', 'جمعہ', 'ہفتہ'] }
const MONTHS = { en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], ur: ['جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'دسمبر'] }

// Every screen redraws through useSession when these change.
export const speech = { language: 'en' as Language, names: {} as Record<string, string>, scale: 1 }
export const isUrdu = () => speech.language === 'ur'

const word = (text: string) => isUrdu() ? URDU[text] ?? speech.names[text] ?? WORDS[text] : undefined
/** Says something in the chosen language, including the hospital's own names. */
export function t(english: string, values: Values = {}): string {
  let found = word(english)
  if (!found && isUrdu()) for (const [key, ending] of PATTERNS) if (english.endsWith(ending)) return t(key, { name: english.slice(0, -ending.length) })
  found ??= english
  for (const [k, v] of Object.entries(values)) found = found.replaceAll(`{${k}}`, typeof v === 'string' ? word(v) ?? v : String(v))
  return found
}
/** "Outpatients, ground floor". Each part is a name of its own. */
export const place = (name: string, location: string) => isUrdu() ? `${t(name)}، ${t(location)}` : `${name}, ${location.toLowerCase()}`
export const comma = () => isUrdu() ? '، ' : ', '

/** "Mon 4 Jan". Written out by hand because phones differ in the date formats they include. */
export function dayName(day: string, weekday = true) {
  const [y, m, d] = day.split('-').map(Number)
  return `${weekday ? `${DAYS[speech.language][new Date(y, m - 1, d, 12).getDay()]} ` : ''}${d} ${MONTHS[speech.language][m - 1]}`
}
