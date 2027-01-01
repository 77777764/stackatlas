#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { isIPv4 } from 'node:net'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const loopbackHosts = ['127.0.0.1', '::1']
const unavailableHostCodes = ['EADDRNOTAVAIL', 'EAFNOSUPPORT', 'EPROTONOSUPPORT']
const defaultPort = 4173
const minimumNodeVersion = [22, 12, 0]
const usage = 'Usage: stackatlas [--port <port>] [--host <host>] [--no-open] [--export-json] [--print-path] [--validate <path>]\n'
  + '       stackatlas doctor [--port <port>] [--host <host>] [--export-json] [--print-path]\n\n'
  + 'Serves the bundled app on localhost. Default port: 4173. Default host: localhost.\n\n'
  + 'Options:\n'
  + '  --port <port>  Set the starting port (overrides the PORT environment variable).\n'
  + '  --host <host>  Bind to a loopback address (localhost, 127.0.0.1, ::1, or 127.x.y.z).\n'
  + '  --no-open      Start the server without opening a browser.\n'
  + '  --export-json  Print local state and diagnostics as JSON and exit.\n'
  + '  --print-path   Print the current working directory and exit.\n'
  + '  --validate <path>  Validate a workspace JSON file and exit; exit 0 when valid.\n'
  + '  -h, --help     Show this help message.\n\n'
  + 'Run "stackatlas doctor" to check the Node.js version, local storage, and port status.\n'
  + 'The workspace backup itself lives in your browser IndexedDB; export it from the browser UI.'
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

async function findFile(directory, pathname) {
  const path = resolve(directory, `.${pathname}`)
  if (!path.startsWith(directory + sep)) return null

  try {
    const target = await realpath(path)
    if (!target.startsWith(directory + sep)) return null
    const details = await stat(target)
    return details.isFile() ? { target, size: details.size } : null
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  }
}

async function serve(request, response, directory) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }

  let pathname
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
  } catch {
    response.writeHead(400).end()
    return
  }

  if (pathname.includes('\0') || pathname.includes('\\')) {
    response.writeHead(400).end()
    return
  }

  let requestedPath = pathname === '/' ? '/index.html' : pathname
  let file = await findFile(directory, requestedPath)
  const useFallback = !file && !extname(pathname) && !pathname.startsWith('/assets/')

  if (useFallback) {
    requestedPath = '/index.html'
    file = await findFile(directory, requestedPath)
  }

  if (!file) {
    response.writeHead(404).end()
    return
  }

  // Resolve relative build assets from the server root on deep routes.
  const fallbackPage = useFallback
    ? Buffer.from((await readFile(file.target, 'utf8')).replace('<head>', '<head><base href="/">'))
    : undefined

  response.writeHead(200, {
    'Content-Type': contentTypes[extname(requestedPath)] ?? 'application/octet-stream',
    'Content-Length': fallbackPage?.length ?? file.size,
    'X-Content-Type-Options': 'nosniff',
  })

  if (request.method === 'HEAD') {
    response.end()
    return
  }

  if (fallbackPage) {
    response.end(fallbackPage)
    return
  }

  createReadStream(file.target)
    .on('error', (error) => response.destroy(error))
    .pipe(response)
}

function parsePort(raw, source) {
  const port = Number(raw)
  if (!/^\d+$/.test(raw) || port < 1 || port > 65535) {
    throw new Error(source === 'PORT'
      ? 'PORT must be an integer from 1 to 65535.'
      : '--port must be an integer from 1 to 65535.')
  }
  return port
}

function resolvePort(values) {
  if (values.port !== undefined) return { port: parsePort(values.port, '--port'), source: '--port' }
  if (process.env.PORT) return { port: parsePort(process.env.PORT, 'PORT'), source: 'PORT' }
  return { port: defaultPort, source: 'default' }
}

