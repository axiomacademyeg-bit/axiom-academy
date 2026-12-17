import json,sys
def card(eyebrow,title,en,ar,inner,note_en,note_ar):
  return f'''<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>
<body style="margin:0;padding:0;background-color:#1C1C1C" bgcolor="#1C1C1C">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#1C1C1C" style="background-color:#1C1C1C"><tr><td align="center" style="padding:40px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px">
<tr><td style="padding:0 0 18px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="44" valign="middle"><img src="https://axiomacademyeg.com/email-logo.png" width="44" height="44" alt="Axiom" style="display:block;border:0"></td>
<td valign="middle" style="padding-left:12px;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:bold;letter-spacing:4px;color:#F2F2EC">AXIOM<span style="color:#C6F432">&nbsp;ACADEMY</span></td></tr></table></td></tr>
<tr><td bgcolor="#C6F432" height="3" style="background-color:#C6F432;font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td bgcolor="#232322" style="background-color:#232322;border:1px solid #333331;border-top:0;padding:34px 30px 30px 30px">
<p style="margin:0 0 10px 0;font-family:'Courier New',monospace;font-size:12px;letter-spacing:3px;color:#C6F432">&#9632;&nbsp;{eyebrow}</p>
<h1 style="margin:0 0 12px 0;font-family:Arial,Helvetica,sans-serif;font-size:24px;line-height:30px;font-weight:bold;color:#F2F2EC">{title}</h1>
<p style="margin:0 0 24px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:24px;color:#A3A39C">{en}</p>
{inner}
<p style="margin:16px 0 0 0;font-family:'Courier New',monospace;font-size:12px;color:#6E6E69">{note_en}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:26px"><tr><td style="border-top:1px solid #333331;padding-top:22px" dir="rtl" align="right">
<p style="margin:0 0 6px 0;font-family:Tahoma,Arial,sans-serif;font-size:17px;font-weight:bold;color:#F2F2EC;text-align:right" dir="rtl">{ar[0]}</p>
<p style="margin:0;font-family:Tahoma,Arial,sans-serif;font-size:14px;line-height:24px;color:#A3A39C;text-align:right" dir="rtl">{ar[1]} {note_ar}</p>
</td></tr></table>
</td></tr>
<tr><td style="padding:22px 4px 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:19px;color:#6E6E69">
If you didn't ask for this, you can ignore this email.<br>
<a href="https://axiomacademyeg.com" style="color:#C6F432;text-decoration:none">axiomacademyeg.com</a>&nbsp;&nbsp;&middot;&nbsp;&nbsp;Live university tutoring in Egypt</td></tr>
</table></td></tr></table></body></html>'''
code='''<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#1C1C1C" style="background-color:#1C1C1C;border:1px solid #C6F432;padding:22px 10px;font-family:'Courier New',monospace;font-size:34px;font-weight:bold;letter-spacing:10px;color:#C6F432">{{ .Token }}</td></tr></table>'''
def btn(t): return f'''<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#C6F432" style="background-color:#C6F432"><a href="{{{{ .ConfirmationURL }}}}" style="display:inline-block;padding:15px 28px;font-family:'Courier New',monospace;font-size:14px;font-weight:bold;letter-spacing:2px;color:#1C1C1C;text-decoration:none">{t} &rarr;</a></td></tr></table>'''
otp=card('SIGN-IN CODE','Your sign-in code','Enter this code on axiomacademyeg.com to open your Axiom portal.',('كود الدخول','اكتب الكود ده في موقع أكسيوم عشان تدخل حسابك.'),code,'Expires in 1 hour. Never share it.','الكود صالح لمدة ساعة، وما تشاركهوش مع حد.')
T={"mailer_templates_magic_link_content":otp,"mailer_templates_confirmation_content":otp,"mailer_templates_reauthentication_content":otp,
"mailer_templates_invite_content":card('INVITATION',"You're invited to Axiom","You've been invited to join Axiom Academy. Accept to set up your account.",('دعوة للانضمام','اتعملتلك دعوة تنضم لأكاديمية أكسيوم. دوس على الزرار عشان تفعّل حسابك.'),btn('ACCEPT INVITE'),'This link works once.','الرابط بيشتغل مرة واحدة.'),
"mailer_templates_recovery_content":card('ACCOUNT ACCESS','Get back into Axiom','Open the link below to sign back into your Axiom account.',('رجوع لحسابك','افتح الرابط عشان تدخل حسابك في أكسيوم تاني.'),btn('CONTINUE'),'This link works once.','الرابط بيشتغل مرة واحدة.'),
"mailer_templates_email_change_content":card('EMAIL CHANGE','Confirm your new email','Confirm this address for your Axiom account.',('تأكيد الإيميل','أكّد الإيميل الجديد لحسابك في أكسيوم.'),btn('CONFIRM EMAIL'),'This link works once.','الرابط بيشتغل مرة واحدة.')}
if sys.argv[1]=='preview': open('preview.html','w').write(otp.replace('{{ .Token }}','48201937'))
else: print(json.dumps(T))
