import { courseDriveFolder, courseVideoBelongsToFolder } from '../functions/_shared/course-drive.ts'

Deno.test('course media uses the academy root and verifies its course parent', async () => {
  const calls: { name: string; parents?: string[] }[] = []
  const request = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { name: string; parents?: string[] }
      calls.push(body)
      return Response.json({ id: `folder-${calls.length}` })
    }
    const query = new URL(url).searchParams.get('q') ?? ''
    if (query.includes("name = 'Axiom Academy'")) return Response.json({ files: [{ id: 'academy-root' }] })
    if (query.includes("name = 'Courses'") && calls.length >= 2) return Response.json({ files: [{ id: 'folder-1' }] })
    if (query.includes("name = 'course-id'") && calls.length >= 2) return Response.json({ files: [{ id: 'folder-2' }] })
    return Response.json({ files: [] })
  }) as typeof fetch
  const folder = await courseDriveFolder('token', 'course-id', request)
  if (folder !== 'folder-2' || JSON.stringify(calls) !== JSON.stringify([
    { name: 'Courses', mimeType: 'application/vnd.google-apps.folder', parents: ['academy-root'] },
    { name: 'course-id', mimeType: 'application/vnd.google-apps.folder', parents: ['folder-1'] },
  ])) throw new Error(`wrong folder layout: ${JSON.stringify(calls)}`)
  if (!(await courseVideoBelongsToFolder('token', 'course-id', { parents: [folder] }, request))) throw new Error('valid parent rejected')
  if (await courseVideoBelongsToFolder('token', 'course-id', { parents: ['other'] }, request)) throw new Error('wrong parent accepted')
})
