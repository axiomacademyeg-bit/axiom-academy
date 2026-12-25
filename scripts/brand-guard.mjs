#!/usr/bin/env node
// Brand isolation guard. Axiom Academy must carry no trace of any other brand.
// Fails the build on any HARD match; prints SOFT matches (GCC-era logic still to be adapted for Egypt).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'dist-ssr', 'brand', 'android', 'ios', '.supabase', 'release'])
const SKIP_FILES = new Set(['scripts/brand-guard.mjs', 'package-lock.json', 'supabase/migrations/20261108000073_growth_features_exams_referrals_analytics.sql'])
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|jsonc|html|css|sql|md|txt|xml|webmanifest|svg|toml|yml|yaml)$/i

// Built from fragments so this file never matches itself if it is ever scanned.
const j = (...p) => p.join('')
const HARD = [
  [new RegExp(j('pio', 'neer'), 'i'), 'previous brand name'],
  [new RegExp(j('بايو', 'نير')), 'previous brand name (Arabic)'],
  [new RegExp(j('academy', 'gcc'), 'i'), 'previous domain/handle'],
  [new RegExp(j('unjfwcgiug', 'jwmmvymfuc')), 'previous Supabase project'],
  [new RegExp(j('4605487', '33810774|4267858', '33855437|1147222', '61242303|2091865', '151413605|4349402', '13044111|1813858', '386528364')), 'previous Meta asset id'],
  [new RegExp(j('68322', '19006|S828L', '96T7L')), 'previous Apple id/key'],
  [new RegExp(j('974', '3996', '0004|965', '5529', '5618|39960', '004')), 'previous phone number'],
  [new RegExp(j('#(3A0F1B|6B1D2E|6CC6D3|1B7F8F|CDB4BB|241015|5A1726)', '\b'), 'i'), 'previous brand colour'],
]
// Fails on legacy ticket/referral prefix followed by letters or digits in src/ and supabase/ (unless in a comment about this rule).
const PA_PREFIX = new RegExp(j('\\bP', 'A-[A-Za-z0-9]+'))
const SOFT = [
  [/ziina/i, 'AED payment provider (replace with EGP provider)'],
  [/\bAED\b/, 'AED currency'],
  [/\b(qatar|kuwait|dubai|gcc|emirates|saudi)\b/i, 'GCC market wording'],
]

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const rel = relative(ROOT, p)
    if (statSync(p).isDirectory()) { if (!SKIP_DIRS.has(name)) yield* walk(p); continue }
    if (SKIP_FILES.has(rel)) continue
    if (TEXT.test(name) || name.startsWith('.env')) yield rel
  }
}

const hard = [], soft = new Map()
for (const rel of walk(ROOT)) {
  const lines = readFileSync(join(ROOT, rel), 'utf8').split('\n')
  lines.forEach((line, i) => {
    for (const [re, why] of HARD) if (re.test(line)) hard.push(`${rel}:${i + 1}  [${why}]  ${line.trim().slice(0, 100)}`)
    if ((rel.startsWith('src/') || rel.startsWith('supabase/')) && PA_PREFIX.test(line) && !/\/\/.*legacy|brand-guard/i.test(line)) {
      hard.push(`${rel}:${i + 1}  [legacy code prefix]  ${line.trim().slice(0, 100)}`)
    }
    for (const [re, why] of SOFT) if (re.test(line)) soft.set(why, (soft.get(why) ?? 0) + 1)
  })
}

if (soft.size && !process.argv.includes('--quiet')) {
  console.warn('brand-guard: still to adapt for Egypt →')
  for (const [why, n] of soft) console.warn(`  ${n.toString().padStart(4)} × ${why}`)
}
if (hard.length) {
  console.error(`\nbrand-guard: FAILED — ${hard.length} trace(s) of another brand:\n` + hard.join('\n'))
  process.exit(1)
}
console.log('brand-guard: clean')
