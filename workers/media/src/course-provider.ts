// Course video storage adapter. video_key is a private Drive file id today.
// A Cloudflare Stream adapter can replace this module without changing token policy.
export interface CourseVideoProvider {
  stream(key: string, range: string | null, driveAccessToken: string): Promise<Response>
}

export const driveCourseVideo: CourseVideoProvider = {
  async stream(key, range, driveAccessToken) {
    const upstream = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(key)}?alt=media`, {
      headers: { Authorization: `Bearer ${driveAccessToken}`, ...(range ? { Range: range } : {}) },
    })
    if (!upstream.ok && upstream.status !== 206) return new Response('unavailable', { status: 502 })
    const headers = new Headers({
      'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-site', 'Content-Disposition': 'inline',
    })
    for (const name of ['Content-Length', 'Content-Range']) {
      const value = upstream.headers.get(name)
      if (value) headers.set(name, value)
    }
    return new Response(upstream.body, { status: upstream.status, headers })
  },
}
