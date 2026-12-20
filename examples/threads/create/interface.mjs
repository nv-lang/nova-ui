// Check the application interface before rendering any command. Alula.js owns
// validation of control flow. Signatures do not assert behavioral equivalence.
function dictionary(entries) { return new Map(entries.map(({name,type})=>[name,type])) }

function same(actual, expected) {
  return actual.size === Object.keys(expected).length &&
    Object.entries(expected).every(([name,type])=>actual.has(name) && actual.get(name) === type)
}

function check(loaded, machine, profile) {
  if (typeof loaded.describe !== 'function') throw TypeError('Expected Alula.js with describe()')
  const spec = loaded.describe()
  if (spec.profile !== profile || spec.machine !== machine || spec.revision !== 1 ||
      spec.alula_version !== '0.34') throw TypeError('Expected '+machine+' revision 1')
  return spec
}

export function table(loaded, machine, result, variants) {
  const spec = check(loaded,machine,'alula/decision/1')
  const actual = new Map(spec.types.variants.map(t=>[t.name,JSON.stringify(t.cases.map(c=>c.name).sort())]))
  const fields = Object.keys(variants).filter(t=>t!==result).map(type=>[type.toLowerCase(),type])
  if (spec.ends.result !== result || !same(dictionary(spec.input.fields),Object.fromEntries(fields)) ||
      actual.size !== Object.keys(variants).length ||
      !Object.entries(variants).every(([type,list])=>actual.get(type)===JSON.stringify(list.split(' ').sort())))
    throw TypeError('Unexpected table interface for '+machine)
  return loaded
}

export function session(loaded,machine,initial,signals) {
  const spec = check(loaded,machine,'alula/session/1')
  const [host] = spec.parties
  const actual = new Map(host?.signals.map(s=>[s.name,s.fields.map(f=>f.name+':'+f.type).join(',')]))
  if (spec.ends.result !== 'str' || spec.initial !== initial || spec.parties.length !== 1 ||
      host.name !== 'host' || host.id !== 'host' || host.kind !== 'free_input' || !same(actual,signals))
    throw TypeError('Unexpected session interface for '+machine)
  return loaded
}
