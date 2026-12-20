// Rows use immutable revisions within one host-defined collection. Only the
// server may assert a replacement. The caller owns authorization and storage.
const id = value => typeof value === 'string' && value.length > 0
const number = value => Number.isSafeInteger(value) && value >= 0
const order = (a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
function invalid() { throw TypeError('Invalid versioned row or replacement') }

function rowOf(row) {
  if (!row || !id(row.id) || !number(row.revision) || !number(row.position) ||
      ('deleted' in row && typeof row.deleted !== 'boolean')) invalid()
  const {id: name, revision, position} = row
  if (row.deleted) return {id:name, revision, position, deleted:true}
  if (!Object.hasOwn(row, 'value') || row.value === undefined) invalid()
  return {id:name, revision, position, value:row.value}
}

// Values are JSON data from the host. Field order is insignificant, array
// order is meaningful. Never use a row's content to infer its identity.
function equal(a, b) {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length &&
    keys.every(k => Object.hasOwn(b, k) && equal(a[k], b[k]))
}

function replacements(previous, changes) {
  const aliases = new Map()
  function add(old, next) {
    if (!id(old) || !id(next) || (aliases.has(old) && aliases.get(old) !== next)) invalid()
    aliases.set(old, next)
  }
  for (const pair of previous) {
    if (!Array.isArray(pair) || pair.length !== 2) invalid()
    add(pair[0], pair[1])
  }
  for (const row of changes) {
    if (row && Object.hasOwn(row, 'previousId')) add(row.previousId, row.id)
  }
  const resolved = new Set()
  for (const name of aliases.keys()) {
    let value = name
    const chain = new Set()
    while (aliases.has(value) && !resolved.has(value)) {
      if (chain.has(value)) invalid()
      chain.add(value)
      value = aliases.get(value)
    }
    for (const k of chain) resolved.add(k)
  }
  return aliases
}

export function mergeRowPage(previous, changes) {
  const before = previous === null ? {rows:[], aliases:[]} : previous
  if (!Array.isArray(changes) || !Array.isArray(before?.rows) || !Array.isArray(before.aliases)) invalid()
  const aliases = replacements(before.aliases, changes)
  const entries = new Map()
  for (const source of [before.rows, changes]) {
    for (const input of source) {
      const row = rowOf(input)
      if (aliases.has(row.id)) continue
      const current = entries.get(row.id)
      if (current && current.revision === row.revision && !equal(row, current)) invalid()
      if (!current || row.revision > current.revision) entries.set(row.id, row)
    }
  }
  for (const name of aliases.values()) {
    if (!aliases.has(name) && !entries.has(name)) invalid()
  }
  return structuredClone({aliases:[...aliases], rows:[...entries.values()].sort(order)})
}
