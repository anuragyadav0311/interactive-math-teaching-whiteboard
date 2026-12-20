import { Icon } from '../ui/Icon.tsx'

// Small, named choices keep the sidebar usable by touch and keyboard. The
// original per-construction colour remains available independently of the palette.
const CONSTRUCTION_PALETTE = [
  { name: 'Rose', color: '#e11d48' },
  { name: 'Orange', color: '#ea580c' },
  { name: 'Gold', color: '#ca8a04' },
  { name: 'Teal', color: '#0d9488' },
  { name: 'Blue', color: '#2563eb' },
  { name: 'Orchid', color: '#c026d3' },
] as const

interface ConstructionColorControlProps {
  label: string
  defaultColor: string
  color?: string
  onChange: (color: string | undefined) => void
}

export function ConstructionColorControl({ label, defaultColor, color, onChange }: ConstructionColorControlProps) {
  const namedColor = CONSTRUCTION_PALETTE.find((choice) => choice.color === color?.toLowerCase())
  return (
    <div className="construction-color-control" role="group" aria-label={label}>
      <div className="construction-color-current" data-construction-color={color ?? defaultColor}>
        <strong>{label}</strong>
        <span className="construction-color-name">
          <span className="construction-color-chip" style={{ backgroundColor: color ?? defaultColor }} aria-hidden="true" />
          {namedColor?.name ?? color ?? 'Default'}
        </span>
      </div>
      <div className="construction-color-palette">
        {CONSTRUCTION_PALETTE.map((choice) => {
          const selected = namedColor === choice
          return (
            <button key={choice.color} type="button" className="construction-color-option"
              title={choice.name} aria-label={choice.name} aria-pressed={selected}
              onClick={() => { if (!selected) onChange(choice.color) }}>
              <span className="construction-color-chip" style={{ backgroundColor: choice.color }} aria-hidden="true" />
              {selected && <Icon name="check" size={11} />}
            </button>
          )
        })}
        <button type="button" className="construction-color-option is-default" aria-pressed={!color}
          onClick={() => { if (color) onChange(undefined) }}>
          {!color && <Icon name="check" size={11} />} Default
        </button>
      </div>
    </div>
  )
}
