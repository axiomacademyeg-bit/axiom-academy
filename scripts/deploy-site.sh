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
cp -R design/motion/img "$OUT/img"
cat > "$OUT/_redirects" <<'R'
/login /portal 200
/dashboard /portal 200
/dashboard/* /portal 200
/courses /portal 200
/courses/* /portal 200
/admin /portal 200
/tutor /portal 200
/tutor/* /portal 200
/admin/* /portal 200
/ar / 301
/ar/* / 301
/subjects / 301
/subjects/* / 301
R
cat > "$OUT/sitemap.xml" <<'X'
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>https://axiomacademyeg.com/</loc><priority>1.0</priority></url>
<url><loc>https://axiomacademyeg.com/courses</loc><priority>0.8</priority></url>
<url><loc>https://axiomacademyeg.com/privacy</loc><priority>0.3</priority></url>
<url><loc>https://axiomacademyeg.com/terms.html</loc><priority>0.3</priority></url>
</urlset>
X
set -a; . "$HOME/.config/axiom/cloudflare.env"; set +a
npx wrangler pages deploy "$OUT" --project-name axiom-academy --branch main --commit-dirty=true