function parseHost(raw) {
  const value = raw.trim()
  if (value.toLowerCase() === 'localhost') return { host: 'localhost', bindHosts: loopbackHosts, urlHost: 'localhost' }
  if (value === '::1' || value === '[::1]') return { host: '::1', bindHosts: ['::1'], urlHost: '[::1]' }
  if (isIPv4(value) && value.startsWith('127.')) return { host: value, bindHosts: [value], urlHost: value }
  throw new Error('--host must be a loopback address (localhost, 127.0.0.1, ::1, or 127.x.y.z).')
}

function resolveHost(values) {
  if (values.host !== undefined) return { ...parseHost(values.host), source: '--host' }
  return { host: 'localhost', bindHosts: loopbackHosts, urlHost: 'localhost', source: 'default' }
}

async function checkPort(port, bindHosts = loopbackHosts) {
  const listeners = []
  try {
    for (const host of bindHosts) {
      const server = createServer()
      try {
        await once(server.listen(port, host), 'listening')
        listeners.push(server)
      } catch (error) {
        if (error.code === 'EADDRINUSE') return 'in use'
        if (!unavailableHostCodes.includes(error.code)) throw error
      }
    }
    return listeners.length ? 'free' : 'unavailable'
  } finally {
    await Promise.all(listeners.map((server) => new Promise((done) => server.close(done))))
  }
}

function nodeVersionSupported() {
  const version = process.version.replace(/^v/, '').split('.').map(Number)
  return minimumNodeVersion.every((minimum, index) => {
    const current = version[index] ?? 0
    const higher = version.slice(0, index).some((part, partIndex) => part > minimumNodeVersion[partIndex])
    return higher || current >= minimum
  })
}

async function bundledApp() {
  const distPath = resolve(fileURLToPath(new URL('../dist/', import.meta.url)))
  const directory = await realpath(distPath).catch(() => null)
  let present = false
  if (directory) {
    try {
      present = Boolean(await findFile(directory, '/index.html'))
    } catch { /* Report the build as missing instead of failing the check. */ }
  }
  return { distPath, directory, path: directory ?? distPath, present }
}

async function doctor({ port, source }, { host, bindHosts, urlHost, source: hostSource }) {
  const app = await bundledApp()
  const buildStatus = app.present
    ? 'present'
    : 'missing (run npm run build in a source checkout or reinstall the npm package)'

  const origin = `http://${urlHost}:${port}`
  console.log([
    'StackAtlas doctor',
    '',
    `Node version: ${process.version} (required: >=${minimumNodeVersion.join('.')})${nodeVersionSupported() ? '' : ' — unsupported, upgrade Node.js'}`,
    `Local storage path: browser IndexedDB database "stackatlas" for ${origin} (stored by your browser for this origin; there is no server-side data file)`,
    `Bundled app path: ${app.path} (${buildStatus})`,
    `Host: ${host} (from ${hostSource})`,
    `Port: ${port} (from ${source})`,
    `Port status: ${await checkPort(port, bindHosts)}`,
    `URL: ${origin}`,
  ].join('\n'))
}

async function exportJson({ port, source }, { host, bindHosts, urlHost, source: hostSource }) {
  const app = await bundledApp()
  const origin = `http://${urlHost}:${port}`
  console.log(JSON.stringify({
    name: 'stackatlas',
    nodeVersion: process.version,
    nodeSupported: nodeVersionSupported(),
    minimumNodeVersion: `>=${minimumNodeVersion.join('.')}`,
    cwd: process.cwd(),
    bundledAppPath: app.path,
    buildPresent: app.present,
    host,
    hostSource,
    port,
    portSource: source,
    portStatus: await checkPort(port, bindHosts),
    url: origin,
    localStorage: {
      type: 'browser IndexedDB',
      database: 'stackatlas',
      origin,
      note: 'Stored by your browser for this origin; there is no server-side data file. Export a workspace backup from the browser UI.',
    },
  }, null, 2))
}

// --validate mirrors the workspace backup schema without adding a runtime dependency.
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = (maximum, minimum = 0) => (value) => typeof value === 'string'
  && value.trim().length >= minimum && value.trim().length <= maximum
