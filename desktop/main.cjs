// Axiom Academy desktop app for Windows and Mac.
// The portal remains the source of truth: this shell only supplies a protected,
// origin-limited window and a stable device identifier for future course guards.
const { app, BrowserWindow, ipcMain, shell, session, Menu } = require('electron')
const { execFileSync } = require('node:child_process')
const crypto = require('node:crypto')
const os = require('node:os')
const fs = require('node:fs')
const path = require('node:path')

const SITE = 'https://axiomacademyeg.com'
// Login sends an already signed-in user to the correct portal from the profile role.
const START = SITE + '/login'
const ALLOWED = [SITE, 'https://hlliwyksbgbafjnjgtmv.supabase.co', 'https://media.axiomacademyeg.com']

function machineId() {
  let raw = ''
  try {
    if (process.platform === 'darwin') raw = (execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']).toString().match(/"IOPlatformUUID" = "([^"]+)"/) || [])[1] || ''
    else if (process.platform === 'win32') raw = (execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe'), ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid']).toString().match(/MachineGuid\s+REG_SZ\s+(\S+)/) || [])[1] || ''
  } catch { /* use the app data fallback */ }
  if (!raw) {
    const file = path.join(app.getPath('userData'), 'device-id')
    try { raw = fs.readFileSync(file, 'utf8').trim() } catch {
      raw = crypto.randomUUID()
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, raw, { mode: 0o600 }) } catch { /* best effort */ }
    }
  }
  return `desktop-${crypto.createHash('sha256').update(`axiom-academy-desktop:${raw}`).digest('hex').slice(0, 40)}`
}

const DEVICE_ID = machineId()
const PLATFORM = process.platform === 'darwin' ? 'mac' : 'windows'
const LABEL = `${process.platform === 'darwin' ? 'Mac' : 'Windows'} · ${os.hostname()}`.slice(0, 80)
const debugFlags = /^(?:--remote-debugging-port|--remote-debugging-pipe|--inspect|--inspect-brk|--inspect-wait)(?:=|$)/
const isDebugLaunch = process.argv.some((arg) => debugFlags.test(arg))
const parseUrl = (value) => { try { return new URL(value) } catch { return null } }
const isAllowed = (value) => { const parsed = parseUrl(value); return Boolean(parsed && ALLOWED.includes(parsed.origin)) }
const isHttp = (value) => { const parsed = parseUrl(value); return parsed?.protocol === 'http:' || parsed?.protocol === 'https:' }
const isExternalProtocol = (value) => { const parsed = parseUrl(value); return parsed?.protocol === 'mailto:' || parsed?.protocol === 'tel:' }
const isProtectedMedia = (value) => {
  const parsed = parseUrl(value)
  return Boolean(parsed && parsed.origin === 'https://media.axiomacademyeg.com' && /^\/(?:course-v|course-hls|course-key)(?:\/|$)/.test(parsed.pathname))
}
const isStorageOrMediaFile = (value) => {
  const parsed = parseUrl(value)
  return Boolean(parsed && ((parsed.origin === 'https://hlliwyksbgbafjnjgtmv.supabase.co' && parsed.pathname.startsWith('/storage/')) ||
    (parsed.origin === 'https://media.axiomacademyeg.com' && /^\/(?:inbox|v|download)(?:\/|$)/.test(parsed.pathname))))
}
const frameIsSite = (event) => { const parsed = parseUrl(event.senderFrame?.url || ''); return parsed?.origin === SITE }

function routeNavigation(event, url, win) {
  if (isAllowed(url)) return
  if (isHttp(url) || isExternalProtocol(url)) { event.preventDefault(); void shell.openExternal(url) }
  else event.preventDefault()
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600, backgroundColor: '#1c1c1c',
    title: 'Axiom Academy', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: !app.isPackaged, spellcheck: false },
  })
  win.setContentProtection(true)
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalProtocol(url) || (isHttp(url) && !isAllowed(url)) || (isAllowed(url) && isStorageOrMediaFile(url))) void shell.openExternal(url)
    else if (isAllowed(url) && !isProtectedMedia(url)) void win.loadURL(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => routeNavigation(event, url, win))
  win.webContents.on('will-redirect', (event, url) => routeNavigation(event, url, win))
  win.webContents.on('context-menu', (event) => event.preventDefault())
  if (app.isPackaged) win.webContents.on('before-input-event', (event, input) => {
    if (((input.control || input.meta) && input.shift && ['i', 'j', 'c'].includes(input.key.toLowerCase())) || input.key === 'F12') event.preventDefault()
  })
  void win.loadURL(START)
  win.webContents.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || url.startsWith('data:')) return
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<title>Axiom Academy</title><body style="font:16px system-ui;padding:32px;text-align:center"><h2>No internet connection</h2><p>لا يوجد اتصال بالإنترنت</p><a href="${START}" style="display:inline-block;padding:10px 18px;background:#1c1c1c;color:#c6f432;border-radius:8px;text-decoration:none">Try again · حاول مرة أخرى</a>`)}`)
  })
  if (process.argv.includes('--selftest')) win.webContents.once('did-finish-load', async () => {
    const seen = await win.webContents.executeJavaScript('window.academyDesktop ? window.academyDesktop.deviceId().then((id) => ({ platform: window.academyDesktop.platform, id })) : null')
    const result = JSON.stringify({ selftest: Boolean(seen && seen.id === DEVICE_ID), platform: seen && seen.platform, idLength: seen && seen.id.length, url: win.webContents.getURL() })
    console.log(result)
    if (process.env.DESKTOP_SELFTEST_OUT) fs.writeFileSync(process.env.DESKTOP_SELFTEST_OUT, result)
    app.quit()
  })
}

if (isDebugLaunch) app.exit(0)
else if (!app.requestSingleInstanceLock()) app.exit(0)
else {
  ipcMain.on('desktop-info', (event) => { event.returnValue = frameIsSite(event) ? { platform: PLATFORM, label: LABEL } : null })
  ipcMain.handle('device-id', (event) => { if (!frameIsSite(event)) throw new Error('unauthorized frame'); return DEVICE_ID })
  app.on('web-contents-created', (_event, contents) => contents.on('will-attach-webview', (event) => event.preventDefault()))
  app.on('second-instance', () => { const win = BrowserWindow.getAllWindows()[0]; if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
  app.whenReady().then(() => {
    session.defaultSession.on('will-download', (event, item) => { if (isProtectedMedia(item.getURL())) event.preventDefault() })
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const requesting = parseUrl(details?.requestingUrl || webContents.getURL())
      const audioOnly = permission === 'media' && Array.isArray(details?.mediaTypes) && details.mediaTypes.length > 0 && details.mediaTypes.every((type) => type === 'audio')
      callback(permission === 'clipboard-sanitized-write' || (requesting?.origin === SITE && audioOnly))
    })
    if (app.isPackaged) Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null)
    createWindow()
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
