# Axiom Academy: Brand & Website Brief

Hand this folder to Claude Code. Everything needed to build the website is here: who it's for, what it sells, the brand rules, and the design tokens. Items marked **[CONFIRM]** still need the owner's decision.

---

## 1. The business

| | |
|---|---|
| **Name** | Axiom Academy (wordmark: lowercase `axiom` + `ACADEMY`) |
| **Arabic name** | أكسيوم أكاديمي |
| **Domain** | axiomacademyeg.com |
| **Instagram** | @axiomacademy **[CONFIRM: handle registered]** |
| **What it is** | Online tutoring for Egyptian university students |
| **Delivery** | Live on Zoom, 1-to-1 or small group with a tutor. In-person is not offered for now. |
| **Subjects** | Engineering, Medicine, Business, Finance (university-level courses) |
| **Audience** | Students at Egyptian private universities, plus national (ahleya) universities, especially in the Foundation year |
| **Price point** | Premium. Up to about 800 EGP per hour. **[CONFIRM: exact prices per package before showing them on the site]** |
| **Positioning** | The academy that makes hard university subjects actually make sense. Understanding over memorizing. |

**Why "Axiom":** an axiom is the basic truth everything else is built on. The brand promise is building the foundation right.

---

## 2. Slogan **[CONFIRM]**

Recommended pair:
- English: **Understand it. Don't memorize it.**
- Arabic: **افهم، متحفظش**

Other options: "Start with the fundamentals." / "Where understanding begins." / «افهمها من الأساس» / «الفهم بيبدأ هنا».

---

## 3. Logo

**The mark:** three lime books stacked into a square, with the letter A engraved through all three. A darker lime shadow inside the cut gives it depth. The cut always takes the background color, so the mark works on dark and light.

Files in `logo/`:

| File | Use |
|---|---|
| `lockup-on-dark.svg` / `lockup-on-light.svg` | Site header, footer, documents (mark + `axiom` + `ACADEMY`) |
| `mark-on-dark.svg` / `mark-on-light.svg` | Mark alone |
| `app-icon.svg` | 512 px app/profile icon (rounded charcoal tile) |
| `favicon.svg` | Browser tab icon |

Rules:
- The lockup SVGs use live text in **Sora**. On the website, render the wordmark as HTML text in Sora next to the inline SVG mark (or convert the text to outlines before using the SVG elsewhere).
- Keep clear space around the logo equal to the height of one book (about a quarter of the mark's height).
- Minimum size: mark 24 px; lockup 120 px wide.
- Don't recolor the books, stretch the mark, add gradients or effects, or place it on busy photos.

---

## 4. Colors: Charcoal & Lime

| Token | Hex | Use |
|---|---|---|
| `charcoal` | `#1C1C1C` | Primary. Dark sections, text on light, buttons on lime |
| `lime` | `#C6F432` | Highlight. Main buttons, key highlights, the logo |
| `lime-shadow` | `#93B51E` | Logo engraving shadow and book spines only. Not for text |
| `paper` | `#F2F2EC` | Page background |
| `white` | `#FFFFFF` | Cards on the paper background |
| `ink` | `#3A3A38` | Body text, secondary text |
| `stone` | `#8A8A85` | Borders, dividers, disabled states. Not for text (fails contrast) |
| `line` | `#DADAD2` | Card borders |

Proportions: about 60% paper/white, 30% charcoal, 10% lime.

Contrast rules:
- On lime, text is always **charcoal**. Never white or stone.
- On charcoal, text is paper `#F2F2EC`; lime may be used for small labels and highlights.
- Body text on paper uses ink `#3A3A38` or charcoal.

---

## 5. Typography

| Role | Font (Google Fonts) | Weights |
|---|---|---|
| Wordmark, headings, UI labels | **Sora** | 500, 600, 700 |
| Body text | **Questrial** (Avant Garde style) | 400 |
| Arabic (all Arabic text) | **Alexandria** | 500, 700 |
| Optional display / big editorial headlines | **Fraunces**, SOFT axis 100, weight 800 (Cooper style) | 800 |

**[CONFIRM]** whether to keep Fraunces for big hero and post headlines (as on the identity board) or use Sora everywhere. Default for the website: Sora for all headings.

Scale (desktop / mobile):
- H1 56 / 36 px, Sora 700, letter-spacing -1.5px
- H2 40 / 28 px, Sora 700
- H3 24 / 20 px, Sora 600
- Body 18 / 16 px, Questrial, line-height 1.6
- Small labels 13 px, Sora 500, letter-spacing 2–6px, uppercase

---

## 6. Language & direction

- Bilingual: English and Arabic. Arabic pages are right-to-left (`dir="rtl"`), set in Alexandria.
- Tone in English: clear, confident, warm. Short sentences.
- Tone in Arabic: Egyptian colloquial for marketing lines («افهم، متحفظش»), simple Modern Standard for policies and forms.

---

## 7. UI style

- Rounded corners: cards 24px, buttons pill-shaped (999px), inputs 12px.
- Buttons: primary = lime background + charcoal text; secondary = charcoal background + paper text; tertiary = text link with underline.
- Cards: white on paper, 1px `line` border, no heavy shadows.
- Flat, clean, generous whitespace. No gradients, glassmorphism or emoji.
- Icons: simple line icons, 2px stroke, charcoal.
- Imagery: real students studying, laptops with Zoom, notebooks and books. Warm, natural light. Avoid generic stock smiles.
- Accessibility: text contrast at least 4.5:1, touch targets at least 44px, visible focus rings in lime.

---

## 8. Website structure (suggested)

1. **Home:** hero with the slogan, primary CTA "Book a session" / «احجز حصتك»; subjects; how it works (choose subject → pick 1-to-1 or group → live on Zoom); why Axiom; testimonials (only real ones; leave placeholders until collected); FAQ; final CTA.
2. **Subjects:** Engineering, Medicine, Business, Finance, each listing courses (e.g. Thermodynamics, Fluid Mechanics, Dynamics for engineering). **[CONFIRM: full course list]**
3. **Foundation year:** a dedicated page for first-year students.
4. **Pricing:** 1-to-1 vs group packages. **[CONFIRM: prices]**
5. **Tutors:** tutor profiles. **[CONFIRM: tutor names, photos, bios]**
6. **Book / Contact:** WhatsApp booking as the main channel, plus a short form: name, university, subject, 1-to-1 or group, phone.

Primary CTA everywhere: **Book a session** → WhatsApp. **[CONFIRM: WhatsApp business number]**

---

## 9. Files in this kit

- `BRAND.md`: this guide
- `tokens.json`: colors, fonts, radii, spacing
- `tailwind.config.js`: the same tokens as a Tailwind theme
- `logo/`: all logo SVGs