const isId = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value)
const isIdList = (value) => Array.isArray(value) && value.every(isId)
const isMoney = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 999_999_999
const isOneOf = (...choices) => (value) => choices.includes(value)
const isOptional = (valid) => (value) => value === undefined || valid(value)
const isPattern = (pattern) => (value) => typeof value === 'string' && pattern.test(value)
const isDate = (value) => {
  if (!isPattern(/^\d{4}-\d{2}-\d{2}$/)(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}
const isTimestamp = (value) => isPattern(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?Z$/)(value)
  && isDate(value.slice(0, 10))
const isWebUrl = (value, protocols) => {
  try {
    const url = new URL(value)
    return protocols.includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash
  } catch {
    return false
  }
}
const isRepository = (value) => isText(500)(value) && (!value.trim() || isWebUrl(value.trim(), ['https:', 'http:']))
const isEndpoint = (value) => isText(500)(value) && (!value.trim() || isWebUrl(value.trim(), ['https:']))
const hostnamePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
const workspaceFields = {
  format: isPattern(/^[a-z0-9-]{1,64}$/),
  version: isOneOf(1),
  exportedAt: isTimestamp,
  currency: isOptional(isOneOf('USD', 'BRL', 'EUR', 'GBP')),
  resources: Array.isArray,
}
const commonFields = {
  id: isId,
  name: isText(120, 1),
  notes: isText(3000),
  edgeLabels: isOptional((value) => Array.isArray(value) && value.every((entry) => fieldsMatch(entry, {
    targetId: isId,
    label: (label) => isText(40, 1)(label) && /^[^\u0000-\u001f\u007f]+$/.test(label.trim()),
  }))),
  nodeStatus: isOptional(isOneOf('active', 'planned', 'deprecated', 'warning')),
}
const workspaceShapes = {
  domain: {
    ...commonFields,
    name: (value) => commonFields.name(value) && hostnamePattern.test(value.trim()),
    registrar: isOptional(isText(120)),
    nameservers: isOptional((value) => Array.isArray(value) && value.every((host) => isText(253, 1)(host) && hostnamePattern.test(host.trim()))),
    sslExpiresOn: isOptional(isDate),
    expiresOn: isDate,
    autoRenew: (value) => typeof value === 'boolean',
    annualCost: isMoney,
    projectId: (value) => value === null || isId(value),
  },
  project: {
    ...commonFields,
    status: isOneOf('Synced', 'In progress', 'Paused', 'Critical'),
    stack: isText(160),
    repository: isRepository,
    nextSteps: isText(3000),
    databaseIds: isIdList,
    subscriptionIds: isIdList,
    serviceIds: isOptional(isIdList),
    updatedAt: isOptional(isTimestamp),
    pauseReason: isOptional(isText(3000)),
    activity: isOptional((value) => Array.isArray(value) && value.every((entry) => fieldsMatch(entry, {
      at: isTimestamp,
      summary: isText(3000),
      completedStep: isOptional(isText(3000)),
    }))),
  },
  database: {
    ...commonFields,
    engine: isOneOf('PostgreSQL', 'Supabase', 'SQLite', 'MongoDB', 'MySQL', 'Redis', 'MariaDB', 'Other'),
    environment: isOneOf('Prod', 'Staging', 'Local'),
    status: isOneOf('Healthy', 'Paused', 'Critical'),
    subscriptionIds: isIdList,
  },
  service: {
    ...commonFields,
    serviceType: isOneOf('Cache', 'Worker', 'API'),
    environment: isOneOf('Prod', 'Staging', 'Local'),
    status: isOneOf('Healthy', 'Paused', 'Critical'),
    subscriptionIds: isIdList,
    url: isOptional(isEndpoint),
  },
  subscription: {
    ...commonFields,
    provider: isText(120, 1),
    cycle: isOneOf('Monthly', 'Annual'),
    amount: isMoney,
    billsOn: isDate,
  },
}

function fieldsMatch(value, fields) {
  return isObject(value)
    && Object.keys(value).every((key) => Object.hasOwn(fields, key))
    && Object.entries(fields).every(([key, valid]) => valid(value[key]))
}

function pushFieldErrors(errors, value, fields, path) {
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(fields, key)) errors.push(`${path} has an unexpected field "${key}".`)
  }
  for (const [key, valid] of Object.entries(fields)) {
    if (!valid(value[key])) errors.push(`${path}.${key} is ${value[key] === undefined ? 'missing' : 'invalid'}.`)
  }
}

