import Shell from './Shell'
import { useI18n } from './i18n'

const EMAIL = 'customerservice@axiomacademyeg.com'
const UPDATED = '8 November 2026'

type Section = { h: string; p?: string; list?: string[] }
type Doc = { title: string; intro: string; sections: Section[] }

const PRIVACY: Record<'en' | 'ar', Doc> = {
  en: {
    title: 'Privacy policy',
    intro: `This policy explains what Axiom Academy collects through our website, app and WhatsApp, and how we use it. Last updated ${UPDATED}.`,
    sections: [
      { h: 'What we collect', list: [
        'Account details: your name, email, phone number and time zone. If you sign in with Apple, Google or Facebook, we receive your name and email from them.',
        'Your studies: subjects, exam dates, bookings, sessions, assignments and the files you share with us.',
        'Messages you send us on WhatsApp or in the app, including voice notes.',
        'Device push notification tokens (Firebase Cloud Messaging / Apple Push Notification service) so we can send you session, exam and payment reminders.',
        'Payment records: amounts, status and the payment screenshots you send. Card payments go through Ziina, and we never see or store your card details.',
        'Session recordings, made on Zoom.',
      ] },
      { h: 'How we use it', list: [
        'To match you with a tutor, arrange and run your sessions, and send reminders, links and recordings.',
        'To send exam study reminders and referral session credits.',
        'To prepare quotes, send payment links and confirm payments.',
        'To answer your messages. Some replies and file summaries are prepared with AI tools.',
      ] },
      { h: 'Who we share it with', p: 'We don’t sell your data. Our website and app measure funnel events (CompleteRegistration, AddSubject, UploadMaterial, SubmitAssignmentRequest, Schedule, and confirmed Purchase) and may send hashed identifiers (SHA-256 email and phone) via the Meta Conversions API and Custom Audiences to measure our ads; this never includes your study files, grades or message text, and on iOS respects your App Tracking Transparency choice. Your tutor sees only what they need for your lessons, such as your materials and academic questions. Tutors never get your contact details. These services process data for us: Supabase (accounts and database), Zoom (sessions and recordings), Apple & Google (sign-in and push notifications), Meta (sign-in, ad measurement and WhatsApp messages), Anthropic (AI), Resend (email), Ziina (payments) and Cloudflare (website).' },
      { h: 'WhatsApp ad measurement', p: 'If you start a WhatsApp conversation from our ad, we store the ad click identifier and link it to a tutoring booking made in that chat. We may send Meta that identifier, the time and the amount and currency of your first confirmed tutoring payment to measure our ads. This does not include your messages, study files, payment receipt, name, email or phone number. You can opt out of advertising measurement anytime from Profile in the app or by contacting us.' },
      { h: 'How long we keep it', p: 'We keep your account data until you delete your account. Zoom recordings are available for 48 hours and then deleted.' },
      { h: 'Your choices', p: `You can delete your account at any time from the app, or ask us by email. See the account deletion page. For any privacy question, write to ${EMAIL}.` },
      { h: 'Security', p: 'Data is sent over encrypted connections, and access to your records is limited to you and our staff.' },
    ],
  },
  ar: {
    title: 'سياسة الخصوصية',
    intro: `توضح هذه السياسة البيانات التي تجمعها أكسيوم أكاديمي عبر موقعنا وتطبيقنا وواتساب، وكيف نستخدمها. آخر تحديث: ${UPDATED}.`,
    sections: [
      { h: 'البيانات التي نجمعها', list: [
        'بيانات الحساب: الاسم والبريد الإلكتروني ورقم الهاتف والمنطقة الزمنية. إذا سجّلت الدخول بحساب Apple أو Google أو Facebook، نحصل منهم على اسمك وبريدك الإلكتروني.',
        'دراستك: المواد ومواعيد الاختبارات والحجوزات والجلسات والواجبات والملفات التي تشاركها معنا.',
        'الرسائل التي ترسلها لنا على واتساب أو في التطبيق، ومنها الرسائل الصوتية.',
        'رموز الإشعارات الفورية للجهاز (Push Notifications) لإرسال تذكيرات الحصص والاختبارات والدفع.',
        'سجلات الدفع: المبالغ والحالة وصور إثبات الدفع التي ترسلها. الدفع بالبطاقة يتم عبر Ziina، ولا نرى بيانات بطاقتك ولا نحفظها.',
        'تسجيلات الجلسات على Zoom.',
      ] },
      { h: 'كيف نستخدمها', list: [
        'لاختيار مدرّسك، وترتيب جلساتك وإدارتها، وإرسال التذكيرات والروابط والتسجيلات.',
        'لإرسال تذكيرات المراجعة قبل الاختبارات وإضافة رصيد الحصص المجانية للدعوات.',
        'لإعداد عروض الأسعار وإرسال روابط الدفع وتأكيد المدفوعات.',
        'للرد على رسائلك. بعض الردود وملخصات الملفات يتم إعدادها بأدوات الذكاء الاصطناعي.',
      ] },
      { h: 'مع من نشاركها', p: 'لا نبيع بياناتك. يقيس موقعنا وتطبيقنا أحداث الاستخدام الأساسية (التسجيل، إضافة مادة، رفع ملف، طلب واجب، حجز جلسة، وتأكيد الدفع) وقد نرسل معرّفات مشفّرة (SHA-256 للبريد والهاتف) عبر Meta Conversions API لتحسين إعلاناتنا؛ ولا يشمل ذلك أبدًا محتوى ملفاتك أو درجاتك أو رسائلك، مع احترام خيار App Tracking Transparency على iOS. يرى مدرّسك فقط ما يحتاجه لدروسك، ولا يحصل المدرّسون أبدًا على بيانات التواصل الخاصة بك. هذه الخدمات تعالج البيانات لصالحنا: Supabase (الحسابات وقاعدة البيانات)، Zoom (الجلسات والتسجيلات)، Apple وGoogle (تسجيل الدخول والإشعارات والذكاء الاصطناعي)، Anthropic (الذكاء الاصطناعي)، Meta (تسجيل الدخول وقياس الإعلانات ورسائل واتساب)، Resend (البريد الإلكتروني)، Ziina (الدفع)، Cloudflare (الموقع).' },
      { h: 'قياس إعلانات واتساب', p: 'لو بدأت محادثة واتساب من إعلاننا، بنحفظ معرّف ضغطة الإعلان ونربطه بحجز الحصة اللي اتعمل في المحادثة. ممكن نبعت لـ Meta المعرّف ووقت ومبلغ وعملة أول دفعة مؤكدة لحصة عشان نقيس نتائج الإعلانات. ده مش بيشمل رسائلك أو ملفات الدراسة أو الإيصال أو اسمك أو إيميلك أو رقمك. تقدر توقف مشاركة قياس الإعلانات في أي وقت من الملف الشخصي داخل التطبيق أو بالتواصل معانا.' },
      { h: 'مدة الاحتفاظ', p: 'نحتفظ ببيانات حسابك حتى تحذف حسابك. تسجيلات Zoom متاحة لمدة 48 ساعة ثم تُحذف.' },
      { h: 'خياراتك', p: `يمكنك حذف حسابك في أي وقت من التطبيق، أو طلب ذلك عبر البريد الإلكتروني. راجع صفحة حذف الحساب. لأي سؤال عن الخصوصية، راسلنا على ${EMAIL}.` },
      { h: 'الأمان', p: 'تُرسل البيانات عبر اتصالات مشفّرة، والوصول إلى سجلاتك مقصور عليك وعلى فريقنا.' },
    ],
  },
}

