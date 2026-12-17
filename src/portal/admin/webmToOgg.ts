// Chrome records voice as WebM/Opus, which WhatsApp rejects. WhatsApp voice notes are Ogg/Opus,
// so we move the same Opus packets into an Ogg file (no re-encoding, no library).

const MASTER = new Set([0x18538067, 0x1f43b675, 0x1654ae6b, 0xae, 0xa0])

function vint(b: Uint8Array, p: number, keepMarker: boolean) {
  const first = b[p]
  let len = 1
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++
  let v = keepMarker ? first : first & (0xff >> len)
  let allOnes = (first & (0xff >> len)) === (0xff >> len)
  for (let i = 1; i < len; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 0xff) allOnes = false }
  return { v, len, unknown: !keepMarker && allOnes }
}

function parseWebm(b: Uint8Array) {
  let head: Uint8Array | null = null
  const packets: Uint8Array[] = []
  let p = 0
  while (p < b.length - 2) {
    const id = vint(b, p, true); p += id.len
    if (p >= b.length) break
    const size = vint(b, p, false); p += size.len
    if (MASTER.has(id.v) || size.unknown) continue          // step inside containers
    const end = Math.min(b.length, p + size.v)
    if (id.v === 0x63a2) head = b.slice(p, end)              // CodecPrivate = OpusHead
    else if (id.v === 0xa3 || id.v === 0xa1) {               // SimpleBlock / Block
      const track = vint(b, p, false)
      const start = p + track.len + 3                          // timecode (2) + flags (1); MediaRecorder does not lace
      if (start < end) packets.push(b.slice(start, end))
    }
    p = end
  }
  return { head, packets }
}

const CRC = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) { let r = i << 24; for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; t[i] = r >>> 0 }
  return t
})()
const crc32 = (d: Uint8Array) => { let c = 0; for (const x of d) c = ((c << 8) ^ CRC[((c >>> 24) ^ x) & 0xff]) >>> 0; return c }

function samples(pkt: Uint8Array) {
  const toc = pkt[0], cfg = toc >> 3
  const ms = cfg < 12 ? [10, 20, 40, 60][cfg & 3] : cfg < 16 ? [10, 20][cfg & 1] : [2.5, 5, 10, 20][cfg & 3]
  const c = toc & 3
  const n = c === 0 ? 1 : c === 3 ? (pkt[1] ?? 0) & 0x3f : 2
  return Math.round(48 * ms) * n
}

function page(data: Uint8Array, flags: number, granule: number, seq: number) {
  const segs: number[] = []
  let left = data.length
  while (left >= 255) { segs.push(255); left -= 255 }
  segs.push(left)
  const out = new Uint8Array(27 + segs.length + data.length)
  const v = new DataView(out.buffer)
  out.set([0x4f, 0x67, 0x67, 0x53, 0, flags])
  v.setUint32(6, granule % 2 ** 32, true); v.setUint32(10, Math.floor(granule / 2 ** 32), true)
  v.setUint32(14, 0x41584f4d, true); v.setUint32(18, seq, true)
  out[26] = segs.length; out.set(segs, 27); out.set(data, 27 + segs.length)
  v.setUint32(22, crc32(out), true)
  return out
}

/** WebM/Opus bytes → Ogg/Opus blob, or null when the recording is not Opus in WebM. */
export function webmToOgg(webm: Uint8Array): Blob | null {
  const { head, packets } = parseWebm(webm)
  if (!packets.length) return null
  const opusHead = head && String.fromCharCode(...head.slice(0, 8)) === 'OpusHead' ? head
    : new Uint8Array([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, 1, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0])
  const vendor = new TextEncoder().encode('axiom')
  const tags = new Uint8Array(8 + 4 + vendor.length + 4)
  tags.set(new TextEncoder().encode('OpusTags')); new DataView(tags.buffer).setUint32(8, vendor.length, true); tags.set(vendor, 12)
  const pages: Uint8Array[] = [page(opusHead, 2, 0, 0), page(tags, 0, 0, 1)]
  let granule = 0
  packets.forEach((pkt, i) => { granule += samples(pkt); pages.push(page(pkt, i === packets.length - 1 ? 4 : 0, granule, i + 2)) })
  return new Blob(pages as BlobPart[], { type: 'audio/ogg' })
}