/** Check a version 1 workspace export and report every problem instead of stopping at the first. */
function workspaceErrors(data) {
  if (!isObject(data)) return ['The workspace must be a JSON object.']
  const errors = []
  pushFieldErrors(errors, data, workspaceFields, 'workspace')
  if (!Array.isArray(data.resources)) return errors

  const ids = new Set()
  const kinds = new Map()
  data.resources.forEach((resource, index) => {
    const path = `resources[${index}]`
    if (!isObject(resource)) {
      errors.push(`${path} must be a JSON object.`)
      return
    }
    if (isId(resource.id)) {
      if (ids.has(resource.id)) errors.push(`${path}.id "${resource.id}" is duplicated.`)
      ids.add(resource.id)
    }
    if (!Object.hasOwn(workspaceShapes, resource.kind)) {
      errors.push(`${path}.kind is missing or invalid.`)
      return
    }
    if (isId(resource.id) && !kinds.has(resource.id)) kinds.set(resource.id, resource.kind)
    pushFieldErrors(errors, resource, { ...workspaceShapes[resource.kind], kind: isOneOf(resource.kind) }, path)
  })

  const checkLinks = (links, kind, path) => {
    if (!Array.isArray(links)) return
    const seen = new Set()
    for (const link of links) {
      if (!isId(link)) continue
      if (seen.has(link)) errors.push(`${path} repeats the "${link}" link.`)
      seen.add(link)
      const target = kinds.get(link)
      if (target === undefined) errors.push(`${path} has a dangling link to missing resource "${link}".`)
      else if (target !== kind) errors.push(`${path} must link to a ${kind}; "${link}" is a ${target}.`)
    }
  }

  data.resources.forEach((resource, index) => {
    if (!isObject(resource) || !Object.hasOwn(workspaceShapes, resource.kind)) return
    const path = `resources[${index}]`
    if (resource.kind === 'domain' && resource.projectId) checkLinks([resource.projectId], 'project', `${path}.projectId`)
    if (resource.kind === 'project') {
      checkLinks(resource.databaseIds, 'database', `${path}.databaseIds`)
      checkLinks(resource.serviceIds, 'service', `${path}.serviceIds`)
    }
    if (Array.isArray(resource.subscriptionIds)) checkLinks(resource.subscriptionIds, 'subscription', `${path}.subscriptionIds`)

    const targets = new Set()
    if (resource.kind === 'domain' && typeof resource.projectId === 'string') targets.add(resource.projectId)
    for (const list of [resource.databaseIds, resource.serviceIds, resource.subscriptionIds]) {
      if (Array.isArray(list)) list.forEach((id) => targets.add(id))
    }
    const labeled = new Set()
    for (const entry of Array.isArray(resource.edgeLabels) ? resource.edgeLabels : []) {
      if (!isObject(entry) || !isId(entry.targetId)) continue
      if (labeled.has(entry.targetId)) errors.push(`${path}.edgeLabels repeats the "${entry.targetId}" label.`)
      labeled.add(entry.targetId)
      if (!targets.has(entry.targetId)) errors.push(`${path}.edgeLabels references "${entry.targetId}", which is not one of its links.`)
    }
  })

  return errors
}

