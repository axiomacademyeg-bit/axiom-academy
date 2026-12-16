export const CONTENT = {
  brand: 'ACADEMY ACADEMY',

  nav: {
    links: [
      { label: 'Services', href: '#services' },
      { label: 'Subjects', href: '#subjects' },
      { label: 'Process', href: '#how-it-works' },
      { label: 'FAQ', href: '#faq' },
      { label: 'Inquiry', href: '#inquiry' },
      { label: 'Contact', href: '#contact' },
    ],
    cta: 'Book a session',
    ctaHref: '/login?next=/dashboard/book',
  },

  hero: {
    eyebrow: 'LIVE · 1-ON-1',
    eyebrowSub: 'UK · GCC · ONLINE',
    line1: 'Learn it live.',
    line2: 'Finish it',
    line3: 'right.',
    arabic: 'تعلّم مباشرة، وأنجز بإتقان',
    subheadline:
      'One-to-one and small-group live sessions with Arabic-speaking experts, built around your university syllabus. Recording and written notes after every class.',
    ctaPrimary: 'Book a session',
    ctaPrimaryHref: '/login?next=/dashboard/book',
    ctaSecondary: 'Chat on WhatsApp',
    proof: 'Recording and written notes after every class',
    trustSignals: ['UK', 'USA', 'Qatar', 'Kuwait', 'UAE', 'KSA', 'Egypt'],
    ticker: ['Engineering', 'Medicine', 'Business', 'Finance', 'Computing', 'Law', 'Capstone projects', 'MSc dissertations', 'EmSAT', 'MCAT', 'TOEFL'],
  },

  form: {
    heading: 'Start Your Journey',
    subheading: 'Tell us about yourself and we\'ll get back to you within 24 hours.',
    fields: {
      name: 'Full Name',
      phone: 'Phone Number',
      phonePlaceholder: 'e.g. +44 7700 900000',
      subject: 'Subject / Major',
      subjects: ['Engineering', 'Medicine', 'Business', 'Finance', 'Other'],
      university: 'University / Country',
    },
    submit: 'Submit Inquiry',
    toast: "Inquiry received — we'll contact you shortly",
  },

  contact: {
    heading: 'Direct Contact — Choose Your Region',
    offices: [
      {
        flag: '🇬🇧',
        country: 'United Kingdom',
        label: 'United Kingdom Office',
        tagline: 'Available 9am–9pm GMT',
        whatsappKey: 'UK' as const,
      },
      {
        flag: '🇶🇦',
        country: 'Qatar',
        label: 'Doha Office',
        tagline: 'Doha-based support team',
        whatsappKey: 'QATAR' as const,
      },
      {
        flag: '🇰🇼',
        country: 'Kuwait',
        label: 'Kuwait City Office',
        tagline: 'Kuwait City operations',
        whatsappKey: 'KUWAIT' as const,
      },
      {
        flag: '🇺🇸',
        country: 'United States',
        label: 'United States Office',
        tagline: 'Available for US-based students',
        whatsappKey: 'USA' as const,
      },
      {
        flag: '🇪🇬',
        country: 'Egypt',
        label: 'Egypt Office',
        tagline: 'Support for students in Egypt',
        whatsappKey: 'EGYPT' as const,
      },
    ],
  },

  social: {
    heading: 'Join the Axiom Network',
    instagram: {
      handle: '@academy_academy966',
      label: 'Follow on Instagram',
      sub: 'Updates, success stories & tips',
    },
    twitter: {
      handle: '@axiomacademy',
      label: 'Follow on X',
      sub: 'News, insights & announcements',
    },
    linktree: {
      label: 'All Our Links',
      sub: 'Booking, resources & more',
    },
  },

  footer: {
    copy: '© 2025 Axiom Academy · Built for ambitious students',
  },

  whatsappPopover: {
    title: 'Choose your region',
    options: [
      { flag: '🇬🇧', label: 'United Kingdom', key: 'UK' as const },
      { flag: '🇶🇦', label: 'Qatar', key: 'QATAR' as const },
      { flag: '🇰🇼', label: 'Kuwait', key: 'KUWAIT' as const },
      { flag: '🇺🇸', label: 'United States', key: 'USA' as const },
      { flag: '🇪🇬', label: 'Egypt', key: 'EGYPT' as const },
    ],
  },
} as const
