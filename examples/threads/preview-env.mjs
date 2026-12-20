// Module-local services for the exported, disposable Canopus view.
const values = new Map()
export const previewStorage = {
  getItem: key => values.get(String(key)) ?? null,
  setItem(key, value) { values.set(String(key), String(value)) },
  removeItem(key) { values.delete(String(key)) }
}
export const previewMedia = undefined
export async function previewFetch() {
  return {ok:false, status:503, json:async()=>({available:false})}
}
