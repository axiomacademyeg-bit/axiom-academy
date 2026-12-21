# Courses Platform Launch Checklist

Follow these steps in order before publicly announcing recorded courses on Axiom Academy.

## 1. Set payment receiving numbers
- Open `/admin/payments`.
- Save the **Vodafone Cash** number and **InstaPay** handle under **Payment details (Egypt, EGP)**.
- Confirm the numbers match the accounts that receive transfers.

## 2. Create your first 3 to 5 courses
- Open `/tutor/courses` with each instructor account (or create drafts for them).
- For every course, add:
  - A clear title, subtitle, and URL slug (lowercase letters, numbers, hyphens).
  - A **16:9 cover image** (the Studio automatically creates the 1200x630 Open Graph preview image for WhatsApp, Facebook, and X).
  - Learning points, requirements, description, and language/level.
  - Sections and lessons (MP4 video up to 5 GB, PDF up to 50 MB, or text).
- Submit each course for review.

## 3. Record trailers and mark free previews
- Upload a short trailer video (or pick a strong opening lesson) for each course.
- Check **Free preview** on 1 or 2 lessons so visitors can watch anonymously before signing up.
- Remember: anonymous previews are rate-limited to 30 tokens per minute per hashed IP and lecture.
- **Manual check on first real video:** open the published course page in an incognito browser window (logged out), click **Watch free preview**, and confirm the MP4 plays, seeks (`Range` requests return `206`), and shows the moving `AXIOM` watermark. Then confirm a non-preview lesson cannot be opened logged out.

## 4. Set final pricing, shares, launch prices, and a launch coupon
- Open `/admin/courses` -> **Review** to approve and publish each course.
- Open `/admin/courses` -> **All courses** to set:
  - Final **price (EGP)** (tutors only suggest a draft price).
  - **Launch price (EGP)** and **Launch ends** date (enforced server-side during checkout).
  - **Instructor share %** (admin-only; drives `course_earnings` automatically on paid orders and reverses on refund).
  - Mark 1 course as **Featured** so it takes the hero slot on the homepage `#recorded-courses` section.
- Open `/admin/courses` -> **Coupons** to create your launch coupon (percentage or fixed EGP, optional max uses, expiry date, global or single course).

## 5. Review the refund policy text
- Open `/admin/courses` -> **Marketing**.
- Edit the English and Arabic **Refund policy** text shown to students on course pages and inside the player.

## 6. Archive or remove the demo course
- Open `/admin/courses` -> **All courses**.
- Find `[DEMO] University study skills` (`demo-study-skills-delete-anytime`) and click **Archive** (safe: hides it from the homepage, catalog, and sitemap on the next site deploy while preserving any test enrollments).
- Only delete it from the database after checking there are no test orders or enrollments you want to keep.
- Run `bash scripts/deploy-site.sh` after archiving so static SEO shells and `sitemap.xml` update immediately.

## 7. Real purchase test (15-minute runbook)
Run this once with your real accounts before announcing. Replace `<SLUG>` with your test course slug.

### Step A — Create a 5 EGP test course (Tutor view)
1. Open `/tutor/courses`, create a draft course (e.g. title `Launch Test Course`, slug `launch-test-5egp`), add a 16:9 cover, description, learning points, and suggested price `5`.
2. Add one section with:
   - Lesson 1 (**Text**): check **Free preview**.
   - Lesson 2 (**Video**, short MP4): leave **Free preview** unchecked.
3. Click **Submit for review**.
- **Screen should show:** Course status `in_review`; WhatsApp admin alert arrives for the new course.

### Step B — Approve & set final price/share (Admin view)
1. Open `/admin/courses` -> **Review**, click **Approve**.
2. Switch to **All courses**, set **Price (EGP)** = `5` and **Instructor share %** = `70`, click **Save**.
- **Screen should show:** Status `published`, `5 EGP`.
- **DB proof (read-only):**
  ```bash
  bash scripts/ops/sql.sh "select id, slug, status, price_egp, instructor_share_percent from courses where slug='<SLUG>';"
  ```

### Step C — Anonymous preview check (Incognito, logged out)
1. Open `https://axiomacademyeg.com/courses/<SLUG>`.
2. Confirm Lesson 1 shows **Free preview** and opens without login.
3. Confirm Lesson 2 has no preview button and cannot be opened logged out.

### Step D — Buy with a real 5 EGP receipt (Student view)
1. Sign in as a student and open `/courses/<SLUG>`.
2. Click **Buy this course**.
   - **Screen should show:** `5 EGP`, Vodafone Cash / InstaPay transfer details, and the receipt upload field.
