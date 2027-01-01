import { resourceNameLimit, shortTextLimit, type Database, type Project, type Resource, type Service } from './model'

export const infrastructureFileLimit = 1024 * 1024
export const infrastructureNodeLimit = 100
const portLimit = 20
// Table names are saved in the notes, so they have to fit in contextLimit.
const tableTextLimit = 2000

export type NodeSpec = { name: string; ports?: string[]; tables?: string[]; runtimeTags?: string[]; upstreams?: string[] } & (
  | { kind: 'service'; serviceType: Service['serviceType'] }
  | { kind: 'database'; engine: Database['engine'] }
)
export type InfrastructureErrorCode = 'file-size' | 'syntax' | 'format' | 'empty' | 'node-limit'

export class InfrastructureImportError extends Error {
  constructor(readonly code: InfrastructureErrorCode) { super(code) }
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function name(value: unknown, pattern: RegExp): string | undefined {
  return typeof value === 'string' && value.length <= resourceNameLimit && pattern.test(value) ? value : undefined
}

function terraformResource(type: unknown, label: string): NodeSpec | undefined {
  switch (type) {
    case 'aws_db_instance':
    case 'aws_rds_cluster':
      return { kind: 'database', name: label, engine: 'Other' }
    case 'aws_dynamodb_table':
    case 'google_sql_database_instance':
    case 'azurerm_mssql_database':
      return { kind: 'database', name: label, engine: 'Other' }
    case 'aws_elasticache_cluster':
    case 'aws_elasticache_replication_group':
    case 'google_redis_instance':
    case 'azurerm_redis_cache':
      return { kind: 'service', name: label, serviceType: 'Cache' }
    case 'aws_lambda_function':
    case 'google_cloudfunctions2_function':
    case 'azurerm_linux_function_app':
    case 'azurerm_windows_function_app':
      return { kind: 'service', name: label, serviceType: 'Worker' }
    case 'aws_ecs_service':
    case 'google_cloud_run_v2_service':
    case 'azurerm_container_app':
      return { kind: 'service', name: label, serviceType: 'API' }
    default:
      return undefined
  }
}

/** Read configuration labels only; never copy values from state instances, outputs or provider fields. */
export function parseTerraformState(text: string): NodeSpec[] {
  if (new TextEncoder().encode(text).byteLength > infrastructureFileLimit) throw new InfrastructureImportError('file-size')
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new InfrastructureImportError('syntax') }
  const state = object(parsed)
  if (state?.version !== 4 || !Array.isArray(state.resources)) throw new InfrastructureImportError('format')

  const nodes: NodeSpec[] = []
  const seen = new Set<string>()
  for (const raw of state.resources) {
    const resource = object(raw)
    if (resource?.mode !== 'managed' || typeof resource.type !== 'string') continue
    const label = name(resource.name, /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/)
    if (!label) continue
    const spec = terraformResource(resource.type, label)
    if (!spec) continue
    // A module address distinguishes declarations during parsing only. Do not
    // include it (or instance keys) in the preview or saved resource records.
    const moduleAddress = typeof resource.module === 'string' ? resource.module : ''
    const key = JSON.stringify([moduleAddress, resource.type, label])
    if (seen.has(key)) continue
    seen.add(key)
    nodes.push(spec)
    if (nodes.length > infrastructureNodeLimit) throw new InfrastructureImportError('node-limit')
  }
  if (!nodes.length) throw new InfrastructureImportError('empty')
  return nodes
}

/** Format a port as `published:target`, without host addresses. Ports set through variables are left out. */
function portLabel(target: string, published = '', protocol = ''): string | undefined {
  const valid = (value: string) => {
    if (!/^\d{1,5}(?:-\d{1,5})?$/.test(value)) return false
    const [first, last = first] = value.split('-').map(Number)
    return first > 0 && first <= last && last <= 65535
  }
  if (!valid(target) || !/^(?:tcp|udp|sctp)?$/i.test(protocol)) return undefined
  return (valid(published) ? `${published}:` : '') + target + (/^(?:udp|sctp)$/i.test(protocol) ? `/${protocol.toLowerCase()}` : '')
}

/** Read `[[host:]published:]target[/protocol]`. */
function shortPort(value: string): string | undefined {
  const [ports, protocol] = value.split('/')
  const [target, published] = ports.split(':').reverse()
  return portLabel(target, published, protocol)
}

function withPorts(node: NodeSpec, labels: (string | undefined)[]): NodeSpec {
  const ports = [...new Set(labels.filter((label) => label !== undefined))].slice(0, portLimit)
  return ports.length ? { ...node, ports } : node
}

/** Inspect only direct YAML mappings. Aliases, environment, commands, and external includes are never resolved. */
export async function parseCompose(text: string): Promise<NodeSpec[]> {
  if (new TextEncoder().encode(text).byteLength > infrastructureFileLimit) throw new InfrastructureImportError('file-size')
  const { isMap, isScalar, isSeq, parseDocument } = await import('yaml')
  let document: ReturnType<typeof parseDocument>
  try { document = parseDocument(text, { version: '1.2', schema: 'core', stringKeys: true }) }
  catch { throw new InfrastructureImportError('syntax') }
  if (document.errors.length) throw new InfrastructureImportError('syntax')
  const root = document.contents
  if (!isMap(root)) throw new InfrastructureImportError('format')
  const services = root.get('services', true)
  if (!isMap(services)) throw new InfrastructureImportError('format')
  const nodes: NodeSpec[] = []
  for (const { key, value } of services.items) {
    const label = isScalar(key) ? name(key.value, /^[a-zA-Z0-9._-]+$/) : undefined
    if (!label || !isMap(value)) continue
    const image = value.get('image')
    const data = typeof image === 'string' ? dataImages.get(officialImage(image)) : undefined
    const list = value.get('ports', true)
    const ports = isSeq(list) ? list.items.map((item) => {
      if (isScalar(item)) return shortPort(String(item.value))
      if (!isMap(item)) return undefined
      const [target, published, protocol] = ['target', 'published', 'protocol'].map((key) => String(item.get(key) ?? ''))
      return portLabel(target, published, protocol)
    }) : []
    nodes.push(withPorts(data ? { ...data, name: label } : { kind: 'service', name: label, serviceType: 'API' }, ports))
    if (nodes.length > infrastructureNodeLimit) throw new InfrastructureImportError('node-limit')
  }
  if (!nodes.length) throw new InfrastructureImportError('empty')
  return nodes
}

