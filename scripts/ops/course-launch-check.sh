#!/bin/bash
# Read-only launch readiness summary for Axiom Academy Courses.
# Never modifies live data and never prints payment numbers or secrets.
set -euo pipefail
cd "$(dirname "$0")/../.."

DEMO_SLUG="demo-study-skills-delete-anytime"
TEST_STUDENT_ID="5d3f11ed-3ab0-49c1-971b-d3b200b1540f"

SQL="select json_build_object(
  'demo_status', coalesce((select status from courses where slug='${DEMO_SLUG}'), 'missing'),
  'vodafone_cash', case when coalesce(nullif(trim((select value from assistant_state where key='payment_vodafone_cash')), ''), '') <> '' then 'set' else 'empty' end,
  'instapay', case when coalesce(nullif(trim((select value from assistant_state where key='payment_instapay')), ''), '') <> '' then 'set' else 'empty' end,
  'published_real_courses', (select count(*)::int from courses where status='published' and slug <> '${DEMO_SLUG}'),
  'open_orders', (select count(*)::int from course_orders where status in ('pending', 'awaiting_receipt')),
  'demo_events', (select count(*)::int from course_events e join courses c on c.id=e.course_id where c.slug='${DEMO_SLUG}'),
  'demo_orders', (select count(*)::int from course_orders o join courses c on c.id=o.course_id where c.slug='${DEMO_SLUG}'),
  'demo_enrollments', (select count(*)::int from enrollments e join courses c on c.id=e.course_id where c.slug='${DEMO_SLUG}'),
  'test_student_certs', (select count(*)::int from course_certificates where student_id='${TEST_STUDENT_ID}'),
  'orphan_test_pdfs', (select count(*)::int from storage.objects where bucket_id='course-certificates' and name like '${TEST_STUDENT_ID}/%')
) as summary;"

RAW=$(bash scripts/ops/sql.sh "$SQL")

python3 - "$RAW" <<'PY'
import json, sys

data = json.loads(sys.argv[1])
if isinstance(data, list) and data:
    s = data[0].get("summary", {})
else:
    print("FAIL: unexpected SQL response:", sys.argv[1][:200])
    sys.exit(1)

def line(level, label, detail):
    print(f"[{level:4s}] {label}: {detail}")

print("Axiom Courses Launch Check (read-only)")
print("--------------------------------------")

demo = s["demo_status"]
line("PASS" if demo in ("archived", "missing") else "FAIL", "Demo course status", f"{demo} (archive before launch)" if demo == "published" else demo)

vfc = s["vodafone_cash"]
insta = s["instapay"]
line("PASS" if vfc == "set" else "FAIL", "Vodafone Cash number", vfc)
line("PASS" if insta == "set" else "WARN", "InstaPay handle", insta)

pub = s["published_real_courses"]
line("PASS" if pub >= 1 else "FAIL", "Published real courses", str(pub))

open_orders = s["open_orders"]
line("PASS" if open_orders == 0 else "WARN", "Open orders (pending/awaiting_receipt)", str(open_orders))

de = s["demo_events"]
do = s["demo_orders"]
dn = s["demo_enrollments"]
tc = s["test_student_certs"]
op = s["orphan_test_pdfs"]
test_left = do + dn + tc + op
line("PASS" if test_left == 0 and de == 0 else "WARN", "Test/demo leftovers", f"demo_events={de}, demo_orders={do}, demo_enrollments={dn}, test_certs={tc}, orphan_pdfs={op}")
PY
