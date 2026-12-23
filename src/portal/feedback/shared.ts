// Shared by the survey form, the /rate page and the admin Feedback tab (migration 140).
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import type { FeedbackAspect } from '../../lib/database.types'

export const ASPECTS: readonly FeedbackAspect[] = ['explain', 'pace', 'punctual', 'prepared', 'interact', 'tech']

export const FB = {
  en: {
    classQ: 'How was the class?', classStep: 'The class', tutorStep: 'The tutor',
    tutorQ: (n: string) => (n ? `How was ${n}?` : 'How was your tutor?'),
    aspectsQ: 'What went well, and what could be better?', good: 'Good', improve: 'Needs work',
    aspect: { explain: 'Clear explanation', pace: 'Pace', punctual: 'On time', prepared: 'Prepared', interact: 'Answered my questions', tech: 'Audio and video' } as Record<FeedbackAspect, string>,
    againQ: (n: string) => (n ? `Would you book ${n} again?` : 'Would you book this tutor again?'),
    again: { yes: 'Yes', maybe: 'Maybe', no: 'No' },
    classNote: 'Anything about the class? (optional)', classLow: 'What went wrong? We read every word.',
    tutorNote: 'Anything about the tutor? (optional)', tutorLow: 'What should the tutor do differently?',
    privacy: 'Only the Axiom team reads this. Your tutor does not see it.',
    send: 'Send feedback', update: 'Update feedback', saved: 'Thanks, we got it', saving: 'Saving…', err: 'Could not save. Try again.',
    of: (n: number) => `${n} of 5`,
  },
  ar: {
    classQ: 'الحصة كانت عاملة إزاي؟', classStep: 'الحصة', tutorStep: 'المدرّس',
    tutorQ: (n: string) => (n ? `إيه رأيك في ${n}؟` : 'إيه رأيك في المدرّس؟'),
    aspectsQ: 'إيه اللي كان كويس، وإيه اللي محتاج يتحسن؟', good: 'كويس', improve: 'محتاج يتحسن',
    aspect: { explain: 'وضوح الشرح', pace: 'سرعة الشرح', punctual: 'الالتزام بالميعاد', prepared: 'التحضير للحصة', interact: 'الرد على أسئلتي', tech: 'الصوت والصورة' } as Record<FeedbackAspect, string>,
    againQ: (n: string) => (n ? `تحب تحجز مع ${n} تاني؟` : 'تحب تحجز مع نفس المدرّس تاني؟'),
    again: { yes: 'أكيد', maybe: 'ممكن', no: 'لأ' },
    classNote: 'حاجة عايز تقولها عن الحصة؟ (اختياري)', classLow: 'إيه اللي ما كانش كويس؟ بنقرا كل كلمة.',
    tutorNote: 'حاجة عايز تقولها عن المدرّس؟ (اختياري)', tutorLow: 'إيه اللي المفروض المدرّس يعمله بشكل مختلف؟',
    privacy: 'رأيك بيوصل لفريق أكسيوم بس، والمدرّس مش بيشوفه.',
    send: 'ابعت التقييم', update: 'حدّث التقييم', saved: 'وصلنا رأيك، شكرًا', saving: 'بنحفظ…', err: 'ما اتحفظش. جرّب تاني.',
    of: (n: number) => `${n} من 5`,
  },
}

/** Sidebar badge: answers that need attention and are not handled yet. */
export function useFeedbackAttention() {
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    const tick = () => {
      void supabase.from('session_ratings').select('session_id', { count: 'exact', head: true }).is('reviewed_at', null)
        .or('stars.lte.2,tutor_stars.lte.2,again.eq.no').then(({ count }) => { if (live) setN(count ?? 0) })
    }
    tick(); const id = setInterval(tick, 120000)
    return () => { live = false; clearInterval(id) }
  }, [])
  return n
}