const DELETION: Record<'en' | 'ar', Doc> = {
  en: {
    title: 'Delete your Axiom Academy account',
    intro: 'You can delete your account and its data at any time.',
    sections: [
      { h: 'In the app', list: ['Sign in and open Profile.', 'Under “Delete account”, type DELETE.', 'Tap Delete. Your account is deleted at once.'] },
      { h: 'By email', p: `Write to ${EMAIL} from the email on your account and ask us to delete it. We reply within 7 days.` },
      { h: 'What is deleted', p: 'Your account, subjects, files, bookings and payment history are deleted permanently. This cannot be undone. If you also messaged us on WhatsApp and want those messages removed, say so in your email.' },
    ],
  },
  ar: {
    title: 'حذف حسابك في أكسيوم أكاديمي',
    intro: 'يمكنك حذف حسابك وبياناته في أي وقت.',
    sections: [
      { h: 'من التطبيق', list: ['سجّل الدخول وافتح الملف الشخصي.', 'في قسم «حذف الحساب»، اكتب DELETE.', 'اضغط حذف، وسيُحذف حسابك فورًا.'] },
      { h: 'عبر البريد الإلكتروني', p: `راسلنا على ${EMAIL} من البريد المسجّل في حسابك واطلب حذفه. نرد خلال 7 أيام.` },
      { h: 'ما الذي يُحذف', p: 'يُحذف حسابك ومواد الدراسة والملفات والحجوزات وسجل المدفوعات نهائيًا، ولا يمكن التراجع عن ذلك. إذا راسلتنا أيضًا على واتساب وتريد حذف تلك الرسائل، اذكر ذلك في رسالتك.' },
    ],
  },
}

export default function LegalPage({ kind }: { kind: 'privacy' | 'deletion' }) {
  const { lang } = useI18n()
  const doc = (kind === 'privacy' ? PRIVACY : DELETION)[lang === 'ar' ? 'ar' : 'en']
  return (
    <Shell>
      <article className="install-block" dir={lang === 'ar' ? 'rtl' : 'ltr'} style={{ maxWidth: 720, margin: '0 auto' }}>
        <h1>{doc.title}</h1>
        <p className="muted">{doc.intro}</p>
        {doc.sections.map((s) => (
          <section key={s.h} style={{ marginTop: 20 }}>
            <h2>{s.h}</h2>
            {s.p && <p>{s.p}</p>}
            {s.list && <ul>{s.list.map((x) => <li key={x}>{x}</li>)}</ul>}
          </section>
        ))}
      </article>
    </Shell>
  )
}
