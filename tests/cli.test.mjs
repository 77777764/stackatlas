import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../bin/cli.js', import.meta.url))
const distIndex = fileURLToPath(new URL('../dist/index.html', import.meta.url))

function runCli(args, env = {}, cwd) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.once('error', rejectRun)
    child.once('exit', (code) => resolveRun({ code, stdout, stderr }))
  })
}

async function expectedBundledAppPath() {
  const distPath = fileURLToPath(new URL('../dist', import.meta.url))
  return realpath(distPath).catch(() => distPath)
}

async function freePort() {
  const server = createServer()
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address()
  await new Promise((done) => server.close(done))
  return port
}

test('doctor prints the Node version, local storage path, and port status', async () => {
  const port = await freePort()
  const { code, stdout, stderr } = await runCli(['doctor', '--port', String(port)])
  assert.equal(code, 0, stderr)
  assert.match(stdout, new RegExp(`Node version: ${process.version.replaceAll('.', '\\.')}`))
  assert.match(stdout, /Local storage path: browser IndexedDB database "stackatlas"/)
  assert.match(stdout, /Host: localhost \(from default\)/)
  assert.match(stdout, new RegExp(`Port: ${port} \\(from --port\\)`))
  assert.match(stdout, /Port status: free/)
})

test('doctor reports a port in use and respects the PORT environment variable', async () => {
  const port = await freePort()
  const other = await freePort()

  const fromEnv = await runCli(['doctor'], { PORT: String(port) })
  assert.equal(fromEnv.code, 0, fromEnv.stderr)
  assert.match(fromEnv.stdout, new RegExp(`Port: ${port} \\(from PORT\\)`))
  assert.match(fromEnv.stdout, /Port status: free/)

  const explicit = await runCli(['doctor', '--port', String(other)], { PORT: String(port) })
  assert.equal(explicit.code, 0, explicit.stderr)
  assert.match(explicit.stdout, new RegExp(`Port: ${other} \\(from --port\\)`))

  const server = createServer()
  await once(server.listen(port, '127.0.0.1'), 'listening')
  try {
    const inUse = await runCli(['doctor', '--port', String(port)])
    assert.equal(inUse.code, 0, inUse.stderr)
    assert.match(inUse.stdout, /Port status: in use/)
  } finally {
    await new Promise((done) => server.close(done))
  }
})

test('invalid ports and unknown commands fail', async () => {
  const badFlag = await runCli(['doctor', '--port', '70000'])
  assert.equal(badFlag.code, 1)
  assert.match(badFlag.stderr, /--port must be an integer from 1 to 65535\./)

  const badEnv = await runCli(['doctor'], { PORT: 'abc' })
  assert.equal(badEnv.code, 1)
  assert.match(badEnv.stderr, /PORT must be an integer from 1 to 65535\./)

  const unknown = await runCli(['bogus'])
  assert.equal(unknown.code, 1)
  assert.match(unknown.stderr, /Unknown command "bogus"/)
})

