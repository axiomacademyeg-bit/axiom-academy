#!/usr/bin/env bash
# Build and deploy axiomacademyeg.com. Stops on any build failure (brand-guard included) so a stale dist never ships.
# Public site = design/motion/index.html. The React bundle only serves the portal (/login, /dashboard, /tutor, /admin, legal).
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
OUT="$(mktemp -d "${TMPDIR:-/tmp}/axiom-site.XXXXXX")"
for x in app assets delete-account email-logo.png favicon.svg images manifest.webmanifest privacy privacy.html robots.txt terms.html; do
  cp -R "dist/$x" "$OUT/"
done
cp dist/index.html "$OUT/portal.html"
cp design/motion/index.html "$OUT/index.html"
# Capstone Lab page (static, same look as the home page); Cloudflare serves capstone.html at /capstone.
cp design/motion/capstone.html "$OUT/capstone.html"
cp -R design/motion/img "$OUT/img"
cat > "$OUT/_redirects" <<'R'
/login /portal 200
/dashboard /portal 200
/dashboard/* /portal 200
/verify /portal 200
/rate/* /portal 200
/verify/* /portal 200
/admin /portal 200
/tutor /portal 200
/tutor/* /portal 200
/admin/* /portal 200
/ar / 301
/ar/* / 301
/subjects / 301
/subjects/* / 301
R
cp dist/index.html "$OUT/404.html"
# Recorded courses are parked: their pages and sitemap entries are only built when COURSES_ENABLED=1; otherwise a plain sitemap (home, privacy, terms) is written.
if [ "${COURSES_ENABLED:-0}" = "1" ]; then
  node scripts/course-sitemap.mjs "$OUT/sitemap.xml" "$OUT/portal.html"
else
  D=$(date +%F)
  { echo '<?xml version="1.0" encoding="UTF-8"?>'; echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    for u in "" capstone privacy terms.html; do echo "<url><loc>https://axiomacademyeg.com/$u</loc><lastmod>$D</lastmod></url>"; done
    echo '</urlset>'; } > "$OUT/sitemap.xml"
fi
set -a; . "$HOME/.config/axiom/cloudflare.env"; set +a
npx wrangler pages deploy "$OUT" --project-name axiom-academy --branch main --commit-dirty=true
