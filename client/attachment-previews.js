// A preview URL belongs to one attachment version. Removing the handle does
// not destroy the File, which may still belong to a draft or a delivery card.
export function attachmentPreviews(urls = globalThis.URL) {
  const items = new Map()
  function release(id) {
    const old = items.get(id)
    if (!old) return
    items.delete(id)
    urls.revokeObjectURL(old.src)
  }
  function source({id, blob}) {
    if (!id || typeof id !== 'string' || !blob) throw new TypeError('Invalid preview')
    const old = items.get(id)
    if (old?.blob === blob) return old.src
    const src = urls.createObjectURL(blob)
    release(id)
    items.set(id, {blob, src})
    return src
  }
  function retain(files) {
    const next = new Map()
    for (const file of files) {
      if (!file?.id || typeof file.id !== 'string' || !file.blob || next.has(file.id))
        throw new TypeError('Invalid attachment list')
      next.set(file.id, file.blob)
    }
    for (const [id, old] of items) if (next.get(id) !== old.blob) release(id)
  }
  function clear() {
    for (const id of items.keys()) release(id)
  }
  return {source, release, retain, clear}
}