test('doctor accepts loopback --host values and rejects non-loopback hosts', async () => {
  const port = await freePort()

  const ipv4 = await runCli(['doctor', '--host', '127.0.0.1', '--port', String(port)])
  assert.equal(ipv4.code, 0, ipv4.stderr)
  assert.match(ipv4.stdout, /Host: 127\.0\.0\.1 \(from --host\)/)
  assert.match(ipv4.stdout, new RegExp(`URL: http://127\\.0\\.0\\.1:${port}`))

  const ipv4Alt = await runCli(['doctor', '--host', '127.0.0.2', '--port', String(port)])
  assert.equal(ipv4Alt.code, 0, ipv4Alt.stderr)
  assert.match(ipv4Alt.stdout, /Host: 127\.0\.0\.2 \(from --host\)/)
  assert.match(ipv4Alt.stdout, new RegExp(`URL: http://127\\.0\\.0\\.2:${port}`))

  const ipv6 = await runCli(['doctor', '--host', '::1', '--port', String(port)])
  assert.equal(ipv6.code, 0, ipv6.stderr)
  assert.match(ipv6.stdout, /Host: ::1 \(from --host\)/)
  assert.match(ipv6.stdout, new RegExp(`URL: http://\\[::1\\]:${port}`))

  const ipv6Bracketed = await runCli(['doctor', '--host', '[::1]', '--port', String(port)])
  assert.equal(ipv6Bracketed.code, 0, ipv6Bracketed.stderr)
  assert.match(ipv6Bracketed.stdout, /Host: ::1 \(from --host\)/)
  assert.match(ipv6Bracketed.stdout, new RegExp(`URL: http://\\[::1\\]:${port}`))

  const named = await runCli(['doctor', '--host', 'LOCALHOST', '--port', String(port)])
  assert.equal(named.code, 0, named.stderr)
  assert.match(named.stdout, /Host: localhost \(from --host\)/)
  assert.match(named.stdout, new RegExp(`URL: http://localhost:${port}`))

  for (const invalid of ['0.0.0.0', '192.168.1.1', 'example.com', '']) {
    const result = await runCli(['doctor', '--host', invalid])
    assert.equal(result.code, 1, `expected --host ${JSON.stringify(invalid)} to fail`)
    assert.match(result.stderr, /--host must be a loopback address/)
  }
})

test('help documents doctor, --no-open, --port, --host, and the PORT environment variable', async () => {
  const { code, stdout } = await runCli(['--help'])
  assert.equal(code, 0)
  assert.match(stdout, /stackatlas doctor/)
  assert.match(stdout, /--port <port>/)
  assert.match(stdout, /--host <host>/)
  assert.match(stdout, /--no-open/)
  assert.match(stdout, /--export-json/)
  assert.match(stdout, /--print-path/)
  assert.match(stdout, /--validate <path>/)
  assert.match(stdout, /PORT environment variable/)
})

test('--print-path prints only the caller working directory and exits', async () => {
  const elsewhere = await realpath(tmpdir())
  for (const args of [['--print-path'], ['doctor', '--print-path']]) {
    for (const cwd of [process.cwd(), elsewhere]) {
      const { code, stdout, stderr } = await runCli(args, {}, cwd)
      assert.equal(code, 0, stderr)
      assert.equal(stderr, '')
      assert.equal(stdout.trim(), cwd)
      assert.equal(stdout.trim().split('\n').length, 1)
    }
  }
})

test('--export-json prints parseable local state JSON without starting the server', async () => {
  const port = await freePort()
  const expectedPath = await expectedBundledAppPath()

  for (const args of [
    ['--export-json', '--port', String(port)],
    ['doctor', '--export-json', '--port', String(port)],
  ]) {
    const { code, stdout, stderr } = await runCli(args)
    assert.equal(code, 0, stderr)
    assert.equal(stderr, '')

    const info = JSON.parse(stdout)
    assert.equal(info.name, 'stackatlas')
    assert.equal(info.nodeVersion, process.version)
    assert.equal(typeof info.nodeSupported, 'boolean')
    assert.equal(info.minimumNodeVersion, '>=22.12.0')
    assert.equal(info.cwd, process.cwd())
    assert.equal(info.bundledAppPath, expectedPath)
    assert.equal(typeof info.buildPresent, 'boolean')
    assert.equal(info.host, 'localhost')
    assert.equal(info.hostSource, 'default')
    assert.equal(info.port, port)
    assert.equal(info.portSource, '--port')
    assert.equal(info.portStatus, 'free')
    assert.equal(info.url, `http://localhost:${port}`)
    assert.equal(info.localStorage.type, 'browser IndexedDB')
    assert.equal(info.localStorage.database, 'stackatlas')
    assert.equal(info.localStorage.origin, `http://localhost:${port}`)
    assert.match(info.localStorage.note, /no server-side data file/)
  }

  const fromEnv = await runCli(['--export-json'], { PORT: String(port) })
  assert.equal(fromEnv.code, 0, fromEnv.stderr)
  const envInfo = JSON.parse(fromEnv.stdout)
  assert.equal(envInfo.port, port)
  assert.equal(envInfo.portSource, 'PORT')

  const elsewhere = await realpath(tmpdir())
  const fromElsewhere = await runCli(['--export-json', '--port', String(port)], {}, elsewhere)
  assert.equal(fromElsewhere.code, 0, fromElsewhere.stderr)
  const elsewhereInfo = JSON.parse(fromElsewhere.stdout)
  assert.equal(elsewhereInfo.cwd, elsewhere)
  assert.equal(elsewhereInfo.bundledAppPath, expectedPath)
})

