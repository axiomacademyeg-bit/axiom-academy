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

## 7. Run one real end-to-end purchase test
- Use a real test purchase with a real small transfer and receipt:
  1. Open `/courses/<slug>` (test with `?ref=<code>` too if testing tutor referral attribution).
  2. Sign in as a student, start checkout, upload the receipt.
  3. Confirm the admin WhatsApp receipt alert arrives.
  4. Approve the order at `/admin/courses` -> **Orders**.
  5. Verify the student can open `/dashboard/learning/<slug>`, watch video (moving `ax-wm` watermark visible), post a Q&A question (and confirm contact/price words are blocked), leave a review after 20%, download the PDF certificate at 100%, and verify it at `/verify/<code>`.
  6. Confirm the instructor sees the pending earning at `/tutor/courses` and the admin sees it at `/admin/payments` -> **Course instructor payables**.
  7. Optionally record a test payout or mark the test order refunded and confirm earning reversal.

## 8. Approve WhatsApp template drafts at Meta (optional)
- Review `docs/courses-whatsapp-templates.md` (`course_new_launch` and `course_discount_offer`, AR & EN).
- Submit them in Meta Business Manager only when you are ready to use promotional messaging.
- Nothing in the platform sends broadcasts automatically; `/admin/courses` -> **Marketing** -> **Prepare broadcast** only exports a CSV of opted-in students plus suggested message text.
- The post-session recap course link stays **OFF by default** until you explicitly enable it in `/admin/courses` -> **Marketing**.

## 9. Announce
- Optionally enable the **Site-wide banner** in `/admin/courses` -> **Marketing**.
- Check `/admin/courses` -> **Funnel** after announcing to track views, previews, checkouts, receipts, and paid purchases.
