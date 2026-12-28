import type { Problem } from './map-file.ts'
import { keepFocus } from './Panel.tsx'

const SHOWN = 50

export function Problems({ problems, pick }: { problems: Problem[]; pick: (id: string) => void }) {
  if (!problems.length) return null
  return (
    <section className='problems' aria-labelledby='problems-title'>
      <h2 id='problems-title'>Problems ({problems.length})</h2>
      <ul>
        {problems.slice(0, SHOWN).map(({ level, id, message }, i) => {
          // The text can come from a file: shown only as text, and cut
          const text = `${level === 'error' ? 'Error' : 'Warning'}: ${message.slice(0, 200)}`
          return (
            <li key={i} className={level}>
              {id ? <button type='button' onMouseDown={keepFocus} onClick={() => pick(id)}>{text}</button> : text}
            </li>
          )
        })}
      </ul>
      {problems.length > SHOWN && <p>and {problems.length - SHOWN} more</p>}
    </section>
  )
}
