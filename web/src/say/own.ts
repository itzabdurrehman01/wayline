// What people wrote, and names of medicines and tests. These must never be translated, even when the same words are
// also on a button, so the answers from the server are searched for them before a page is drawn.
const WRITTEN = new Set(['note', 'notes', 'text', 'reason', 'complaint', 'diagnosis', 'advice', 'medicine', 'medicines', 'dose', 'howOften', 'treatment', 'what', 'question', 'findings', 'conclusion', 'reply', 'answer', 'watch', 'endNote', 'handledNote', 'allergyReason', 'riskReason', 'condition', 'problem', 'done', 'test', 'scan', 'against', 'usualDoctor'])
const NAMED = new Set(['results', 'notes'])
export const own = new Set<string>()

export function keepWritten(data: unknown, inside = '') {
  if (Array.isArray(data)) for (const x of data) typeof x === 'string' && (inside === 'allergies' || WRITTEN.has(inside)) ? own.add(x.trim()) : keepWritten(x, inside)
  else if (data && typeof data === 'object') for (const [key, value] of Object.entries(data)) {
    if (typeof value !== 'string') keepWritten(value, key)
    else if (WRITTEN.has(key) || (key === 'detail' && (inside === 'notes' || 'what' in data)) || // a queue's detail is a hospital name, not a note
      (NAMED.has(inside) && (key === 'name' || key === 'value'))) own.add(value.trim())
  }
}
