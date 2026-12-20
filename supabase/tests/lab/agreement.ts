import { bye, errs, person, sleep } from './cdp.ts'
// Scenarios for agreeing on a session time: late acceptance, Zoom down then retry, sending to a tutor, a clash, phone width.
// Prints what each screen shows and saves screenshots in the lab folder.
const L = Deno.env.get('LAB')!, id = (n: number) => 'a0000000-0000-4000-8000-00000000000' + n, A = '33333333-3333-4333-8333-333333333333'
const [st, ad, a3, a4, ph] = await Promise.all([person('11111111-1111-4111-8111-111111111111', 'ar', 390, 844), person(A, 'ar', 1280, 860), person(A, 'ar', 1280, 860), person(A, 'en', 1280, 860), person(A, 'ar', 390, 844)])
const card = (p: any, sel = '.agree') => p.js(`return [...document.querySelectorAll('${sel}')].map(x=>x.innerText).join(' # ').replace(/\\n+/g,' | ')`)
const main = async () => {
  await Promise.all([st.go('/dashboard/sessions'), ad.go('/admin/sessions?open=' + id(1))]); await st.click('تخطي'); await sleep(800)
  console.log('STUDENT PAGE', (await st.text()).slice(0, 700).replace(/\n+/g, ' | '))
  await st.click('الطلبات'); await sleep(2500); console.log('student accepts', await st.js(`for(const c of document.querySelectorAll('.coord')){const b=[...c.querySelectorAll('button')].find(x=>x.innerText.includes('موافق'));if(b&&c.innerText.includes('20 ')){b.click();return c.innerText}}return 'none'`))
  await sleep(21000); console.log('1 LIVE', await card(ad)); await ad.shot(L + '/22.png')
  console.log(await ad.click('وافق وثبّت')); await sleep(3500); console.log('1 ZOOM DOWN', await card(ad)); await ad.shot(L + '/23.png')
  Deno.writeTextFileSync(L + '/zoom_ok', '1'); console.log(await ad.click('وافق وثبّت')); await sleep(3500); console.log('1 AFTER', (await card(ad, '.drawer')).slice(0, 300)); await ad.shot(L + '/24.png')
}
const third = async () => { await a3.go('/admin/sessions?open=' + id(3)); await a3.shot(L + '/25.png'); await a3.type('.fold select', '22222222-2222-4222-8222-222222222222'); await sleep(200); await a3.click('ابعت الطلب'); await sleep(4500); console.log('3 SENT', (await card(a3, '.drawer')).slice(0, 400)) }
const fourth = async () => { await a4.go('/admin/sessions?open=' + id(4)); await a4.click('Set the time'); const at = await a4.js(`const d=new Date(${new Date().setMinutes(0, 0, 0) + 6 * 864e5});return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)`); await a4.type('.agree input[type=datetime-local]', at); await sleep(200); await a4.js(`document.querySelector('.agree .agree-check input').click()`); await sleep(200); await a4.click('Confirm this time'); await sleep(2500); console.log('4 CLASH', await card(a4, '.agree-error')); await a4.shot(L + '/26.png') }
const phone = async () => { await ph.go('/admin/sessions?open=' + id(2)); await ph.shot(L + '/27.png'); console.log('overflow', await ph.js('return document.documentElement.scrollWidth')); await ph.js(`document.querySelector('.drawer .icon').click()`); await sleep(300); await ph.shot(L + '/28.png'); await ph.js(`document.querySelector('.mobile-bar .icon').click()`); await sleep(500); await ph.shot(L + '/29.png') }
await Promise.all([main(), third(), fourth(), phone()]); console.log('ERRS', errs); await bye()