test('--export-json and --print-path conflict and still validate --port, --host, and commands', async () => {
  const conflict = await runCli(['--print-path', '--export-json'])
  assert.equal(conflict.code, 1)
  assert.match(conflict.stderr, /--print-path and --export-json cannot be used together\./)

  const badPort = await runCli(['--export-json', '--port', '70000'])
  assert.equal(badPort.code, 1)
  assert.match(badPort.stderr, /--port must be an integer from 1 to 65535\./)

  const badPrintPort = await runCli(['--print-path', '--port', 'abc'])
  assert.equal(badPrintPort.code, 1)
  assert.match(badPrintPort.stderr, /--port must be an integer from 1 to 65535\./)

  const badHost = await runCli(['--export-json', '--host', '0.0.0.0'])
  assert.equal(badHost.code, 1)
  assert.match(badHost.stderr, /--host must be a loopback address/)

  const unknown = await runCli(['bogus', '--print-path'])
  assert.equal(unknown.code, 1)
  assert.match(unknown.stderr, /Unknown command "bogus"/)
})

const validWorkspace = () => ({
  format: 'stackatlas',
  version: 1,
  exportedAt: '2024-05-01T10:00:00.000Z',
  currency: 'USD',
  resources: [
    {
      id: 'proj',
      kind: 'project',
      name: 'API',
      notes: '',
      status: 'Synced',
      stack: 'Next.js',
      repository: 'https://github.com/example/api',
      nextSteps: '',
      databaseIds: ['db'],
      subscriptionIds: ['sub'],
    },
    { id: 'db', kind: 'database', name: 'Postgres', notes: '', engine: 'PostgreSQL', environment: 'Prod', status: 'Healthy', subscriptionIds: [] },
    { id: 'sub', kind: 'subscription', name: 'Hosting', notes: '', provider: 'Vercel', cycle: 'Monthly', amount: 20, billsOn: '2024-06-01' },
    { id: 'dom', kind: 'domain', name: 'example.com', notes: '', expiresOn: '2025-01-01', autoRenew: true, annualCost: 12.5, projectId: 'proj' },
  ],
})

