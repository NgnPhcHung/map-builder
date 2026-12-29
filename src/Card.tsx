import { GATE_COLOUR, ROAD_COLOURS } from './assets.ts'
import { CARDS, cellAt } from './pictures.ts'

const SIDE = 64 // CSS pixels of the picture: a cell of the sheet has three times as many
const SHEET = `${CARDS.columns * SIDE}px ${Math.ceil(CARDS.names.length / CARDS.columns) * SIDE}px`
// What has no model has a colour in place of a picture
// The Land cards have the colours of high, low and flat land
const SWATCHES: Record<string, string> = { ...ROAD_COLOURS, gate: GATE_COLOUR, garage: '#b56f00', raise: '#ebd4a0', lower: '#adc6e6', clear: '#fdfefb' }

export function Card({ name, label, size, pressed, disabled, onClick }: { name: string; label: string; size?: string; pressed: boolean; disabled?: boolean; onClick: () => void }) {
  const [x, y] = cellAt(CARDS.names.indexOf(name), SIDE, CARDS.columns)
  const colour = SWATCHES[name]
  return (
    <button type='button' className='card' aria-pressed={pressed} aria-disabled={disabled} onClick={onClick}>
      {colour ? (
        <span className='picture' aria-hidden='true'>
          <span className={name === 'gate' ? 'line' : name === 'clear' ? 'flat' : undefined} style={{ background: colour }} />
        </span>
      ) : (
        <span className='picture' aria-hidden='true' style={{ backgroundImage: `url(${CARDS.file})`, backgroundSize: SHEET, backgroundPosition: `${-x}px ${-y}px` }} />
      )}
      <span className='name'>{label}</span>
      {size && <span className='size'>{size}</span>}
    </button>
  )
}
