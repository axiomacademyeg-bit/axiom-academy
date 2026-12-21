/* eslint-disable react-refresh/only-export-components -- provider + hook live together */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type Lang = 'en' | 'ar'

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem('pa-lang')
    if (saved === 'ar' || saved === 'en') return saved
  } catch { /* storage blocked */ }
  return typeof navigator !== 'undefined' && navigator.language?.startsWith('ar') ? 'ar' : 'en'
}

type LangCtx = { lang: Lang; toggle: () => void }
const LangContext = createContext<LangCtx | null>(null)

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initialLang)
  useEffect(() => {
    try { localStorage.setItem('pa-lang', lang) } catch { /* ignore */ }
  }, [lang])
  return (
    <LangContext.Provider value={{ lang, toggle: () => setLang((l) => (l === 'ar' ? 'en' : 'ar')) }}>
      {children}
    </LangContext.Provider>
  )
}

export function useLang(): LangCtx {
  const ctx = useContext(LangContext)
  if (!ctx) throw new Error('useLang outside LangProvider')
  return ctx
}