/** Name of a Docker official image without its tag, or the full repository path of any other image. */
function officialImage(image: string): string {
  return image.replace(/@.*$/, '').replace(/:[^/]*$/, '').replace(/^docker\.io\//, '').replace(/^library\//, '')
}

const dataImages = new Map<string, NodeSpec>([
  ['postgres', { kind: 'database', name: 'PostgreSQL', engine: 'PostgreSQL' }],
  ['mysql', { kind: 'database', name: 'MySQL', engine: 'MySQL' }],
  ['mariadb', { kind: 'database', name: 'MariaDB', engine: 'MariaDB' }],
  ['mongo', { kind: 'database', name: 'MongoDB', engine: 'MongoDB' }],
  ['redis', { kind: 'service', name: 'Redis', serviceType: 'Cache' }],
])

const stackImages = new Map<string, string>([
  ['node', 'Node.js'], ['oven/bun', 'Bun'], ['denoland/deno', 'Deno'], ['python', 'Python'], ['golang', 'Go'],
  ['rust', 'Rust'], ['ruby', 'Ruby'], ['php', 'PHP'], ['composer', 'PHP'], ['eclipse-temurin', 'Java'],
  ['openjdk', 'Java'], ['maven', 'Java'], ['gradle', 'Java'], ['elixir', 'Elixir'],
  ['mcr.microsoft.com/dotnet/sdk', '.NET'], ['mcr.microsoft.com/dotnet/aspnet', '.NET'],
  ['mcr.microsoft.com/dotnet/runtime', '.NET'], ['nginx', 'Nginx'], ['httpd', 'Apache'], ['caddy', 'Caddy'],
])

type Detected = { stack: string; nodes: NodeSpec[]; projectName?: string }

/**
 * Frameworks and ORMs become the project's stack label; database technologies
 * and service SDKs become linked resources. Maps (not plain objects) so a
 * dependency named e.g. `constructor` cannot resolve to a property inherited
 * from Object.prototype; unknown dependencies are simply ignored.
 */
const stackPackages = new Map<string, string>([
  ['next', 'Next.js'], ['react', 'React'], ['vue', 'Vue'], ['nuxt', 'Nuxt'], ['@angular/core', 'Angular'],
  ['svelte', 'Svelte'], ['@sveltejs/kit', 'SvelteKit'], ['express', 'Express'], ['fastify', 'Fastify'],
  ['@nestjs/core', 'NestJS'], ['hono', 'Hono'], ['astro', 'Astro'], ['remix', 'Remix'], ['@remix-run/node', 'Remix'],
  ['react-native', 'React Native'], ['electron', 'Electron'], ['vite', 'Vite'], ['typescript', 'TypeScript'],
  // ORMs describe how the project talks to a database, not a database itself.
  ['prisma', 'Prisma'], ['@prisma/client', 'Prisma'], ['drizzle-orm', 'Drizzle ORM'],
])

const packageNodes = new Map<string, NodeSpec>([
  ['pg', { kind: 'database', name: 'PostgreSQL', engine: 'PostgreSQL' }],
  ['mysql2', { kind: 'database', name: 'MySQL', engine: 'MySQL' }],
  ['mariadb', { kind: 'database', name: 'MariaDB', engine: 'MariaDB' }],
  ['mongoose', { kind: 'database', name: 'MongoDB', engine: 'MongoDB' }],
  ['mongodb', { kind: 'database', name: 'MongoDB', engine: 'MongoDB' }],
  ['better-sqlite3', { kind: 'database', name: 'SQLite', engine: 'SQLite' }],
  ['sqlite3', { kind: 'database', name: 'SQLite', engine: 'SQLite' }],
  ['@supabase/supabase-js', { kind: 'database', name: 'Supabase', engine: 'Supabase' }],
  ['redis', { kind: 'service', name: 'Redis', serviceType: 'Cache' }],
  ['ioredis', { kind: 'service', name: 'Redis', serviceType: 'Cache' }],
  ['@upstash/redis', { kind: 'service', name: 'Upstash Redis', serviceType: 'Cache' }],
  ['bullmq', { kind: 'service', name: 'BullMQ', serviceType: 'Worker' }],
  ['stripe', { kind: 'service', name: 'Stripe', serviceType: 'API' }],
  ['@clerk/nextjs', { kind: 'service', name: 'Clerk', serviceType: 'API' }],
  ['@clerk/clerk-react', { kind: 'service', name: 'Clerk', serviceType: 'API' }],
  ['resend', { kind: 'service', name: 'Resend', serviceType: 'API' }],
  ['@sendgrid/mail', { kind: 'service', name: 'SendGrid', serviceType: 'API' }],
  ['twilio', { kind: 'service', name: 'Twilio', serviceType: 'API' }],
  ['openai', { kind: 'service', name: 'OpenAI', serviceType: 'API' }],
  ['@anthropic-ai/sdk', { kind: 'service', name: 'Anthropic', serviceType: 'API' }],
  ['@sentry/node', { kind: 'service', name: 'Sentry', serviceType: 'API' }],
  ['firebase', { kind: 'service', name: 'Firebase', serviceType: 'API' }],
  ['firebase-admin', { kind: 'service', name: 'Firebase', serviceType: 'API' }],
])

/** Key-name prefixes only; values from an env file are never read or stored. */
const envPrefixes: [RegExp, NodeSpec][] = [
  [/^(DATABASE_URL|POSTGRES_|PGHOST|PGDATABASE)/, { kind: 'database', name: 'PostgreSQL', engine: 'PostgreSQL' }],
  [/^MYSQL_/, { kind: 'database', name: 'MySQL', engine: 'MySQL' }],
  [/^(MONGODB_|MONGO_)/, { kind: 'database', name: 'MongoDB', engine: 'MongoDB' }],
  [/^SUPABASE_/, { kind: 'database', name: 'Supabase', engine: 'Supabase' }],
  [/^(REDIS_|UPSTASH_REDIS_)/, { kind: 'service', name: 'Redis', serviceType: 'Cache' }],
  [/^STRIPE_/, { kind: 'service', name: 'Stripe', serviceType: 'API' }],
  [/^(CLERK_|NEXT_PUBLIC_CLERK_)/, { kind: 'service', name: 'Clerk', serviceType: 'API' }],
  [/^RESEND_/, { kind: 'service', name: 'Resend', serviceType: 'API' }],
  [/^SENDGRID_/, { kind: 'service', name: 'SendGrid', serviceType: 'API' }],
  [/^TWILIO_/, { kind: 'service', name: 'Twilio', serviceType: 'API' }],
  [/^OPENAI_/, { kind: 'service', name: 'OpenAI', serviceType: 'API' }],
  [/^ANTHROPIC_/, { kind: 'service', name: 'Anthropic', serviceType: 'API' }],
  [/^AWS_/, { kind: 'service', name: 'AWS', serviceType: 'API' }],
  [/^S3_/, { kind: 'service', name: 'S3', serviceType: 'API' }],
  [/^VERCEL(?:_|$)/, { kind: 'service', name: 'Vercel', serviceType: 'API' }],
  [/^SENTRY_/, { kind: 'service', name: 'Sentry', serviceType: 'API' }],
  [/^FIREBASE_/, { kind: 'service', name: 'Firebase', serviceType: 'API' }],
]

function dedupe(nodes: NodeSpec[]): NodeSpec[] {
  const seen = new Set<string>()
  return nodes.filter((node) => {
    const key = `${node.kind}:${node.name}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function checkSize(text: string) {
  if (new TextEncoder().encode(text).byteLength > infrastructureFileLimit) throw new InfrastructureImportError('file-size')
}

/**
 * Join stack labels within the project schema's short-text limit, so the
 * preview only ever shows a stack value that saving will accept. Labels that
 * do not fit are summarized as "+ more" instead of failing the save.
 */
function stackLabel(labels: string[]): string {
  const unique = [...new Set(labels)]
  const joined = unique.join(' + ')
  if (joined.length <= shortTextLimit) return joined
  const suffix = ' + more'
  const kept: string[] = []
  for (const label of unique) {
    const candidate = [...kept, label].join(' + ')
    if (candidate.length + suffix.length > shortTextLimit) break
    kept.push(label)
  }
  return kept.length ? `${kept.join(' + ')}${suffix}` : 'Node.js'
}

function runtimeService(runtime: string, runtimeTags: string[]): NodeSpec {
  return { kind: 'service', name: `${runtime} service`, serviceType: 'API', runtimeTags }
}

function runtimeScriptTags(hasEntry: (entry: string) => boolean, includeDev: boolean): string[] {
  return ['start', 'serve', 'worker', ...(includeDev ? ['dev'] : [])]
    .filter(hasEntry).map((entry) => `script:${entry}`)
}

/** Only known dependency and entry names reach the preview. */
export function parsePackageJson(text: string, includeDev = false): Detected {
  checkSize(text)
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new InfrastructureImportError('syntax') }
  const pkg = object(parsed)
  if (!pkg) throw new InfrastructureImportError('format')
  const deps = new Set<string>()
  let hasGroup = false
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
    const group = object(pkg[field])
    if (!group) continue
    hasGroup = true
    if (field === 'devDependencies' && !includeDev) continue
    for (const dep of Object.keys(group)) deps.add(dep)
  }
  const scripts = object(pkg.scripts)
  const entries = runtimeScriptTags((key) => typeof scripts?.[key] === 'string', includeDev)
  if (!hasGroup && !scripts && typeof pkg.name !== 'string') throw new InfrastructureImportError('format')
  const stack = [...deps].map((dep) => stackPackages.get(dep)).filter((label) => label !== undefined)
  const nodes = dedupe([...deps].map((dep) => packageNodes.get(dep)).filter((node) => node !== undefined))
  if (!stack.length && !nodes.length && !entries.length) throw new InfrastructureImportError('empty')
  const rawName = typeof pkg.name === 'string' ? pkg.name.replace(/^@[a-zA-Z0-9][a-zA-Z0-9._-]*\//, '') : ''
  const projectName = name(rawName, /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
  const tags = [...deps].filter((dep) => stackPackages.has(dep) || packageNodes.has(dep))
  nodes.unshift(runtimeService('Node.js', [...tags, ...entries]))
  return { stack: stack.length ? stackLabel(stack) : 'Node.js', nodes, projectName }
}

const pythonPackages = new Set(['fastapi', 'flask', 'django', 'uvicorn', 'sqlalchemy', 'sqlmodel', 'psycopg', 'psycopg-binary', 'psycopg2', 'psycopg2-binary', 'djangorestframework', 'asyncpg', 'redis', 'celery'])
const pythonTools = new Set(['pytest', 'ruff', 'mypy'])

/** PEP 621 literal string arrays only. Mask strings before looking for tables or keys. */
export function parsePyprojectToml(text: string, includeDev = false): Detected {
  checkSize(text)
  if (text.includes('\0')) throw new InfrastructureImportError('syntax')
  const strings: string[] = []
  const masked = text.replace(/#[^\n]*|"""|'''|"(?:\\[^\r\n]|[^"\\\r\n])*"|'[^'\r\n]*'|["']/g, (token) => {
    if (token.startsWith('#')) return ''
    if (token.length === 1 || token === '"""' || token === "'''") throw new InfrastructureImportError('format')
    strings.push(token.slice(1, -1))
    return `\0${strings.length - 1}\0`
  })
  let project = false
  let projectName: string | undefined
  const dependencies = new Set<string>()
  const scriptTags = new Set<string>()
  const sections = masked.split(/^[ \t]*(?=\[)/m)
  for (const section of sections) {
    const header = /^\[([^\]\n]+)\][ \t]*\r?$/m.exec(section)
    if (!header || header.index !== 0) continue
    const runtime = header[1] === 'project'
    const body = section.slice(header[0].length)
    if (header[1] === 'project.scripts') {
      project = true
      const entries = runtimeScriptTags((key) => new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*\\x00\\d+\\x00[ \\t]*\\r?$`, 'm').test(body), includeDev)
      for (const entry of entries) scriptTags.add(entry)
      continue
    }
    if (!runtime && !(includeDev && header[1] === 'project.optional-dependencies')) continue
    if (runtime) {
      project = true
      const label = /^[ \t]*name[ \t]*=[ \t]*\0(\d+)\0[ \t]*\r?$/m.exec(body)
      if (label) projectName = name(strings[Number(label[1])], /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
    }
    const key = runtime ? 'dependencies' : 'dev'
    const assignment = new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*`, 'm').exec(body)
    if (!assignment) continue
    const array = /^\[\s*(?:\0\d+\0\s*(?:,\s*\0\d+\0\s*)*,?\s*)?\][ \t]*\r?$/m.exec(body.slice(assignment.index + assignment[0].length))
    if (!array || array.index !== 0) throw new InfrastructureImportError('format')
    for (const [, index] of array[0].matchAll(/\0(\d+)\0/g)) {
      const dep = /^\s*([a-z\d][a-z\d._-]*)\s*(?=$|[\[<>=!~;@ (])/i.exec(strings[Number(index)])?.[1].toLowerCase()
      if (dep && (pythonPackages.has(dep) || (includeDev && pythonTools.has(dep)))) dependencies.add(dep)
    }
  }
  if (!project) throw new InfrastructureImportError('format')
  const tags = [...dependencies, ...scriptTags]
  if (!tags.length) throw new InfrastructureImportError('empty')
  return { stack: 'Python', projectName, nodes: [runtimeService('Python', tags)] }
}

/** Read key names only: each line is cut at the first `=` and the value is discarded unread. */
export function parseEnvExample(text: string): Detected {
  checkSize(text)
  const nodes: NodeSpec[] = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/.exec(line)
    if (!match) continue
    const spec = envPrefixes.find(([pattern]) => pattern.test(match[1]))?.[1]
    if (spec) nodes.push(spec)
  }
  const unique = dedupe(nodes)
  if (!unique.length) throw new InfrastructureImportError('empty')
  return { stack: 'Node.js', nodes: unique }
}

/** Join continued lines and drop comments and heredoc bodies, which may contain text that looks like an instruction. */
function dockerInstructions(text: string): string[] {
  const escape = /^\s*#\s*escape\s*=\s*`/im.test(text.split(/\r?\n/, 3).join('\n')) ? '`' : '\\'
  const instructions: string[] = []
  let current = ''
  let heredocs: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (heredocs.length) {
      if (line.replace(/^\t+/, '') === heredocs[0]) heredocs.shift()
      continue
    }
    if (/^\s*(?:#|$)/.test(line)) continue
    const trimmed = line.trim()
    if (trimmed.endsWith(escape)) {
      current += trimmed.slice(0, -1) + ' '
      continue
    }
    current += trimmed
    instructions.push(current)
    if (/^(?:RUN|COPY|ADD)\s/i.test(current)) {
      heredocs = [...current.matchAll(/(?<!<)<<-?(["']?)([A-Za-z_]\w*)\1/g)].map((match) => match[2])
    }
    current = ''
  }
  if (current) instructions.push(current)
  return instructions
}

/** Read FROM and EXPOSE only; build arguments, environment, labels and commands are never copied. */
export function parseDockerfile(text: string): Detected {
  checkSize(text)
  type Stage = { image: string; ports: (string | undefined)[] }
  const stages = new Map<string, Stage>()
  const labels: string[] = []
  let last: Stage | undefined
  for (const instruction of dockerInstructions(text)) {
    const [keyword, ...words] = instruction.split(/\s+/)
    if (/^FROM$/i.test(keyword)) {
      const [image, as, alias] = words.filter((word) => !word.startsWith('--'))
      if (!image) throw new InfrastructureImportError('syntax')
      // A stage built on an earlier one keeps its base image and exposed ports.
      const parent = stages.get(image.toLowerCase())
      last = parent ? { image: parent.image, ports: [...parent.ports] } : { image: officialImage(image), ports: [] }
      if (/^as$/i.test(as ?? '') && alias) stages.set(alias.toLowerCase(), last)
      const label = stackImages.get(last.image)
      if (label) labels.push(label)
    } else if (/^EXPOSE$/i.test(keyword)) {
      if (!last) continue
      for (const word of words) {
        if (last.ports.length >= portLimit) break
        const port = shortPort(word)
        if (port && !last.ports.includes(port)) last.ports.push(port)
      }
    }
  }
  if (!last) throw new InfrastructureImportError('format')
  const node = dataImages.get(last.image) ?? { kind: 'service', name: 'Docker container', serviceType: 'API' }
  return { stack: labels.length ? stackLabel(labels) : 'Docker', nodes: [withPorts(node, last.ports)] }
}

/** One configuration statement: its words plus the statements of a `{ … }` block, when present. */
type Directive = { words: string[]; block?: Directive[] }

/** Split proxy configuration into statements. Comments never become directives and quotes are stripped. */
function directives(text: string, newlineTerminated: boolean): Directive[] {
  const tokens = /#[^\n]*|"(?:\\[^\n]|[^"\\\n])*"|'[^'\n]*'|`[^`]*`|\r?\n|[{};]|[^\s{};]+/g
  const root: Directive[] = []
  const stack = [root]
  const push = (words: string[]) => { stack[stack.length - 1].push({ words }) }
  let words: string[] = []
  for (const [token] of text.matchAll(tokens)) {
    if (token.startsWith('#')) continue
    if (token === ';' || (newlineTerminated && /^\r?\n$/.test(token))) {
      if (words.length) push(words)
      words = []
    } else if (token === '{') {
      const directive: Directive = { words, block: [] }
      stack[stack.length - 1].push(directive)
      stack.push(directive.block!)
      words = []
    } else if (token === '}') {
      if (words.length) push(words)
      words = []
      if (stack.length > 1) stack.pop()
    } else if (/^\r?\n$/.test(token)) {
      // Nginx ends statements with `;`, so its line breaks are whitespace only.
      continue
    } else {
      words.push(/^["'`]/.test(token) ? token.slice(1, -1) : token)
    }
  }
  if (words.length) push(words)
  return root
}

/** Visit every statement, so routing wrapped in `http { server { … } }` or `handle { … }` is still found. */
function eachDirective(list: readonly Directive[], visit: (directive: Directive) => void): void {
  for (const directive of list) {
    visit(directive)
    if (directive.block) eachDirective(directive.block, visit)
  }
}

/** Host of a proxy target or listen address, without scheme, credentials, port or path. */
function proxyHost(value = ''): string | undefined {
  const host = value.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^[^@/]*@/, '').split('/')[0]
    .replace(/:\d{1,5}$/, '').replace(/^\[|\]$/g, '')
  return host.startsWith('unix:') ? undefined : name(host, /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
}

/** Literal port of an address such as `8080`, `127.0.0.1:8080` or `https://api:8443/`. */
function proxyPort(value = ''): string | undefined {
  const port = /(?:^|:)(\d{1,5})$/.exec(value.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split('/')[0])
  return port ? portLabel(port[1]) : undefined
}

type RouteEntry = { ports: Set<string>; upstreams: Set<string> }
type Routes = Map<string, RouteEntry>

function routeEntry(routes: Routes, label: string): RouteEntry {
  const existing = routes.get(label)
  if (existing) return existing
  const created: RouteEntry = { ports: new Set(), upstreams: new Set() }
  routes.set(label, created)
  return created
}

/** Known official image names keep their database or service type; any other upstream stays an API service. */
function proxyNode(label: string): NodeSpec {
  const known = dataImages.get(label)
  return known ? { ...known, name: label } : { kind: 'service', name: label, serviceType: 'API' }
}

/** Front nodes first, each listing only upstreams that were imported too. */
function routedNodes(routes: Routes): NodeSpec[] {
  const nodes: NodeSpec[] = []
  for (const [label, { ports, upstreams }] of routes) {
    const targets = [...upstreams].filter((target) => target !== label && routes.has(target)).slice(0, portLimit)
    const node = proxyNode(label)
    nodes.push(withPorts(targets.length ? { ...node, upstreams: targets } : node, [...ports]))
    if (nodes.length > infrastructureNodeLimit) throw new InfrastructureImportError('node-limit')
  }
  if (!nodes.length) throw new InfrastructureImportError('empty')
  return nodes
}

/**
 * Read `upstream` blocks and `server`/`location` routing only. Every `server_name` becomes a front
 * node whose upstreams are the parsed `proxy_pass` targets; certificates, headers and credentials
 * are never copied.
 */
export function parseNginxConfig(text: string): Detected {
  checkSize(text)
  const tree = directives(text, false)
  const routes: Routes = new Map()
  // Upstream blocks are read first, because `proxy_pass` may reference them before they appear.
  eachDirective(tree, (directive) => {
    const label = directive.words[0] === 'upstream' && directive.block ? proxyHost(directive.words[1]) : undefined
    if (!label) return
    eachDirective(directive.block!, (server) => {
      const port = server.words[0] === 'server' ? proxyPort(server.words[1]) : undefined
      if (port) routeEntry(routes, label).ports.add(port)
    })
  })
  eachDirective(tree, (directive) => {
    if (directive.words[0] !== 'server' || !directive.block) return
    const names: string[] = []
    const ports: string[] = []
    const targets: [string, string | undefined][] = []
    eachDirective(directive.block, ({ words: [keyword, ...args] }) => {
      if (keyword === 'server_name') names.push(...args.map((value) => proxyHost(value) ?? '').filter(Boolean))
      if (keyword === 'listen') { const port = proxyPort(args[0]); if (port) ports.push(port) }
      if (keyword === 'proxy_pass' && args[0]) { const target = proxyHost(args[0]); if (target) targets.push([target, proxyPort(args[0])]) }
    })
    if (!targets.length) return
    for (const front of names.length ? new Set(names) : new Set(['Nginx'])) {
      const entry = routeEntry(routes, front)
      for (const port of ports) entry.ports.add(port)
      for (const [target] of targets) if (target !== front) entry.upstreams.add(target)
    }
    for (const [target, port] of targets) if (port) routeEntry(routes, target).ports.add(port)
  })
  return { stack: 'Nginx', nodes: routedNodes(routes) }
}

/**
 * Read site addresses and `reverse_proxy` upstreams only. Each site address becomes a front node
 * connected to the parsed upstreams; matchers, headers and credentials are never copied.
 */
export function parseCaddyfile(text: string): Detected {
  checkSize(text)
  const routes: Routes = new Map()
  for (const site of directives(text, true)) {
    if (!site.block) continue
    const addresses = site.words.flatMap((word) => word.split(',')).filter(Boolean)
    // `(snippet) { … }` blocks are templates, not routing, and global options have no addresses.
    if (!addresses.length || addresses.every((address) => /^\(.*\)$/.test(address))) continue
    const targets: [string, string | undefined][] = []
    eachDirective(site.block, (directive) => {
      if (directive.words[0] !== 'reverse_proxy') return
      const to = (directive.block ?? []).flatMap((inner) => inner.words[0] === 'to' ? inner.words.slice(1) : [])
      for (const word of [...directive.words.slice(1), ...to]) {
        // Matchers select requests; the remaining words name upstreams.
        if (word === '*' || /^[/@]/.test(word)) continue
        const target = proxyHost(word)
        if (target) targets.push([target, proxyPort(word)])
      }
    })
    if (!targets.length) continue
    const fronts = new Set<string>()
    const ports = new Set<string>()
    for (const address of addresses) {
      const front = proxyHost(address)
      if (!front) continue
      fronts.add(front)
      const port = proxyPort(address)
      if (port) ports.add(port)
    }
    for (const front of fronts.size ? fronts : new Set(['Caddy'])) {
      const entry = routeEntry(routes, front)
      for (const port of ports) entry.ports.add(port)
      for (const [target] of targets) if (target !== front) entry.upstreams.add(target)
    }
    for (const [target, port] of targets) if (port) routeEntry(routes, target).ports.add(port)
  }
  return { stack: 'Caddy', nodes: routedNodes(routes) }
}

/** Blank out comments, so commented-out models are not read. Strings are kept, since a URL may contain `//`. */
function withoutComments(text: string, pattern: RegExp): string {
  return text.replace(pattern, (_match, quoted: string | undefined) => quoted ?? ' ')
}

function withTables(node: NodeSpec, names: string[]): NodeSpec {
  const tables: string[] = []
  let length = 0
  for (const table of new Set(names.filter((value) => name(value, /^[\p{L}\p{N}_$.-]+$/u)))) {
    length += table.length + 2
    if (length > tableTextLimit) {
      tables.push('+ more')
      break
    }
    tables.push(table)
  }
  return tables.length ? { ...node, tables } : node
}

const schemaEngines = new Map<string, NodeSpec>([
  ['postgresql', { kind: 'database', name: 'PostgreSQL', engine: 'PostgreSQL' }],
  ['postgres', { kind: 'database', name: 'PostgreSQL', engine: 'PostgreSQL' }],
  ['mysql', { kind: 'database', name: 'MySQL', engine: 'MySQL' }],
  ['mariadb', { kind: 'database', name: 'MariaDB', engine: 'MariaDB' }],
  ['sqlite', { kind: 'database', name: 'SQLite', engine: 'SQLite' }],
  ['mongodb', { kind: 'database', name: 'MongoDB', engine: 'MongoDB' }],
])

function schemaDatabase(engine = ''): NodeSpec {
  return schemaEngines.get(engine) ?? { kind: 'database', name: 'Database', engine: 'Other' }
}

/** Read the datasource provider and model names only; the connection URL and fields are never copied. */
export function parsePrismaSchema(text: string): Detected {
  checkSize(text)
  const schema = withoutComments(text, /("(?:\\.|[^"\\\n])*")|\/\/.*/g)
  const datasource = /^[ \t]*datasource\s+\w+\s*\{((?:"(?:\\.|[^"\\\n])*"|[^}"])*)/m.exec(schema)?.[1]
  const provider = datasource && /^[ \t]*provider\s*=\s*"(\w+)"/m.exec(datasource)?.[1]
  const models = [...schema.matchAll(/^[ \t]*model\s+(\w+)\s*\{/gm)].map((match) => match[1])
  if (datasource === undefined && !models.length) throw new InfrastructureImportError('empty')
  return { stack: 'Prisma', nodes: [withTables(schemaDatabase(provider), models)] }
}

/** Read the imported dialect and the first argument of table calls only. */
export function parseDrizzleSchema(text: string): Detected {
  checkSize(text)
  const schema = withoutComments(text, /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[^]|[^`\\])*`)|\/\/.*|\/\*[^]*?\*\//g)
  const dialect = /["']drizzle-orm\/(\w+)-core["']/.exec(schema)?.[1]
  if (!dialect) throw new InfrastructureImportError('format')
  // Tables may also come from `const createTable = pgTableCreator(...)` or `const auth = pgSchema('auth')`.
  const creators = new Set([...schema.matchAll(/\b(\w+)\s*=\s*[\w.]+(TableCreator|Schema)\s*\(/g)]
    .map(([, variable, kind]) => kind === 'Schema' ? `${variable}\\.table` : variable))
  const tableNames = new Set([`${dialect}Table`, ...[...schema.matchAll(/\b(\w+)\s+as\s+(\w+)/g)]
    .filter(([, imported]) => imported === `${dialect}Table`).map(([, , alias]) => alias)])
  const call = new RegExp(`(?<![\\w.])(?:(?:\\w+\\.)?(?:${[...tableNames].join('|')})(?:\\.withRLS)?|${[...creators, '(?!)'].join('|')})\\s*\\(\\s*(["'\`])(.+?)\\1`, 'g')
  const tables = [...schema.matchAll(call)].map((match) => match[2])
  if (!tables.length) throw new InfrastructureImportError('empty')
  return { stack: 'Drizzle ORM', nodes: [withTables(schemaDatabase(dialect === 'pg' ? 'postgresql' : dialect), tables)] }
}

/** Read table and model names and the dialect only; the rest of a connection URL is never copied. */
export function parseSqlAlchemyModels(text: string): Detected {
  checkSize(text)
  const models = withoutComments(text, /(?:"""[^]*?"""|'''[^]*?''')|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|#.*/g)
  const sqlModel = /^[ \t]*from\s+sqlmodel\s+import\s+[^\n#]*\bSQLModel\b/m.test(models)
  if (!sqlModel && !/^[ \t]*(?:from|import)\s+(?:\w+_)?sqlalchemy\b/m.test(models)) throw new InfrastructureImportError('format')
  const dialects = [...models.matchAll(/\bsqlalchemy\.dialects\.(\w+)|\bsqlalchemy\.dialects\s+import\s+(\w+)|["'](\w+)(?:\+\w+)?:\/\//g)].map((match) => match[1] ?? match[2] ?? match[3])
  const flaskBases = new Set(['db.Model'])
  const tables = models.split(/^(?=class\s)/m).flatMap((block) => {
    const names = [...block.matchAll(/\b__tablename__\s*(?::[^=\n]{1,200})?=\s*(["'])(.+?)\1|\bTable\s*\(\s*(["'])(.+?)\3/g)].map((match) => match[2] ?? match[4])
    const [, model, parents = ''] = /^class\s+(\w+)\s*\(([^)]*)\)/.exec(block) ?? []
    if (!model || /\b__tablename__\b/.test(block)) return names
    const bases = parents.split(',').map((parent) => parent.trim())
    if (sqlModel && bases.includes('SQLModel') && bases.some((part) => /^table\s*=\s*True$/.test(part))) {
      return [model.toLowerCase(), ...names]
    }
    if (!bases.some((parent) => flaskBases.has(parent))) return names
    if (/^\s+__abstract__\s*=\s*True\b/m.test(block)) {
      flaskBases.add(model)
      return names
    }
    // Flask-SQLAlchemy derives a missing `__tablename__` from the class: BlogPost becomes blog_post.
    return [model.replace(/(?<=[a-z0-9])[A-Z]|(?<!^)[A-Z](?=[a-z])/g, '_$&').toLowerCase(), ...names]
  })
  if (!tables.length) throw new InfrastructureImportError('empty')
  return { stack: 'SQLAlchemy', nodes: [withTables(schemaDatabase(dialects.find((dialect) => schemaEngines.has(dialect))), tables)] }
}

// Mask literal values and comments before looking for DDL or engine hints.
function sqlStructure(text: string): string {
  const tokens = /--[^\r\n]*|#[^\r\n]*|\/\*|'|"(?:[^"]|"")*(?:"|$)|`(?:[^`]|``)*(?:`|$)|\bARRAY\s*\[|\[(?:[^\]]|\]\])*(?:\]|$)|\$(?:[a-z_]\w*)?\$/gi
  const parts: string[] = []
  let end = 0
  for (let token; (token = tokens.exec(text));) {
    parts.push(text.slice(end, token.index))
    const value = token[0]
    if (value === "'") {
      let i = tokens.lastIndex
      while (i < text.length) {
        if (text[i] === '\\' && text[i + 1] === "'") throw new InfrastructureImportError('format')
        if (text[i++] !== "'") continue
        if (text[i] !== "'") break
        i++
      }
      tokens.lastIndex = i
    } else if (value === '/*') {
      let depth = 1
      let i = tokens.lastIndex
      while (i < text.length && depth) {
        const pair = text.slice(i, i + 2)
        if (pair === '/*') { depth++; i += 2 }
        else if (pair === '*/') { depth--; i += 2 }
        else i++
      }
      tokens.lastIndex = i
    } else if (value.startsWith('$')) {
      const close = text.indexOf(value, tokens.lastIndex)
      tokens.lastIndex = close < 0 ? text.length : close + value.length
    } else if (/^array/i.test(value)) {
      // The opening bracket starts an expression. Scan its strings normally.
      parts.push('ARRAY[')
    } else if (value.startsWith('[') && /['"`$]/.test(value)) {
      // Ambiguous between a quoted identifier and an array subscript.
      throw new InfrastructureImportError('format')
    } else if (/^["`\[]/.test(value)) {
      if (value[0] === '"' && value.includes('\\"')) throw new InfrastructureImportError('format')
      parts.push(/^[\p{L}_][\p{L}\p{N}_$]*$/u.test(value.slice(1, -1)) ? value : '"!"')
    }
    if (!/^["`\[]/.test(value)) parts.push(' ')
    end = tokens.lastIndex
  }
  parts.push(text.slice(end))
  return parts.join('')
}

function sqlIdentifier(raw: string): string {
  const part = raw.split('.').at(-1) ?? raw
  return part.replace(/^[`"\[]|[`"\]]$/g, '')
}

function detectSqlDialect(sql: string): string | undefined {
  if (/\b(?:BIGSERIAL|SMALLSERIAL|SERIAL|TIMESTAMPTZ|JSONB|BYTEA|CREATE\s+EXTENSION)\b/i.test(sql) || /::\s*[a-z_]/i.test(sql)) {
    return 'postgresql'
  }
  if (/\b(?:AUTO_INCREMENT|UNSIGNED)\b/i.test(sql) || /\bENGINE\s*=\s*(?:InnoDB|MyISAM|MEMORY)\b/i.test(sql) || /`[^`\r\n]+`/.test(sql)) {
    return 'mysql'
  }
  if (/\b(?:AUTOINCREMENT|WITHOUT\s+ROWID)\b/i.test(sql) || /^\s*PRAGMA\s+/im.test(sql)) {
    return 'sqlite'
  }
  return undefined
}

/** Read CREATE TABLE and REFERENCES table names and dialect hints only; default values and seed data are ignored. */
export function parseSqlSchema(text: string): Detected {
  checkSize(text)
  const sql = sqlStructure(text)
  if (sql.split(';').some(statement => /\bCOPY\b/i.test(statement) && /\bFROM\s+STDIN\b/i.test(statement))) throw new InfrastructureImportError('format')
  const ident = '(?:[`"\\[]?[\\p{L}_][\\p{L}\\p{N}_$]*[`"\\]]?)'
  const tableNamePattern = `(${ident}(?:\\.${ident})?)`
  const createPattern = new RegExp(
    `\\bCREATE\\s+(?:(?:GLOBAL|LOCAL)\\s+)?(?:(?:TEMPORARY|TEMP|UNLOGGED)\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${tableNamePattern}`,
    'giu',
  )
  const refPattern = new RegExp(`\\bREFERENCES\\s+${tableNamePattern}`, 'giu')

  const created = [...sql.matchAll(createPattern)].map((match) => sqlIdentifier(match[1]))
  if (!created.length) throw new InfrastructureImportError('empty')
  const referenced = [...sql.matchAll(refPattern)].map((match) => sqlIdentifier(match[1]))
  const dialect = detectSqlDialect(sql)
  return { stack: 'SQL', nodes: [withTables(schemaDatabase(dialect), [...created, ...referenced])] }
}

/** Route by the first declaration, so Compose environment entries stay inside YAML. */
export async function parsePastedInfrastructure(text: string, includeDev = false): Promise<Detected> {
  checkSize(text)
  const first = text.split(/\r?\n/).find((line) => /^\s*[^#\s]/.test(line))?.trimStart()
  if (!first) throw new InfrastructureImportError('empty')
  if (/^(?:CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(?:(?:TEMPORARY|TEMP|UNLOGGED)\s+)?TABLE|PRAGMA|--|\/\*)/i.test(first) && /\bCREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(?:(?:TEMPORARY|TEMP|UNLOGGED)\s+)?TABLE\b/i.test(text)) {
    return parseSqlSchema(text)
  }
  if (first.startsWith('{')) {
    // A Caddyfile may open with a global options block, so proxy syntax wins over JSON here.
    if (/\breverse_proxy\b/.test(text)) return parseCaddyfile(text)
    return parsePackageJson(text, includeDev)
  }
  if (/^\[+[\w.-]+\]+\s*(?:#|$)/.test(first)) return parsePyprojectToml(text, includeDev)
  if (/^(?:export\s+)?[\w]+\s*=/.test(first)) return parseEnvExample(text)
  if (/^(?:FROM|ARG)\s+[^:\s]/i.test(first)) return parseDockerfile(text)
  if (/\breverse_proxy\b/.test(text)) return parseCaddyfile(text)
  if (/\bproxy_pass\b/.test(text)) return parseNginxConfig(text)
  return { stack: 'Docker Compose', nodes: await parseCompose(text) }
}

export async function readInfrastructureFile(file: File, includeDev = false) {
  if (file.size > infrastructureFileLimit) throw new InfrastructureImportError('file-size')
  const filename = file.name.toLowerCase()
  if (filename.endsWith('.tfstate')) {
    return { stack: 'Terraform', nodes: parseTerraformState(await file.text()), projectName: undefined } as const
  }
  if (/^(?:dockerfile|containerfile)(?:\..+)?$|\.dockerfile$/.test(filename)) return { ...parseDockerfile(await file.text()), projectName: undefined }
  if (/\.ya?ml$/.test(filename)) {
    return { stack: 'Docker Compose', nodes: await parseCompose(await file.text()), projectName: undefined } as const
  }
  if (filename.endsWith('.prisma')) return { ...parsePrismaSchema(await file.text()), projectName: undefined }
  if (/\.[cm]?[jt]s$/.test(filename)) return { ...parseDrizzleSchema(await file.text()), projectName: undefined }
  if (/^nginx(?:[.-][\w.-]*)?\.conf$|\.nginx\.conf$/.test(filename)) return { ...parseNginxConfig(await file.text()), projectName: undefined }
  if (/^caddyfile(?:[.-][\w.-]*)?$/.test(filename)) return { ...parseCaddyfile(await file.text()), projectName: undefined }
  if (filename.endsWith('.py')) return { ...parseSqlAlchemyModels(await file.text()), projectName: undefined }
  if (filename.endsWith('.sql')) return { ...parseSqlSchema(await file.text()), projectName: undefined }
  if (filename === 'package.json') return parsePackageJson(await file.text(), includeDev)
  if (filename === 'pyproject.toml') return parsePyprojectToml(await file.text(), includeDev)
  if (filename === '.env.example' || filename === '.env.sample' || filename === 'env.example') {
    return parseEnvExample(await file.text())
  }
  throw new InfrastructureImportError('format')
}

export function makeInfrastructureMembers(
  nodes: readonly NodeSpec[], environment: Service['environment'], portsNote = (ports: string) => `Ports: ${ports}`,
  tablesNote = (tables: string) => `Tables: ${tables}`,
  runtimeNote = (tags: string) => `Runtime tags: ${tags}`,
  upstreamNote = (upstreams: string) => `Upstreams: ${upstreams}`,
): (Database | Service)[] {
  return nodes.map(({ ports, tables, runtimeTags, upstreams, ...node }) => ({
    ...node, id: crypto.randomUUID(), notes: upstreams ? upstreamNote(upstreams.join(', ')) : ports ? portsNote(ports.join(', ')) : tables ? tablesNote(tables.join(', ')) : runtimeTags ? runtimeNote(runtimeTags.join(', ')) : '', environment, status: 'Paused', subscriptionIds: [],
  }))
}

export function makeInfrastructureResources(
  nodes: readonly NodeSpec[], projectName: string, stack: string, environment: Service['environment'],
  portsNote?: (ports: string) => string, tablesNote?: (tables: string) => string, runtimeNote?: (tags: string) => string,
  upstreamNote?: (upstreams: string) => string,
): Resource[] {
  const members = makeInfrastructureMembers(nodes, environment, portsNote, tablesNote, runtimeNote, upstreamNote)
  const project: Project = {
    kind: 'project', id: crypto.randomUUID(), name: projectName, notes: '', repository: '',
    stack, status: 'Paused', nextSteps: '', subscriptionIds: [],
    databaseIds: members.filter((member) => member.kind === 'database').map(({ id }) => id),
    serviceIds: members.filter((member) => member.kind === 'service').map(({ id }) => id),
  }
  return [project, ...members]
}
