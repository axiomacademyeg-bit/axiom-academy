type Fetcher = typeof fetch

/** All course media lives under the existing academy root, then Courses/<course id>. */
export async function courseDriveFolder(token: string, courseId: string, request: Fetcher = fetch): Promise<string> {
  const headers = { Authorization: `Bearer ${token}` }
  const folder = "mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  async function find(q: string): Promise<string | undefined> {
    const response = await request(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`, { headers })
    if (!response.ok) throw new Error('drive_find_failed')
    return ((await response.json()) as { files?: { id: string }[] }).files?.[0]?.id
  }
  async function make(name: string, parent?: string): Promise<string> {
    const response = await request('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }),
    })
    if (!response.ok) throw new Error('drive_create_failed')
    const id = ((await response.json()) as { id?: string }).id
    if (!id) throw new Error('drive_create_failed')
    return id
  }
  const root = (await find(`name = 'Axiom Academy' and 'root' in parents and ${folder}`)) ?? (await make('Axiom Academy'))
  const courses = (await find(`name = 'Courses' and '${root}' in parents and ${folder}`)) ?? (await make('Courses', root))
  return (await find(`name = '${courseId}' and '${courses}' in parents and ${folder}`)) ?? (await make(courseId, courses))
}

export async function courseVideoBelongsToFolder(token: string, courseId: string, meta: { parents?: string[] }, request: Fetcher = fetch): Promise<boolean> {
  const folder = await courseDriveFolder(token, courseId, request)
  return meta.parents?.includes(folder) === true
}