async function withWorkspaceFile(content, run) {
  const directory = await mkdtemp(join(tmpdir(), 'stackatlas-validate-'))
  const file = join(directory, 'stackatlas.json')
  await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
  try {
    return await run(file)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('--validate accepts a committed workspace export and exits 0', async () => {
  await withWorkspaceFile(validWorkspace(), async (file) => {
    const { code, stdout, stderr } = await runCli(['--validate', file])
    assert.equal(code, 0, stderr)
    assert.equal(stderr, '')
    assert.match(stdout, /is valid \(4 resources\)\./)
  })
})

test('--validate reports duplicate IDs, dangling links, and invalid costs line by line', async () => {
  const workspace = validWorkspace()
  workspace.resources[1].subscriptionIds = ['ghost']
  workspace.resources[2].amount = 'twenty'
  workspace.resources[3].annualCost = -5
  workspace.resources.push({ ...workspace.resources[1] })

  await withWorkspaceFile(workspace, async (file) => {
    const { code, stderr } = await runCli(['--validate', file])
    assert.equal(code, 1)
    const lines = stderr.trim().split('\n')
    assert.match(lines[0], new RegExp(`Workspace file "${file.replaceAll('\\', '\\\\')}" is invalid:`))
    assert.ok(lines.includes('  - resources[4].id "db" is duplicated.'), stderr)
    assert.ok(lines.includes('  - resources[1].subscriptionIds has a dangling link to missing resource "ghost".'), stderr)
    assert.ok(lines.includes('  - resources[2].amount is invalid.'), stderr)
    assert.ok(lines.includes('  - resources[3].annualCost is invalid.'), stderr)
  })
})

test('--validate reports missing fields, malformed JSON, and unreadable paths', async () => {
  const missingFields = validWorkspace()
  delete missingFields.resources[1].engine
  missingFields.resources[3].expiresOn = '2025-13-45'

  await withWorkspaceFile(missingFields, async (file) => {
    const { code, stderr } = await runCli(['--validate', file])
    assert.equal(code, 1)
    assert.match(stderr, /resources\[1\]\.engine is missing\./)
    assert.match(stderr, /resources\[3\]\.expiresOn is invalid\./)
  })

  await withWorkspaceFile('{ not json', async (file) => {
    const { code, stderr } = await runCli(['--validate', file])
    assert.equal(code, 1)
    assert.match(stderr, new RegExp(`Workspace file "${file.replaceAll('\\', '\\\\')}" is not valid JSON\\.`))
  })

  const absent = await runCli(['--validate', join(tmpdir(), 'stackatlas-missing-workspace.json')])
  assert.equal(absent.code, 1)
  assert.match(absent.stderr, /does not exist\./)

  const noPath = await runCli(['--validate'])
  assert.equal(noPath.code, 1)
  assert.match(noPath.stderr, /--validate/)
})

test('--validate cannot be combined with --print-path or --export-json', async () => {
  await withWorkspaceFile(validWorkspace(), async (file) => {
    for (const args of [['--validate', file, '--print-path'], ['--validate', file, '--export-json']]) {
      const { code, stderr } = await runCli(args)
      assert.equal(code, 1)
      assert.match(stderr, /--validate cannot be used with --print-path or --export-json\./)
    }
  })
})

test('the server honours PORT and --host when the build is present', { skip: !existsSync(distIndex) }, async () => {
  for (const { args, expectedHost } of [
    { args: ['--no-open'], expectedHost: 'localhost' },
    { args: ['--no-open', '--host', '127.0.0.1'], expectedHost: '127.0.0.1' },
  ]) {
    const port = await freePort()
    const child = spawn(process.execPath, [cli, ...args], {
      env: { ...process.env, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    try {
      const url = await new Promise((resolveUrl, rejectUrl) => {
        let stdout = ''
        const timer = setTimeout(() => rejectUrl(new Error(`timed out waiting for the server: ${stdout}`)), 10_000)
        child.stdout.on('data', (chunk) => {
          stdout += chunk
          const match = stdout.match(new RegExp(`running at (http://${expectedHost.replaceAll('.', '\\.')}:\\d+)`))
          if (match) {
            clearTimeout(timer)
            resolveUrl(match[1])
          }
        })
        child.once('error', (error) => { clearTimeout(timer); rejectUrl(error) })
        child.once('exit', (code) => { clearTimeout(timer); rejectUrl(new Error(`server exited with ${code}: ${stdout}`)) })
      })
      assert.equal(new URL(url).port, String(port))

      const response = await fetch(url)
      assert.equal(response.status, 200)
      assert.match(await response.text(), /<html/i)
    } finally {
      child.kill()
      await once(child, 'exit').catch(() => {})
    }
  }
})

test('the build has the app icons its manifest declares', { skip: !existsSync(distIndex) && 'run npm run build first' }, async () => {
  const manifest = JSON.parse(await readFile(new URL('../dist/manifest.webmanifest', import.meta.url), 'utf8'))
  const icons = manifest.icons.filter(({ type }) => type === 'image/png')
  assert.deepEqual(icons.map(({ sizes, purpose }) => `${sizes} ${purpose}`), ['192x192 any', '512x512 any', '512x512 maskable'])
  const worker = await readFile(new URL('../dist/sw.js', import.meta.url), 'utf8')
  for (const { src, sizes } of icons) {
    const png = await readFile(new URL(`../dist/${src}`, import.meta.url))
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes)
    assert.ok(worker.includes(src.replace('./', '')), `${src} is available offline`)
  }
})
