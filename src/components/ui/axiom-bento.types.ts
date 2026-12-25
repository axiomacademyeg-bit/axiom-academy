/** Contract between the admin Overview (data) and the bento dashboard (presentation).
 *  Every string arrives already translated; every number is real. Empty arrays mean "nothing yet". */
export interface BentoMetric { id: string; label: string; value: number; trend: number | null; hint?: string; active: boolean; onClick: () => void }
/** One class on the fanned stack, soonest first (the soonest starts at the front). */
export interface BentoPass { id: string; ref: string; subject: string; student: string; tutor: string; day: string; time: string; status: string; onOpen: () => void }
export interface BentoSeriesPoint { label: string; contacts: number; paid: number }
export interface BentoSlice { id: string; label: string; value: number; active: boolean; onClick: () => void }
export interface BentoStep { id: string; label: string; value: number; active: boolean; onClick: () => void }
/** Start and end are minutes from Cairo midnight (0-1440). */
export interface BentoSlot { id: string; label: string; start: number; end: number; onOpen: () => void }
export interface BentoEvent { id: string; kind: 'contact' | 'signup' | 'request' | 'payment'; title: string; detail: string; time: string; amount?: string; onOpen: () => void }
export interface AxiomBentoProps {
  dir: 'ltr' | 'rtl'
  locale: string
  hero: { greeting: string; name: string; subtitle: string; moneyLabel: string; money: string; moneyHidden: boolean; onToggleMoney: () => void; toggleLabel: string; daily: { label: string; value: number }[]; dailyLabel: string; metrics: BentoMetric[] }
  passes: { title: string; items: BentoPass[]; empty: string; openLabel: string; bringForward: string }
  /** Most classes at the same time against the number of Zoom licences. Null while loading. */
  zoom: { title: string; unit: string; options: { id: string; label: string; peak: number; classes: number }[]; capacity: number; classesLabel: string; clash: string; fits: string } | null
  chart: { title: string; contactsLabel: string; paidLabel: string; ranges: { id: string; label: string; points: BentoSeriesPoint[] }[]; empty: string }
  sources: { title: string; items: BentoSlice[]; totalLabel: string; empty: string }
  /** The solid lime tile: first contact to paid. */
  funnel: { title: string; rateLabel: string; steps: BentoStep[]; hint: string }
  today: { title: string; slots: BentoSlot[]; nowMinutes: number; summary: string; empty: string }
  /** Null while loading or when the readout is unavailable. */
  pulse: { title: string; status: string; ok: boolean; facts: { label: string; value: string; bad?: boolean }[]; bars: { label: string; value: number }[]; barsLabel: string } | null
  events: { title: string; items: BentoEvent[]; empty: string }
}
