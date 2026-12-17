import json,sys
M="'Courier New',Courier,monospace"
def term(cmd,status,title,en,ar,inner,exp_en,exp_ar):
  L=lambda t,c='#A3A39C':f'<tr><td style="font-family:{M};font-size:13px;line-height:22px;color:{c};padding:0">{t}</td></tr>'
  return f'''<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>
<body style="margin:0;padding:0;background-color:#141414" bgcolor="#141414">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#141414" style="background-color:#141414"><tr><td align="center" style="padding:36px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px">
<tr><td style="padding:0 2px 14px 2px;font-family:{M};font-size:11px;letter-spacing:2px;color:#6E6E69">AXIOM_OS v1.0 &nbsp;//&nbsp; SECURE CHANNEL &nbsp;<span style="color:#C6F432">&#9679; ONLINE</span></td></tr>
<tr><td bgcolor="#0F0F0F" style="background-color:#0F0F0F;border:1px solid #333331;border-bottom:0;padding:10px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="60" style="font-size:14px;line-height:14px;letter-spacing:3px"><span style="color:#C6F432">&#9632;</span><span style="color:#4A4A47">&#9632;</span><span style="color:#4A4A47">&#9632;</span></td>
<td align="center" style="font-family:{M};font-size:12px;color:#8A8A85">axiom@academy: ~/auth</td>
<td width="60" align="right"><img src="https://axiomacademyeg.com/email-logo.png" width="20" height="20" alt="Axiom" style="display:inline-block;border:0;vertical-align:middle"></td></tr></table></td></tr>
<tr><td bgcolor="#1A1A19" style="background-color:#1A1A19;border:1px solid #333331;padding:26px 24px 28px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
{L('<span style="color:#C6F432">$</span> <span style="color:#F2F2EC">'+cmd+'</span>')}
{L('[<span style="color:#C6F432">&nbsp;OK&nbsp;</span>] '+status)}
{L('[<span style="color:#C6F432">&nbsp;OK&nbsp;</span>] channel encrypted')}
<tr><td style="padding:20px 0 6px 0;font-family:{M};font-size:22px;line-height:28px;font-weight:bold;color:#F2F2EC">{title}<span style="color:#C6F432">_</span></td></tr>
{L('// '+en,'#8A8A85')}
<tr><td style="padding:22px 0 0 0">{inner}</td></tr>
{L('&gt; '+exp_en,'#6E6E69')}
<tr><td style="padding:24px 0 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px dashed #333331;padding-top:18px" dir="rtl" align="right">
<p dir="rtl" style="margin:0 0 4px 0;font-family:Tahoma,Arial,sans-serif;font-size:16px;font-weight:bold;color:#F2F2EC;text-align:right">{ar[0]}</p>
<p dir="rtl" style="margin:0;font-family:Tahoma,Arial,sans-serif;font-size:14px;line-height:23px;color:#A3A39C;text-align:right">{ar[1]} {exp_ar}</p></td></tr></table></td></tr>
<tr><td style="padding:22px 0 0 0;font-family:{M};font-size:13px;color:#C6F432">$ <span style="background-color:#C6F432;color:#C6F432">&#9608;</span></td></tr>
</table></td></tr>
<tr><td bgcolor="#C6F432" style="background-color:#C6F432;padding:7px 14px;font-family:{M};font-size:11px;font-weight:bold;letter-spacing:2px;color:#1C1C1C">AXIOM ACADEMY &nbsp;&middot;&nbsp; LIVE UNIVERSITY TUTORING &nbsp;&middot;&nbsp; EG</td></tr>
<tr><td style="padding:18px 2px 0 2px;font-family:{M};font-size:11px;line-height:18px;color:#6E6E69"># didn't request this? ignore it, nothing changes.<br><a href="https://axiomacademyeg.com" style="color:#C6F432;text-decoration:none">https://axiomacademyeg.com</a></td></tr>
</table></td></tr></table></body></html>'''
code=f'''<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="3" bgcolor="#C6F432" style="background-color:#C6F432;font-size:0">&nbsp;</td>
<td bgcolor="#0F0F0F" style="background-color:#0F0F0F;padding:16px 18px">
<div style="font-family:{M};font-size:11px;letter-spacing:2px;color:#6E6E69;padding-bottom:6px">ACCESS_CODE</div>
<div style="font-family:{M};font-size:34px;line-height:40px;font-weight:bold;letter-spacing:8px;color:#C6F432">{{{{ .Token }}}}</div></td></tr></table>
<div style="height:12px;line-height:12px;font-size:0">&nbsp;</div>'''
def btn(t): return f'''<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#C6F432" style="background-color:#C6F432"><a href="{{{{ .ConfirmationURL }}}}" style="display:inline-block;padding:14px 26px;font-family:{M};font-size:14px;font-weight:bold;letter-spacing:2px;color:#1C1C1C;text-decoration:none">&gt; {t}</a></td></tr></table><div style="height:12px;line-height:12px;font-size:0">&nbsp;</div>'''
otp=term('axiom auth --request-code','identity verified','Access code generated','Enter it on axiomacademyeg.com to open your portal.',('كود الدخول','اكتب الكود ده في موقع أكسيوم عشان تدخل حسابك.'),code,'expires in 60 min. never share it.','صالح لمدة ساعة، وما تشاركهوش مع حد.')
T={"mailer_templates_magic_link_content":otp,"mailer_templates_confirmation_content":otp,"mailer_templates_reauthentication_content":otp,
"mailer_templates_invite_content":term('axiom invite --accept','invitation found',"You're invited",'Accept to set up your Axiom Academy account.',('دعوة للانضمام','اتعملتلك دعوة تنضم لأكاديمية أكسيوم. دوس على الزرار عشان تفعّل حسابك.'),btn('ACCEPT_INVITE'),'link works once.','الرابط بيشتغل مرة واحدة.'),
"mailer_templates_recovery_content":term('axiom auth --recover','account located','Restore access','Open the link to sign back into your account.',('رجوع لحسابك','افتح الرابط عشان تدخل حسابك في أكسيوم تاني.'),btn('CONTINUE'),'link works once.','الرابط بيشتغل مرة واحدة.'),
"mailer_templates_email_change_content":term('axiom profile --set-email','change requested','Confirm new email','Confirm this address for your Axiom account.',('تأكيد الإيميل','أكّد الإيميل الجديد لحسابك في أكسيوم.'),btn('CONFIRM_EMAIL'),'link works once.','الرابط بيشتغل مرة واحدة.')}
if len(sys.argv)>1 and sys.argv[1]=='preview': open('preview2.html','w').write(otp.replace('{{ .Token }}','48201937').replace('https://axiomacademyeg.com/email-logo.png','logo/out.png'))
else: print(json.dumps(T))
