const v = await (await fetch('http://127.0.0.1:9333/json/version')).json()
const ws = new WebSocket(v.webSocketDebuggerUrl); await new Promise((r) => ws.onopen = r)
let n = 0; const wait = new Map<number, (x: any) => void>(); export const errs: string[] = []
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) wait.get(m.id)?.(m); else if (m.method === 'Runtime.exceptionThrown') errs.push('EXC ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300)); else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push('ERR ' + JSON.stringify(m.params.args.map((a: any) => a.value ?? a.description)).slice(0, 300)) }
const cmd = (method: string, params = {}, sessionId?: string) => new Promise<any>((r) => { const i = ++n; wait.set(i, (m) => r(m.result ?? m)); ws.send(JSON.stringify({ id: i, method, params, sessionId })) })
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const ctxs: string[] = []
export const bye = async () => { for (const c of ctxs) await cmd('Target.disposeBrowserContext', { browserContextId: c }); Deno.exit(0) }
const old = (await cmd('Target.getBrowserContexts')).browserContextIds ?? []; for (const c of old) await cmd('Target.disposeBrowserContext', { browserContextId: c })
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '')
export async function person(uid: string, lang: string, w: number, h: number) {
  const { browserContextId } = await cmd('Target.createBrowserContext'); ctxs.push(browserContextId)
  const { targetId } = await cmd('Target.createTarget', { url: 'about:blank', browserContextId })
  const { sessionId: s } = await cmd('Target.attachToTarget', { targetId, flatten: true })
  await cmd('Page.enable', {}, s); await cmd('Runtime.enable', {}, s)
  await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 }, s)
  const exp = Math.floor(Date.now() / 1000) + 86400, token = `${b64({ alg: 'none' })}.${b64({ sub: uid, exp, role: 'authenticated' })}.x`
  const ses = JSON.stringify({ access_token: token, refresh_token: 'r', expires_in: 86400, expires_at: exp, token_type: 'bearer', user: { id: uid, aud: 'authenticated', email: 'x@local.test', app_metadata: {}, user_metadata: {} } })
  await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `if(location.port==='5199'){localStorage.setItem('sb-127-auth-token',${JSON.stringify(ses)});for(const k of ['lang','axiom-lang','pa-lang','locale'])localStorage.setItem(k,'${lang}')}` }, s)
  const js = async (e: string) => { const r = await cmd('Runtime.evaluate', { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true }, s); return r.exceptionDetails ? 'JSERR ' + r.exceptionDetails.exception?.description : r.result?.value }
  return { js,
    go: async (p: string) => { await cmd('Page.navigate', { url: 'http://127.0.0.1:5199' + p }, s); await sleep(2500) },
    text: () => js('return document.body.innerText'),
    click: (t: string) => js(`const b=[...document.querySelectorAll('button,a,[role=tab],summary')].filter(x=>x.offsetParent&&((x.innerText||'')+' '+(x.getAttribute('aria-label')||'')).includes(${JSON.stringify(t)}));if(!b.length)return 'NOBTN '+${JSON.stringify(t)};b[b.length-1].click();return 'ok'`),
    type: (sel: string, t: string) => js(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return 'NOEL';const p=e.tagName==='TEXTAREA'?HTMLTextAreaElement:e.tagName==='SELECT'?HTMLSelectElement:HTMLInputElement;Object.getOwnPropertyDescriptor(p.prototype,'value').set.call(e,${JSON.stringify(t)});e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));return 'ok'`),
    shot: async (f: string) => { const r = await cmd('Page.captureScreenshot', { format: 'png' }, s); Deno.writeFileSync(f, Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))) } }
}
