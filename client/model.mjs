// Flat wire records. Keep field names, wire keys and translated labels separate.
const own = (o, k) => Object.hasOwn(o, k)
const issue = (name, message) => ({path: name === null ? [] : [name], message})

function scalar(field, value) {
  if (value === null && field.nullable) return true
  if (field.type === 'integer')
    return Number.isSafeInteger(value) && value >= (field.min ?? -Infinity) &&
      value <= (field.max ?? Infinity)
  if (field.type === 'boolean') return typeof value === 'boolean'
  return typeof value === 'string' && (!field.nonblank || value.trim() !== '') &&
    (field.maxLength === undefined || value.length <= field.maxLength)
}

export function model(definitions, checks = []) {
  const keys = new Map(), fields = new Map()
  for (const [source, spec] of Object.entries(definitions)) {
    if (spec.skip) continue
    const f = Object.freeze({type: 'string', wire: source, ...spec, source,
      aliases: Object.freeze([...(spec.aliases ?? [])])})
    if (!['string', 'integer', 'boolean'].includes(f.type)) throw TypeError(source)
    if (f.type !== 'string' && (f.nonblank || f.maxLength !== undefined)) throw TypeError(source)
    if (f.min !== undefined || f.max !== undefined) {
      if (f.type !== 'integer' || !Number.isSafeInteger(f.min ?? 0) ||
          !Number.isSafeInteger(f.max ?? 0) || f.min > f.max) throw RangeError(source)
    }
    if (f.maxLength !== undefined && (!Number.isSafeInteger(f.maxLength) || f.maxLength < 0))
      throw RangeError(source)
    for (const k of [f.wire, ...f.aliases]) {
      if (typeof k !== 'string' || !k || keys.has(k)) throw TypeError('Duplicate or invalid key: ' + k)
      keys.set(k, f)
    }
    fields.set(source, f)
  }
  const names = [...fields.keys()]
  const rules = [...checks]
  function decode(input, base) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        ![null, Object.prototype].includes(Object.getPrototypeOf(input)))
      return {issues: [issue(null, 'object required')]}
    const data = Object.create(null), issues = []
    for (const [key, value] of Object.entries(input)) {
      const field = keys.get(key)
      if (!field) issues.push(issue(key, 'unknown field'))
      else if (own(data, field.source)) issues.push(issue(field.source, 'duplicate field'))
      else {
        data[field.source] = value
        if (!scalar(field, value)) issues.push(issue(field.source, 'invalid value'))
      }
    }
    for (const [name, field] of fields)
      if (!field.optional && !own(data, name)) issues.push(issue(name, 'required'))
    if (issues.length) return {issues}
    const candidate = Object.freeze({...base, ...data})
    for (const rule of rules) {
      const error = rule(candidate)
      if (error) issues.push(issue(error.field ?? null, error.message))
    }
    return issues.length ? {issues} : {value: candidate}
  }
  function parse(text, base) {
    // JSON.parse loses repeated keys. The accepted payload is a flat scalar record.
    if (typeof text !== 'string') return {issues: [issue(null, 'JSON text required')]}
    let raw
    try { raw = JSON.parse(text) }
    catch { return {issues: [issue(null, 'invalid JSON')]} }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
        Object.values(raw).some(v => v !== null && typeof v === 'object'))
      return decode(raw, base)
    const seen = new Set()
    for (const match of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:/g)) {
      const key = JSON.parse(match[1])
      if (seen.has(key)) return {issues: [issue(keys.get(key)?.source ?? key, 'duplicate field')]}
      seen.add(key)
    }
    return decode(raw, base)
  }
  function select(list, optional = false) {
    if (new Set(list).size !== list.length) throw TypeError('duplicate selection')
    return model(Object.fromEntries(list.map(name => {
      const field = fields.get(name)
      if (!field) throw TypeError('unknown field: ' + name)
      return [name, optional ? {...field, optional: true} : field]
    })), rules)
  }
  function schema({strict = true, output = false} = {}) {
    const properties = Object.create(null), required = []
    if (strict && rules.length) throw TypeError('model check requires native validation')
    for (const f of fields.values()) {
      if (strict && (f.nonblank || f.maxLength !== undefined || (!output && f.aliases.length)))
        throw TypeError('nonportable wire rule: ' + f.source)
      properties[f.wire] = {type: f.nullable ? [f.type, 'null'] : f.type}
      if (f.type === 'integer') Object.assign(properties[f.wire], {
        minimum: f.min ?? Number.MIN_SAFE_INTEGER, maximum: f.max ?? Number.MAX_SAFE_INTEGER})
      if (f.maxLength !== undefined) properties[f.wire]['x-max-utf16'] = f.maxLength
      if (f.nonblank) properties[f.wire]['x-nonblank'] = true
      if (!output && f.aliases.length) properties[f.wire]['x-input-aliases'] = f.aliases
      if (!f.optional) required.push(f.wire)
    }
    return {type: 'object', additionalProperties: false, properties, required}
  }
  return Object.freeze({
    decode, parse, schema,
    openapi(options) {
      return {openapi: '3.1.0', info: {title: 'Record', version: '1'}, paths: {},
        components: {schemas: {Record: schema(options)}}}
    },
    pick: list => select(list),
    omit(list) {
      for (const name of list) if (!fields.has(name)) throw TypeError('unknown field: ' + name)
      return select(names.filter(n => !list.includes(n)))
    },
    partial: () => select(names, true),
    encode(value) {
      const wire = Object.fromEntries(names.filter(n => own(value, n)).map(n => [fields.get(n).wire, value[n]]))
      const result = decode(wire)
      if (result.issues) throw TypeError('invalid output record')
      return wire
    },
    '~standard': Object.freeze({version: 1, vendor: 'novaui', validate: input => decode(input)})
  })
}

// Replace the text node only. Recreating the input discards selection and IME state.
export function setFieldLabel(input, text) {
  const label = input.labels?.[0]
  if (!label || typeof text !== 'string') throw TypeError('Expected a labelled input and text')
  const caption = Array.from(label.childNodes).find(node => node.nodeType === 3 && node.data.trim())
  if (!caption) throw TypeError('Expected a text caption')
  caption.data = text
}
