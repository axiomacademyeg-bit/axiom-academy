import { assertEquals, assertNotEquals } from 'jsr:@std/assert@1'
import { scanCourseText } from '../functions/_shared/course-qa-filter.ts'

Deno.test('scanCourseText blocks phone numbers in Latin and Arabic digits', () => {
  assertEquals(scanCourseText('Call me on 010 1234 5678 please'), 'phone')
  assertEquals(scanCourseText('رقمي ٠١٠٠١٢٣٤٥٦٧'), 'phone')
})

Deno.test('scanCourseText blocks emails, links, handles, and off-platform offers', () => {
  assertEquals(scanCourseText('send notes to test@example.com'), 'email')
  assertEquals(scanCourseText('check https://example.com/notes'), 'link')
  assertEquals(scanCourseText('dm @myhandle on insta'), 'handle')
  assertEquals(scanCourseText('let us do private lessons outside the platform'), 'move_off_platform')
})

Deno.test('scanCourseText blocks price and payment talk in English and Arabic', () => {
  assertNotEquals(scanCourseText('How much is 500 EGP?'), null)
  assertNotEquals(scanCourseText('هل في خصم على الكورس؟'), null)
  assertNotEquals(scanCourseText('Send via Vodafone Cash'), null)
  assertNotEquals(scanCourseText('can I get a refund'), null)
})

Deno.test('scanCourseText allows normal academic questions', () => {
  assertEquals(scanCourseText('Can you explain step 3 of integration by parts?'), null)
  assertEquals(scanCourseText('في دقيقة 4:20 ليه عوضنا بالمعادلة التانية؟'), null)
  assertEquals(scanCourseText('Thank you, this lecture made eigenvalues very clear!'), null)
})
