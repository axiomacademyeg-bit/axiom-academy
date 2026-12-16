import { useT } from './data'

/* Status as an ink stamp (handwritten, slightly rotated) instead of a UI pill. */
export default function Stamp({ value }: { value: string }) {
  const { status } = useT()
  return <span className={`ink-stamp ink-${value}`}>{status(value)}</span>
}
