// Axiom transactional email shell: the same terminal look as the auth emails (scripts/auth-email-templates.py).
// Table-based with inline styles so Gmail/Outlook keep it. Callers pass already-escaped HTML in `title`/`body`/`box`/`ar`/`foot`.
const M = "'Courier New',Courier,monospace"
const F = 'Arial,Helvetica,sans-serif'
const LOGO = 'https://axiomacademyeg.com/email-logo.png'

type Cta = { href: string; label: string }
export type EmailShell = {
  cmd: string            // shown as "$ axiom <cmd>"
  kicker: string         // e.g. "Session confirmed"
  title: string
  body: string
  cta?: Cta | Cta[]
  box?: string           // highlighted block
  ar?: string            // optional Modern Standard Arabic line
  foot?: string          // small footer line
}

const btn = (c: Cta) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 10px 0"><tr><td bgcolor="#C6F432" style="background-color:#C6F432"><a href="${c.href}" style="display:inline-block;padding:14px 26px;font-family:${M};font-size:14px;font-weight:bold;letter-spacing:2px;color:#1C1C1C;text-decoration:none">&gt; ${c.label.toUpperCase()}</a></td></tr></table>`

export function emailShell(e: EmailShell): string {
  const ctas = e.cta ? (Array.isArray(e.cta) ? e.cta : [e.cta]) : []
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>
<body style="margin:0;padding:0;background-color:#141414" bgcolor="#141414">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#141414" style="background-color:#141414"><tr><td align="center" style="padding:36px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px">
<tr><td style="padding:0 2px 14px 2px;font-family:${M};font-size:11px;letter-spacing:2px;color:#6E6E69">AXIOM_OS v1.0 &nbsp;//&nbsp; ${e.kicker.toUpperCase()} &nbsp;<span style="color:#C6F432">&#9679;</span></td></tr>
<tr><td bgcolor="#0F0F0F" style="background-color:#0F0F0F;border:1px solid #333331;border-bottom:0;padding:10px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="60" style="font-size:14px;line-height:14px;letter-spacing:3px"><span style="color:#C6F432">&#9632;</span><span style="color:#4A4A47">&#9632;</span><span style="color:#4A4A47">&#9632;</span></td>
<td align="center" style="font-family:${M};font-size:12px;color:#8A8A85">axiom@academy: ~/${e.cmd.split(' ')[0]}</td>
<td width="60" align="right"><img src="${LOGO}" width="20" height="20" alt="Axiom" style="display:inline-block;border:0;vertical-align:middle"></td></tr></table></td></tr>
<tr><td bgcolor="#1A1A19" style="background-color:#1A1A19;border:1px solid #333331;padding:26px 24px 28px 24px">
<p style="margin:0 0 4px 0;font-family:${M};font-size:13px;line-height:22px;color:#F2F2EC"><span style="color:#C6F432">$</span> axiom ${e.cmd}</p>
<p style="margin:0 0 18px 0;font-family:${M};font-size:13px;line-height:22px;color:#A3A39C">[<span style="color:#C6F432">&nbsp;OK&nbsp;</span>] ${e.kicker.toLowerCase()}</p>
<h1 style="margin:0 0 12px 0;font-family:${M};font-size:22px;line-height:28px;font-weight:bold;color:#F2F2EC">${e.title}<span style="color:#C6F432">_</span></h1>
<div style="font-family:${F};font-size:15px;line-height:24px;color:#C9C9C2;margin:0 0 20px 0">${e.body}</div>
${e.box ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px 0"><tr><td width="3" bgcolor="#C6F432" style="background-color:#C6F432;font-size:0">&nbsp;</td><td bgcolor="#0F0F0F" style="background-color:#0F0F0F;padding:14px 16px;font-family:${M};font-size:14px;line-height:22px;color:#F2F2EC;white-space:pre-line">${e.box}</td></tr></table>` : ''}
${ctas.map(btn).join('')}
${e.ar ? `<p dir="rtl" style="margin:18px 0 0 0;padding-top:16px;border-top:1px dashed #333331;font-family:Tahoma,Arial,sans-serif;font-size:14px;line-height:23px;color:#A3A39C;text-align:right">${e.ar}</p>` : ''}
<p style="margin:20px 0 0 0;font-family:${M};font-size:13px;color:#C6F432">$ <span style="background-color:#C6F432;color:#C6F432">&#9608;</span></p>
</td></tr>
<tr><td bgcolor="#C6F432" style="background-color:#C6F432;padding:7px 14px;font-family:${M};font-size:11px;font-weight:bold;letter-spacing:2px;color:#1C1C1C">AXIOM ACADEMY &nbsp;&middot;&nbsp; LIVE UNIVERSITY TUTORING &nbsp;&middot;&nbsp; EG</td></tr>
<tr><td style="padding:18px 2px 0 2px;font-family:${M};font-size:11px;line-height:18px;color:#6E6E69">${e.foot ? `# ${e.foot}<br>` : ''}<a href="https://axiomacademyeg.com/dashboard" style="color:#C6F432;text-decoration:none">axiomacademyeg.com/dashboard</a></td></tr>
</table></td></tr></table></body></html>`
}
