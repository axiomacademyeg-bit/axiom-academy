export interface DisciplineData {
  id: string
  slug: string
  label: string
  labelAr: string
  color: 'lime' | 'cyan'
  tagline: string
  taglineAr: string
  description: string
  descriptionAr: string
  fields: string[]
}

export interface SubjectEntry {
  slug: string
  name: string
  nameAr: string
  domainId: string
  domainSlug: string
  domainLabel: string
  domainLabelAr: string
  color: 'lime' | 'cyan'
  tagline: string
  taglineAr: string
  description: string
  descriptionAr: string
  isDomain: boolean
  relatedSlugs: string[]
}

export function slugifySubject(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export const DISCIPLINES_DATA: DisciplineData[] = [
  {
    id: 'engineering',
    slug: 'engineering',
    label: 'Engineering',
    labelAr: 'الهندسة',
    color: 'lime',
    tagline: 'From civil structures to aerospace systems',
    taglineAr: 'من الهياكل المدنية إلى أنظمة الطيران والفضاء',
    description:
      "From foundational engineering sciences to advanced specializations. We support undergraduate and master's students with weekly tutorials, coursework, projects, and exam preparation across all major engineering disciplines.",
    descriptionAr:
      'من أساسيات العلوم الهندسية إلى التخصصات الدقيقة والمتقدمة. ندعم طلاب البكالوريوس والماجستير بحصص أسبوعية مباشرة، ومساعدة في المشاريع والواجبات، ومراجعات مكثفة للاختبارات في جميع فروع الهندسة.',
    fields: [
      'Mechanical Engineering', 'Civil Engineering', 'Electrical Engineering',
      'Chemical Engineering', 'Aerospace Engineering', 'Biomedical Engineering',
      'Environmental Engineering', 'Industrial Engineering', 'Mechatronics',
      'Materials Science', 'Structural Engineering', 'Control Systems',
      'Thermodynamics', 'Fluid Mechanics', 'Manufacturing Engineering',
      'Petroleum Engineering', 'Systems Engineering',
    ],
  },
  {
    id: 'medicine',
    slug: 'medicine-and-health',
    label: 'Medicine & Health',
    labelAr: 'الطب والعلوم الصحية',
    color: 'cyan',
    tagline: 'Pre-clinical foundations to clinical mastery',
    taglineAr: 'من الأساسيات ما قبل السريرية إلى الإتقان الإكلينيكي',
    description:
      'Pre-clinical foundations to clinical mastery and licensing exam preparation. Our medical tutors have deep subject knowledge and understand the pressures of medical education in UK and Gulf institutions.',
    descriptionAr:
      'تغطية شاملة من العلوم الطبية الأساسية إلى التدريب الإكلينيكي والتحضير لاختبارات الترخيص الطبي. نخبة من المتخصصين ذوي الخبرة في مناهج كليات الطب في بريطانيا ودول الخليج.',
    fields: [
      'Medicine (MBBS/MD)', 'Pharmacy', 'Dentistry', 'Nursing',
      'Biomedical Science', 'Public Health', 'Physiology', 'Anatomy',
      'Pharmacology', 'Pathology', 'Microbiology', 'Biochemistry',
      'Clinical Medicine', 'Optometry', 'Radiography', 'Paramedic Science',
      'PLAB Preparation', 'USMLE Preparation',
    ],
  },
  {
    id: 'business',
    slug: 'business',
    label: 'Business',
    labelAr: 'إدارة الأعمال',
    color: 'lime',
    tagline: 'Strategy, operations, and analytical rigor',
    taglineAr: 'الإستراتيجية والعمليات والتحليل الإداري المتقدم',
    description:
      "Strategic, analytical, and operational business support across undergraduate, master's, and MBA programmes. We align our teaching with your university's specific marking criteria and grading style.",
    descriptionAr:
      'دعم أكاديمي متكامل في الإدارة والإستراتيجية والعمليات لطلاب البكالوريوس والماجستير وMBA، مصمم وفق معايير التقييم الخاصة بجامعتك.',
    fields: [
      'Business Administration', 'Management', 'Marketing', 'Human Resources',
      'Operations Management', 'Entrepreneurship', 'MBA Programmes',
      'Supply Chain Management', 'International Business', 'Project Management',
      'Digital Marketing', 'Organizational Behavior', 'Business Analytics',
      'Strategic Management', 'Retail Management', 'Hospitality Management',
    ],
  },
  {
    id: 'finance',
    slug: 'finance-and-economics',
    label: 'Finance & Economics',
    labelAr: 'المالية والاقتصاد',
    color: 'cyan',
    tagline: 'From valuation models to derivatives',
    taglineAr: 'من نماذج التقييم المالي إلى المشتقات والاقتصاد القياسي',
    description:
      'From corporate finance theory to advanced financial modeling and professional certification prep. Our tutors include CFA charterholders and investment professionals with real-world deal experience.',
    descriptionAr:
      'من نظريات تمويل الشركات والمحاسبة إلى النمذجة المالية المتقدمة والتحضير لشهادات CFA، بإشراف متخصصين يجمعون بين الخبرة الأكاديمية والعملية.',
    fields: [
      'Finance', 'Economics', 'Accounting', 'Investment Analysis',
      'Financial Modeling', 'CFA Preparation', 'Risk Management',
      'Econometrics', 'Banking', 'Auditing', 'Corporate Finance',
      'Derivatives', 'Portfolio Management', 'Islamic Finance',
      'Financial Reporting', 'Macroeconomics', 'Microeconomics',
    ],
  },
  {
    id: 'computing',
    slug: 'computing-and-tech',
    label: 'Computing & Tech',
    labelAr: 'الحاسب والتقنية',
    color: 'lime',
    tagline: 'AI, software, data, and beyond',
    taglineAr: 'الذكاء الاصطناعي وهندسة البرمجيات وعلوم البيانات',
    description:
      'From core programming fundamentals to cutting-edge machine learning and cloud infrastructure. We support students at all levels — from first-year coding to PhD-level AI research.',
    descriptionAr:
      'من أساسيات البرمجة والخوارزميات إلى تعلم الآلة والذكاء الاصطناعي وأمن المعلومات. نرافق الطلاب من السنة الأولى وحتى أبحاث الماجستير والدكتوراه.',
    fields: [
      'Computer Science', 'Data Science', 'Artificial Intelligence',
      'Machine Learning', 'Cybersecurity', 'Software Engineering',
      'Cloud Computing', 'Information Systems', 'Database Management',
      'Web Development', 'Mobile Development', 'Network Engineering',
      'Computer Networks', 'Operating Systems', 'Data Engineering',
      'Deep Learning', 'Natural Language Processing',
    ],
  },
  {
    id: 'sciences',
    slug: 'sciences',
    label: 'Sciences',
    labelAr: 'العلوم الأساسية والتطبيقية',
    color: 'cyan',
    tagline: 'Pure and applied sciences at every level',
    taglineAr: 'العلوم البحتة والتطبيقية لجميع المستويات الجامعية',
    description:
      'Pure and applied sciences from A-level foundations to postgraduate research. Our science tutors hold advanced degrees and have research experience in their specialist areas.',
    descriptionAr:
      'الرياضيات والفيزياء والكيمياء والأحياء من المستوى التأسيسي وحتى الدراسات العليا، مع شرح مبسط وعميق وتدريب عملي على حل المسائل والاختبارات.',
    fields: [
      'Mathematics', 'Statistics', 'Physics', 'Chemistry',
      'Biology', 'Biochemistry', 'Environmental Science', 'Neuroscience',
      'Geology', 'Astrophysics', 'Genetics', 'Marine Biology',
      'Applied Mathematics', 'Linear Algebra', 'Calculus',
      'Organic Chemistry', 'Quantum Mechanics',
    ],
  },
  {
    id: 'humanities',
    slug: 'law-and-humanities',
    label: 'Law & Humanities',
    labelAr: 'القانون والعلوم الإنسانية',
    color: 'lime',
    tagline: 'Critical thinking across disciplines',
    taglineAr: 'التحليل القانوني والتفكير النقدي والبحث الأكاديمي',
    description:
      'From legal analysis and case study to social science research and academic writing. Our humanities tutors combine subject expertise with a deep understanding of UK and Gulf academic standards.',
    descriptionAr:
      'من القانون الدولي ودراسة القضايا إلى علم النفس والعمارة والعلوم السياسية، مع التركيز على منهجية البحث والكتابة الأكاديمية وفق معايير جامعات بريطانيا والخليج.',
    fields: [
      'Law', 'International Law', 'Psychology', 'Sociology',
      'Political Science', 'Linguistics', 'Architecture', 'Urban Planning',
      'Philosophy', 'History', 'International Relations', 'Education',
      'Anthropology', 'English Literature', 'Media Studies',
      'Social Policy', 'Criminology', 'Public Administration',
    ],
  },
]

const FIELD_AR_MAP: Record<string, string> = {
  'Mechanical Engineering': 'الهندسة الميكانيكية',
  'Civil Engineering': 'الهندسة المدنية',
  'Electrical Engineering': 'الهندسة الكهربائية',
  'Chemical Engineering': 'الهندسة الكيميائية',
  'Aerospace Engineering': 'هندسة الطيران والفضاء',
  'Biomedical Engineering': 'الهندسة الطبية الحيوية',
  'Environmental Engineering': 'الهندسة البيئية',
  'Industrial Engineering': 'الهندسة الصناعية',
  'Mechatronics': 'هندسة الميكاترونكس',
  'Materials Science': 'علم المواد',
  'Structural Engineering': 'الهندسة الإنشائية',
  'Control Systems': 'أنظمة التحكم',
  'Thermodynamics': 'الديناميكا الحرارية',
  'Fluid Mechanics': 'ميكانيكا الموائع',
  'Manufacturing Engineering': 'هندسة التصنيع',
  'Petroleum Engineering': 'هندسة البترول',
  'Systems Engineering': 'هندسة النظم',
  'Medicine (MBBS/MD)': 'الطب البشري (MBBS/MD)',
  'Pharmacy': 'الصيدلة',
  'Dentistry': 'طب الأسنان',
  'Nursing': 'التمريض',
  'Biomedical Science': 'العلوم الطبية الحيوية',
  'Public Health': 'الصحة العامة',
  'Physiology': 'علم وظائف الأعضاء (الفسيولوجيا)',
  'Anatomy': 'علم التشريح',
  'Pharmacology': 'علم الأدوية',
  'Pathology': 'علم الأمراض',
  'Microbiology': 'الأحياء الدقيقة',
  'Biochemistry': 'الكيمياء الحيوية',
  'Clinical Medicine': 'الطب السريري',
  'Optometry': 'البصريات',
  'Radiography': 'الأشعة والتصوير الطبي',
  'Paramedic Science': 'علوم الطوارئ والإسعاف',
  'PLAB Preparation': 'التحضير لاختبار PLAB',
  'USMLE Preparation': 'التحضير لاختبار USMLE',
  'Business Administration': 'إدارة الأعمال',
  'Management': 'الإدارة العامة',
  'Marketing': 'التسويق',
  'Human Resources': 'الموارد البشرية',
  'Operations Management': 'إدارة العمليات',
  'Entrepreneurship': 'ريادة الأعمال',
  'MBA Programmes': 'برامج ماجستير إدارة الأعمال (MBA)',
  'Supply Chain Management': 'إدارة سلاسل الإمداد',
  'International Business': 'الأعمال الدولية',
  'Project Management': 'إدارة المشاريع',
  'Digital Marketing': 'التسويق الرقمي',
  'Organizational Behavior': 'السلوك التنظيمي',
  'Business Analytics': 'تحليلات الأعمال',
  'Strategic Management': 'الإدارة الإستراتيجية',
  'Retail Management': 'إدارة التجزئة',
  'Hospitality Management': 'إدارة الضيافة والفنادق',
  'Finance': 'المالية والتمويل',
  'Economics': 'الاقتصاد',
  'Accounting': 'المحاسبة',
  'Investment Analysis': 'تحليل الاستثمارات',
  'Financial Modeling': 'النمذجة المالية',
  'CFA Preparation': 'التحضير لشهادة CFA',
  'Risk Management': 'إدارة المخاطر',
  'Econometrics': 'الاقتصاد القياسي',
  'Banking': 'العلوم المصرفية',
  'Auditing': 'المراجعة والتدقيق',
  'Corporate Finance': 'تمويل الشركات',
  'Derivatives': 'المشتقات المالية',
  'Portfolio Management': 'إدارة المحافظ الاستثمارية',
  'Islamic Finance': 'التمويل الإسلامي',
  'Financial Reporting': 'التقارير المالية',
  'Macroeconomics': 'الاقتصاد الكلي',
  'Microeconomics': 'الاقتصاد الجزئي',
  'Computer Science': 'علوم الحاسب',
  'Data Science': 'علم البيانات',
  'Artificial Intelligence': 'الذكاء الاصطناعي',
  'Machine Learning': 'تعلم الآلة',
  'Cybersecurity': 'الأمن السيبراني',
  'Software Engineering': 'هندسة البرمجيات',
  'Cloud Computing': 'الحوسبة السحابية',
  'Information Systems': 'نظم المعلومات',
  'Database Management': 'إدارة قواعد البيانات',
  'Web Development': 'تطوير الويب',
  'Mobile Development': 'تطوير تطبيقات الجوال',
  'Network Engineering': 'هندسة الشبكات',
  'Computer Networks': 'شبكات الحاسب',
  'Operating Systems': 'نظم التشغيل',
  'Data Engineering': 'هندسة البيانات',
  'Deep Learning': 'التعلم العميق',
  'Natural Language Processing': 'معالجة اللغات الطبيعية',
  'Mathematics': 'الرياضيات',
  'Statistics': 'الإحصاء',
  'Physics': 'الفيزياء',
  'Chemistry': 'الكيمياء',
  'Biology': 'الأحياء',
  'Environmental Science': 'علوم البيئة',
  'Neuroscience': 'علم الأعصاب',
  'Geology': 'الجيولوجيا',
  'Astrophysics': 'الفيزياء الفلكية',
  'Genetics': 'علم الوراثة',
  'Marine Biology': 'الأحياء البحرية',
  'Applied Mathematics': 'الرياضيات التطبيقية',
  'Linear Algebra': 'الجبر الخطي',
  'Calculus': 'التفاضل والتكامل',
  'Organic Chemistry': 'الكيمياء العضوية',
  'Quantum Mechanics': 'ميكانيكا الكم',
  'Law': 'القانون',
  'International Law': 'القانون الدولي',
  'Psychology': 'علم النفس',
  'Sociology': 'علم الاجتماع',
  'Political Science': 'العلوم السياسية',
  'Linguistics': 'اللغويات',
  'Architecture': 'الهندسة المعمارية',
  'Urban Planning': 'التخطيط العمراني',
  'Philosophy': 'الفلسفة',
  'History': 'التاريخ',
  'International Relations': 'العلاقات الدولية',
  'Education': 'التربية والتعليم',
  'Anthropology': 'علم الإنسان (الأنثروبولوجيا)',
  'English Literature': 'الأدب الإنجليزي',
  'Media Studies': 'دراسات الإعلام',
  'Social Policy': 'السياسة الاجتماعية',
  'Criminology': 'علم الجريمة',
  'Public Administration': 'الإدارة العامة والسياسات',
}

function buildCatalog(): SubjectEntry[] {
  const map = new Map<string, SubjectEntry>()

  for (const d of DISCIPLINES_DATA) {
    const fieldSlugs = d.fields.map((f) => slugifySubject(f))
    map.set(d.slug, {
      slug: d.slug,
      name: d.label,
      nameAr: d.labelAr,
      domainId: d.id,
      domainSlug: d.slug,
      domainLabel: d.label,
      domainLabelAr: d.labelAr,
      color: d.color,
      tagline: d.tagline,
      taglineAr: d.taglineAr,
      description: d.description,
      descriptionAr: d.descriptionAr,
      isDomain: true,
      relatedSlugs: fieldSlugs.slice(0, 8),
    })

    for (const field of d.fields) {
      const fSlug = slugifySubject(field)
      if (map.has(fSlug)) continue
      const fieldAr = FIELD_AR_MAP[field] ?? field
      const siblings = fieldSlugs.filter((s) => s !== fSlug).slice(0, 6)
      map.set(fSlug, {
        slug: fSlug,
        name: field,
        nameAr: fieldAr,
        domainId: d.id,
        domainSlug: d.slug,
        domainLabel: d.label,
        domainLabelAr: d.labelAr,
        color: d.color,
        tagline: `${d.label} · 1-on-1 University Tutoring (UK & Gulf)`,
        taglineAr: `${d.labelAr} · حصص جامعية مباشرة فردية (بريطانيا والخليج)`,
        description: `One-to-one live ${field} tutoring tailored to your university syllabus across the UK, Qatar, Kuwait, UAE, Saudi Arabia, Bahrain, and Oman. Covers weekly lectures, coursework guidance, capstone support, and past-paper exam preparation — with a full recording and written notes after every class.`,
        descriptionAr: `حصص مباشرة فردية (1-on-1) في مادة ${fieldAr} مصممة وفق منهج جامعتك في بريطانيا وقطر والكويت والإمارات والسعودية والبحرين وعُمان. نغطي المحاضرات الأسبوعية، والواجبات والمشاريع، والمراجعة النهائية للاختبارات مع تسجيل كامل وملخص مكتوب بعد كل حصة.`,
        isDomain: false,
        relatedSlugs: [d.slug, ...siblings],
      })
    }
  }

  return Array.from(map.values())
}

export const SUBJECT_CATALOG: SubjectEntry[] = buildCatalog()

const SUBJECT_BY_SLUG = new Map<string, SubjectEntry>(
  SUBJECT_CATALOG.map((entry) => [entry.slug, entry]),
)

export function getSubjectBySlug(slug: string): SubjectEntry | null {
  return SUBJECT_BY_SLUG.get(slug.toLowerCase()) ?? null
}
