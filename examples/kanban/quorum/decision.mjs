// Обёртка над деревом Quorum: числа -> имена вариантов, результат -> строка.
// Условия решения живут только в quorum.alula.md; пакет Alula.js здесь не импортируется.
import {readFileSync} from 'node:fs'

const COUNTS = ['Zero', 'One', 'Two', 'Three']
const tree = JSON.parse(readFileSync(new URL('quorum.json', import.meta.url), 'utf8'))

// load — загрузчик Alula.js, load(tree) -> функция решения. Возвращает decide(yes, no) -> строка.
export function quorum(load, compiled = tree, loadDecision) {
  if (typeof load !== 'function') throw new TypeError('load must be a function')
  const run = (loadDecision ?? load)(compiled)
  return (yes, no) => {
    if (!Number.isInteger(yes) || !Number.isInteger(no) || yes < 0 || yes > 3 || no < 0 || no > 3) {
      throw new RangeError('yes and no must be integers 0..3')
    }
    if (loadDecision) return run({yes:COUNTS[yes], no:COUNTS[no]}).name
    return run({
      yes: {$variant: 'GolosaDa', name: COUNTS[yes]},
      no: {$variant: 'GolosaProtiv', name: COUNTS[no]}
    }).name
  }
}
