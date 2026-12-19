// The host supplies the policy independently from the untrusted JSON input.
export function reviewGate(required, start) {
  function names(list) {
    if (!Array.isArray(list) || list.length !== 3) throw new TypeError('expected three checks')
    const unique = new Set()
    for (const id of list) {
      if (typeof id !== 'string' || !id.trim() || id !== id.trim() || unique.has(id))
        throw new TypeError('invalid or duplicate check')
      unique.add(id)
    }
    return unique
  }
  const policy = names(required)
  return input => {
    if (typeof input?.card !== 'string' || !input.card.trim()) throw new TypeError('missing card')
    const checks = names(input.checks)
    for (const id of checks) {
      if (!policy.has(id)) throw new TypeError('unexpected check')
    }
    return start({card:input.card, checks:[...checks]})
  }
}
