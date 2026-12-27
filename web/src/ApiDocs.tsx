import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Brand, ThemeButton } from './ui.tsx'

type Schema = { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; enum?: unknown[]; items?: Schema; anyOf?: Schema[]; minimum?: number; maximum?: number; minLength?: number; maxLength?: number; const?: unknown }
type Call = { tags: string[]; operationId: string; 'x-roles'?: string[]; requestBody?: { content: { 'application/json': { schema: Schema } } } }
type Spec = { info: { description: string }; tags: { name: string; description: string }[]; paths: Record<string, Record<string, Call>> }
const ROLE: Record<string, string> = { patient: 'Patients', reception: 'Reception', nurse: 'Nurses', cashier: 'Cashiers', staff: 'Doctors, laboratory, imaging and pharmacy', support: 'Support', admin: 'Administrators' }
const kind = (s: Schema): string => s.enum ? s.enum.map(String).join(' or ') : s.anyOf ? s.anyOf.map(kind).join(' or ') : s.const !== undefined ? String(s.const) : s.type === 'array' ? `list of ${s.items ? kind(s.items) : 'anything'}` : s.type === 'object' ? 'object' : [s.type ?? 'anything'].flat().join(' or ')
const limit = (s: Schema) => s.maxLength && s.maxLength < 1e9 ? `, up to ${s.maxLength} letters` : s.minimum !== undefined && s.maximum !== undefined && s.maximum < 1e9 ? `, ${s.minimum} to ${s.maximum}` : ''
/** The API's reference, drawn from what the server says about itself. */
export function ApiDocs() {
  const [spec, setSpec] = useState<Spec | null>(null), [failed, setFailed] = useState(false), [q, setQ] = useState('')
  useEffect(() => { document.title = 'Wayline API'; fetch('/api/openapi.json').then((r) => r.json()).then(setSpec).catch(() => setFailed(true)) }, [])
  const calls = useMemo(() => Object.entries(spec?.paths ?? {}).flatMap(([path, methods]) => Object.entries(methods).map(([method, call]) => ({ path, method, call }))), [spec])
  const words = q.trim().toLowerCase(), shown = calls.filter((c) => !words || `${c.method} ${c.path} ${c.call.tags[0]} ${c.call['x-roles']?.join(' ') ?? 'open'}`.toLowerCase().includes(words))
  return <main className="api-docs"><header><Link to="/" aria-label="Wayline home"><Brand /></Link><ThemeButton /></header>
    <h1>Wayline API</h1><p>{spec?.info.description}</p>
    <p>This page is made from the server’s own routes. <a href="/api/openapi.json">Get it as an OpenAPI file</a> for Postman, code generators and other tools.</p>
    {failed && <p className="error" role="alert">The description didn’t load. Reload the page.</p>}
    {spec && <><input type="search" aria-label="Find a call" placeholder="Find a call, such as wards or prescriptions" value={q} onChange={(e) => setQ(e.target.value)} /><p role="status" className="muted">{shown.length} of {calls.length} calls</p>
      {spec.tags.map((g) => { const list = shown.filter((c) => c.call.tags[0] === g.name); return list.length > 0 && <details key={g.name} open={!!words}><summary><h2>{g.name} <small>{list.length}</small></h2></summary><p>{g.description}</p><ul>{list.map(({ path, method, call }) => { const body = call.requestBody?.content['application/json'].schema
        return <li key={method + path}><p><b className={`verb ${method}`}>{method.toUpperCase()}</b><code>{path}</code></p><small>{call['x-roles'] ? `For: ${call['x-roles'].map((r) => ROLE[r] ?? r).join(', ')}` : 'No login needed'}</small>
          {body?.properties && <div className="scroll"><table><thead><tr><th>Field</th><th>What it takes</th><th>Needed</th></tr></thead><tbody>{Object.entries(body.properties).map(([name, s]) => <tr key={name}><th scope="row"><code>{name}</code></th><td>{kind(s)}{limit(s)}</td><td>{body.required?.includes(name) ? 'Yes' : 'No'}</td></tr>)}</tbody></table></div>}</li> })}</ul></details> })}</>}</main>
}