3. Transfer 5 EGP, upload the real receipt screenshot, and submit.
   - **Screen should show:** `Your receipt is awaiting review. We will unlock the course after approval.` Admin receives a WhatsApp receipt alert.
- **DB proof (read-only):**
  ```bash
  bash scripts/ops/sql.sh "select o.id, o.status, o.amount_egp, o.payment_method, o.receipt_path is not null as has_receipt from course_orders o join courses c on c.id=o.course_id where c.slug='<SLUG>' order by o.created_at desc limit 1;"
  ```

### Step E — Approve receipt & check earnings (Admin + Tutor view)
1. Open `/admin/courses` -> **Orders**, click **View receipt**, verify the image opens, then click **Approve**.
   - **Admin screen should show:** Order status `paid`.
   - **Tutor screen (`/tutor/courses`) should show:** `Earned: 3.50 EGP`, `Pending: 3.50 EGP`, `Paid out: 0.00 EGP`.
   - **Admin `/admin/payments` should show:** `3.50 EGP` pending under **Course instructor payables**.
- **DB proof (read-only):**
  ```bash
  bash scripts/ops/sql.sh "select o.status as order_status, e.source as enroll_source, p.status as payment_status, p.amount, ce.net_egp, ce.status as earning_status
  from course_orders o
  join courses c on c.id=o.course_id
  left join enrollments e on e.order_id=o.id
  left join payments p on p.package='COURSE-'||o.id::text
  left join course_earnings ce on ce.order_id=o.id
  where c.slug='<SLUG>' order by o.created_at desc limit 1;"
  ```

### Step F — Watch, complete, and download certificate (Student view)
1. Open `/dashboard/learning/<SLUG>`.
2. Open Lesson 1 (text) and Lesson 2 (video). Confirm video plays, seeks (`Range` 206), and shows the moving `ax-wm` watermark.
3. Complete both lessons (100%). Click **Open PDF certificate**.
   - **Screen should show:** Signed PDF opens with your name properly rendered (Arabic or English), course title, and code; `/verify/<code>` shows **Verified Certificate**.

### Step G — Refund & confirm access revoked (exercises migration 112 DELETE fix)
1. Open `/admin/courses` -> **Orders**, click **Mark refunded and revoke** on the 5 EGP test order.
   - **Admin screen should show:** Order status `refunded`.
   - **Student screen (`/dashboard/learning/<SLUG>`) should show:** Access is revoked (`You have no courses yet.` after reload).
   - **Tutor screen (`/tutor/courses`) should show:** Pending drops back to `0.00 EGP`.
   - **Admin `/admin/payments` should show:** Payment row is `refunded`, earning row is `reversed`.
- **DB proof (read-only — `enrollment_rows` MUST be `0`):**
  ```bash
  bash scripts/ops/sql.sh "select o.status as order_status,
    (select count(*) from enrollments e where e.order_id=o.id) as enrollment_rows,
    p.status as payment_status,
    ce.status as earning_status
  from course_orders o
  join courses c on c.id=o.course_id
  left join payments p on p.package='COURSE-'||o.id::text
  left join course_earnings ce on ce.order_id=o.id
  where c.slug='<SLUG>' order by o.created_at desc limit 1;"
  ```

### Step H — Archive test courses & run launch check script
1. In `/admin/courses` -> **All courses**, click **Archive** on both `<SLUG>` and `demo-study-skills-delete-anytime`.
2. Run `bash scripts/deploy-site.sh` so static SEO shells and `sitemap.xml` update.
3. Run the read-only summary script:
   ```bash
   bash scripts/ops/course-launch-check.sh
   ```

## 8. Approve WhatsApp template drafts at Meta (optional)
- Review `docs/courses-whatsapp-templates.md` (`course_new_launch` and `course_discount_offer`, AR & EN).
- Submit them in Meta Business Manager only when you are ready to use promotional messaging.
- Nothing in the platform sends broadcasts automatically; `/admin/courses` -> **Marketing** -> **Prepare broadcast** only exports a CSV of opted-in students plus suggested message text.
- The post-session recap course link stays **OFF by default** until you explicitly enable it in `/admin/courses` -> **Marketing**.

## 9. Announce
- Optionally enable the **Site-wide banner** in `/admin/courses` -> **Marketing**.
- Check `/admin/courses` -> **Funnel** after announcing to track views, previews, checkouts, receipts, and paid purchases.