async function validateWorkspaceFile(file) {
  let content
  try {
    content = await readFile(resolve(file), 'utf8')
  } catch (error) {
    throw new Error(error.code === 'ENOENT'
      ? `Workspace file "${file}" does not exist.`
      : `Cannot read workspace file "${file}": ${error.message}`)
  }
  let data
  try {
    data = JSON.parse(content.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error(`Workspace file "${file}" is not valid JSON.`)
  }
  if (isObject(data) && data.format === 'stackatlas-encrypted') {
    throw new Error(`Workspace file "${file}" is encrypted. Decrypt it in the browser before validating.`)
  }
  const errors = workspaceErrors(data)
  if (errors.length) {
    throw new Error(`Workspace file "${file}" is invalid:\n${errors.map((error) => `  - ${error}`).join('\n')}`)
  }
  const count = data.resources.length
  console.log(`Workspace file "${file}" is valid (${count} resource${count === 1 ? '' : 's'}).`)
}

async function listenFrom(port, bindHosts, handleRequest) {
  for (let candidate = port; candidate <= 65535; candidate += 1) {
    const listeners = []
    try {
      for (const host of bindHosts) {
        const server = createServer(handleRequest)
        try {
          await once(server.listen(candidate, host), 'listening')
          listeners.push(server)
        } catch (error) {
          if (!unavailableHostCodes.includes(error.code)) throw error
        }
      }

      if (listeners.length === 0) throw new Error(`No loopback interface is available for ${bindHosts.join(', ')}.`)
      return candidate
    } catch (error) {
      for (const server of listeners) server.close()
      if (error.code !== 'EADDRINUSE') throw error
    }
  }
  throw new Error(`No free port between ${port} and 65535.`)
}

function openBrowser(url) {
  const openers = {
    darwin: ['open', [url]],
    win32: ['rundll32.exe', ['url.dll,FileProtocolHandler', url]],
  }
  const [command, args] = openers[process.platform] ?? ['xdg-open', [url]]
  const child = spawn(command, args, { stdio: 'ignore', windowsHide: true })
  const warn = () => console.error(`Could not open the browser. Open ${url} manually.`)
  child.once('error', warn)
  child.once('exit', (code) => {
    if (code !== 0) warn()
  })
  child.unref()
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      port: { type: 'string' },
      host: { type: 'string' },
      'no-open': { type: 'boolean' },
      'export-json': { type: 'boolean' },
      'print-path': { type: 'boolean' },
      validate: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  })

  if (values.help) {
    console.log(usage)
    return
  }

  if (positionals.length > 1 || (positionals.length === 1 && positionals[0] !== 'doctor')) {
    throw new Error(positionals[0] === 'doctor'
      ? 'doctor does not take additional arguments.'
      : `Unknown command "${positionals[0]}". ${usage}`)
  }

  if (values['print-path'] && values['export-json']) {
    throw new Error('--print-path and --export-json cannot be used together.')
  }

  if (values.validate !== undefined) {
    if (values['print-path'] || values['export-json']) {
      throw new Error('--validate cannot be used with --print-path or --export-json.')
    }
    await validateWorkspaceFile(values.validate)
    return
  }

  const portConfig = resolvePort(values)
  const hostConfig = resolveHost(values)

  if (values['print-path']) {
    console.log(process.cwd())
    return
  }

  if (values['export-json']) {
    await exportJson(portConfig, hostConfig)
    return
  }

  if (positionals[0] === 'doctor') {
    await doctor(portConfig, hostConfig)
    return
  }

  const directory = await realpath(fileURLToPath(new URL('../dist/', import.meta.url))).catch(() => null)
  if (!directory || !await findFile(directory, '/index.html')) {
    throw new Error('The StackAtlas build is missing. Run npm run build in a source checkout or reinstall the npm package.')
  }

  const actualPort = await listenFrom(portConfig.port, hostConfig.bindHosts, (request, response) => {
    serve(request, response, directory).catch((error) => {
      if (response.headersSent) response.destroy(error)
      else response.writeHead(500).end('Unable to read StackAtlas files.')
    })
  })

  const url = `http://${hostConfig.urlHost}:${actualPort}`
  console.log(`StackAtlas is running at ${url}`)
  if (!values['no-open']) openBrowser(url)
}

main().catch((error) => {
  console.error(`StackAtlas: ${error.message}`)
  process.exitCode = 1
})
