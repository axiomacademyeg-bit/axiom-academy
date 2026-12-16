import { assertEquals } from 'jsr:@std/assert@1'
import { allowRecordingDownload } from '../functions/_shared/zoom-links.ts'

Deno.test('turns on viewer download for the meeting UUID', async () => {
  const calls: { url: string; init: RequestInit }[] = []
  const fake = ((url: string, init: RequestInit) => { calls.push({ url, init }); return Promise.resolve(new Response(null, { status: 204 })) }) as unknown as typeof fetch
  assertEquals(await allowRecordingDownload('t', 'abc==', fake), true)
  assertEquals(calls[0].url, 'https://api.zoom.us/v2/meetings/abc%3D%3D/recordings/settings')
  assertEquals(calls[0].init.method, 'PATCH')
  assertEquals(JSON.parse(String(calls[0].init.body)), { viewer_download: true })
  await allowRecordingDownload('t', '/a//b', fake)
  assertEquals(calls[1].url, 'https://api.zoom.us/v2/meetings/%252Fa%252F%252Fb/recordings/settings')
})

Deno.test('a Zoom error or network failure returns false and never throws', async () => {
  const denied = (() => Promise.resolve(new Response('no scope', { status: 403 }))) as unknown as typeof fetch
  const down = (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch
  assertEquals(await allowRecordingDownload('t', 'abc', denied), false)
  assertEquals(await allowRecordingDownload('t', 'abc', down), false)
})
