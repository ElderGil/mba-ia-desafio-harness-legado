import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const REPO_ROOT = fs.realpathSync(path.resolve(path.dirname(__filename), '..'))
const COPY_ID = crypto.createHash('sha256').update(REPO_ROOT).digest('hex').slice(0, 8)
const COPIES_ROOT = path.join(os.tmpdir(), 'balcao-copies')
const STATE_DIR = path.join(COPIES_ROOT, COPY_ID)
const STATE_FILE = path.join(STATE_DIR, 'state.json')
const UPLOAD_DIR = path.join(STATE_DIR, 'uploads')
const LOGS_DIR = path.join(STATE_DIR, 'logs')
const COMPOSE_PROJECT = `balcao-${COPY_ID}`

function runOrFail(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || REPO_ROOT,
    env: { ...process.env, ...(opts.env || {}) },
    stdio: opts.quiet ? 'pipe' : 'inherit',
    encoding: 'utf8',
  })
  if (res.status !== 0) {
    if (opts.quiet) {
      if (res.stdout) process.stderr.write(res.stdout)
      if (res.stderr) process.stderr.write(res.stderr)
    }
    throw new Error(`Comando falhou (${res.status}): ${cmd} ${args.join(' ')}`)
  }
  return res
}

function isProcessAlive(pid) {
  if (!pid || typeof pid !== 'number') return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function canBind(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.unref()
    server.on('error', () => resolve(false))
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve(true))
    })
  })
}

async function isPortAvailable(port, reserved) {
  if (reserved.has(port)) return false
  const ok4 = await canBind(port, '127.0.0.1')
  if (!ok4) return false
  const okAny = await canBind(port, '0.0.0.0')
  if (!okAny) return false
  const ok6 = await new Promise((resolve) => {
    const server = net.createServer()
    server.unref()
    server.on('error', (err) => {
      if (err && (err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT')) {
        resolve(true)
      } else {
        resolve(false)
      }
    })
    server.listen({ port, host: '::1', exclusive: true }, () => {
      server.close(() => resolve(true))
    })
  })
  return ok6
}

function getOtherCopiesPorts() {
  const used = new Set()
  if (!fs.existsSync(COPIES_ROOT)) return used
  for (const entry of fs.readdirSync(COPIES_ROOT)) {
    if (entry === COPY_ID) continue
    const file = path.join(COPIES_ROOT, entry, 'state.json')
    if (!fs.existsSync(file)) continue
    try {
      const st = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (st.dbPort) used.add(st.dbPort)
      if (st.apiPort) used.add(st.apiPort)
      if (st.webPort) used.add(st.webPort)
    } catch {
      // ignore corrupted state file
    }
  }
  return used
}

async function findFreePort(startPort, reserved) {
  let port = startPort
  while (port < 65000) {
    if (await isPortAvailable(port, reserved)) {
      reserved.add(port)
      return port
    }
    port++
  }
  throw new Error(`Nenhuma porta livre encontrada a partir de ${startPort}`)
}

function loadState() {
  if (!fs.existsSync(STATE_FILE)) return null
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
  } catch {
    return null
  }
}

function isComposeDbRunning() {
  const res = spawnSync('docker', ['compose', '-p', COMPOSE_PROJECT, 'ps', '--status', 'running', '-q', 'db'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
  return res.status === 0 && (res.stdout || '').trim().length > 0
}

function ensureDeps(dir, label) {
  const nm = path.join(dir, 'node_modules')
  if (!fs.existsSync(nm)) {
    console.log(`[up] Instalando dependências (${label}) com npm ci...`)
    runOrFail('npm', ['ci'], { cwd: dir })
  }
}

async function waitForHttp(url, timeoutMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return true
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  return false
}

function startDetached(cmd, args, cwd, env, logFile) {
  const out = fs.openSync(logFile, 'a')
  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ['ignore', out, out],
  })
  child.unref()
  fs.closeSync(out)
  return child.pid
}

function configureGitHooks() {
  const res = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
  if (res.status !== 0) {
    console.warn('[up] Aviso: não foi possível configurar core.hooksPath:', (res.stderr || '').trim())
  }
}

function ensureDockerReady() {
  const res = spawnSync('docker', ['info'], { cwd: REPO_ROOT, stdio: 'pipe', encoding: 'utf8' })
  if (res.status !== 0) {
    throw new Error(
      'Docker daemon não está acessível. Inicie o Docker (ou Colima) e rode novamente.\n' +
        (res.stderr || res.stdout || '').trim(),
    )
  }
}

async function main() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true })
  fs.mkdirSync(LOGS_DIR, { recursive: true })

  configureGitHooks()
  ensureDockerReady()

  ensureDeps(REPO_ROOT, 'raiz')
  ensureDeps(path.join(REPO_ROOT, 'api'), 'api')
  ensureDeps(path.join(REPO_ROOT, 'web'), 'web')
  ensureDeps(path.join(REPO_ROOT, 'blackbox'), 'blackbox')

  const prev = loadState()
  const reserved = getOtherCopiesPorts()

  const dbRunning = prev?.dbPort && isComposeDbRunning()
  const dbPort = dbRunning ? prev.dbPort : await findFreePort(5432, reserved)
  reserved.add(dbPort)

  const apiAlive = prev?.apiPort && isProcessAlive(prev?.pids?.api) && (await waitForHttp(`http://localhost:${prev.apiPort}/api/health`, 1500))
  const apiPort = apiAlive ? prev.apiPort : await findFreePort(4000, reserved)
  reserved.add(apiPort)

  const webAlive = prev?.webPort && isProcessAlive(prev?.pids?.web) && (await waitForHttp(`http://localhost:${prev.webPort}`, 1500))
  const webPort = webAlive ? prev.webPort : await findFreePort(5173, reserved)
  reserved.add(webPort)

  const workerAlive = isProcessAlive(prev?.pids?.worker)

  const databaseUrl = `postgresql://balcao:balcao@localhost:${dbPort}/balcao`
  const databaseUrlTest = `postgresql://balcao:balcao@localhost:${dbPort}/balcao_test`
  const apiUrl = `http://localhost:${apiPort}`
  const webUrl = `http://localhost:${webPort}`

  console.log(`[up] Subindo Postgres (${COMPOSE_PROJECT}, porta ${dbPort})...`)
  runOrFail('docker', ['compose', '-p', COMPOSE_PROJECT, 'up', '-d', '--wait'], {
    cwd: REPO_ROOT,
    env: { BALCAO_DB_PORT: String(dbPort) },
  })

  const apiEnvContent = [
    `DATABASE_URL=${databaseUrl}`,
    `DATABASE_URL_TEST=${databaseUrlTest}`,
    `JWT_SECRET=balcao-local-${COPY_ID}`,
    `AI_MODE=fake`,
    `OPENAI_API_KEY=`,
    `UPLOAD_DIR=${UPLOAD_DIR}`,
    `PORT=${apiPort}`,
    `CORS_ORIGIN=${webUrl},http://127.0.0.1:${webPort}`,
    `TRIAGE_INTERVAL_MS=2000`,
    '',
  ].join('\n')
  fs.writeFileSync(path.join(REPO_ROOT, 'api', '.env'), apiEnvContent, 'utf8')

  const webEnvContent = [`VITE_API_URL=${apiUrl}`, `WEB_PORT=${webPort}`, ''].join('\n')
  fs.writeFileSync(path.join(REPO_ROOT, 'web', '.env'), webEnvContent, 'utf8')

  const apiDir = path.join(REPO_ROOT, 'api')
  const webDir = path.join(REPO_ROOT, 'web')
  const prismaBin = path.join(apiDir, 'node_modules', '.bin', 'prisma')
  const tsxBin = path.join(apiDir, 'node_modules', '.bin', 'tsx')
  const viteBin = path.join(webDir, 'node_modules', '.bin', 'vite')

  const apiProcessEnv = {
    DATABASE_URL: databaseUrl,
    DATABASE_URL_TEST: databaseUrlTest,
    JWT_SECRET: `balcao-local-${COPY_ID}`,
    AI_MODE: 'fake',
    OPENAI_API_KEY: '',
    UPLOAD_DIR,
    PORT: String(apiPort),
    CORS_ORIGIN: `${webUrl},http://127.0.0.1:${webPort}`,
    TRIAGE_INTERVAL_MS: '2000',
  }

  console.log('[up] Gerando Prisma Client, aplicando migrations e seed...')
  runOrFail(prismaBin, ['generate'], { cwd: apiDir, env: apiProcessEnv, quiet: true })
  runOrFail(prismaBin, ['migrate', 'deploy'], { cwd: apiDir, env: apiProcessEnv, quiet: true })
  runOrFail(tsxBin, ['--env-file=.env', 'prisma/seed.ts'], { cwd: apiDir, env: apiProcessEnv })

  const pids = {
    api: apiAlive ? prev.pids.api : startDetached(tsxBin, ['--env-file=.env', 'src/main.ts'], apiDir, apiProcessEnv, path.join(LOGS_DIR, 'api.log')),
    worker: workerAlive
      ? prev.pids.worker
      : startDetached(tsxBin, ['--env-file=.env', 'src/jobs/triage-worker.ts'], apiDir, apiProcessEnv, path.join(LOGS_DIR, 'worker.log')),
    web: webAlive
      ? prev.pids.web
      : startDetached(viteBin, ['--port', String(webPort), '--strictPort'], webDir, { VITE_API_URL: apiUrl, WEB_PORT: String(webPort) }, path.join(LOGS_DIR, 'web.log')),
  }

  const state = {
    copyId: COPY_ID,
    repoRoot: REPO_ROOT,
    composeProject: COMPOSE_PROJECT,
    dbPort,
    apiPort,
    webPort,
    databaseUrl,
    uploadDir: UPLOAD_DIR,
    apiUrl,
    webUrl,
    logsDir: LOGS_DIR,
    pids,
  }
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8')

  const apiReady = await waitForHttp(`${apiUrl}/api/health`, 30000)
  if (!apiReady) {
    throw new Error(`API não respondeu em ${apiUrl}/api/health. Veja ${path.join(LOGS_DIR, 'api.log')}`)
  }

  const webReady = await waitForHttp(webUrl, 30000)
  if (!webReady) {
    throw new Error(`Front não respondeu em ${webUrl}. Veja ${path.join(LOGS_DIR, 'web.log')}`)
  }

  if (!isProcessAlive(pids.worker)) {
    throw new Error(`Worker não permaneceu ativo. Veja ${path.join(LOGS_DIR, 'worker.log')}`)
  }

  console.log('')
  console.log('Balcão no ar:')
  console.log(`  Cópia:           ${COPY_ID} (${REPO_ROOT})`)
  console.log(`  API:             ${apiUrl}`)
  console.log(`  Front:           ${webUrl}`)
  console.log(`  Banco:           ${databaseUrl} (compose: ${COMPOSE_PROJECT})`)
  console.log(`  Pasta de anexos: ${UPLOAD_DIR}`)
  console.log(`  Logs:            ${LOGS_DIR}`)
  console.log('')
}

main().catch((err) => {
  console.error('[up] Erro:', err.message)
  process.exit(1)
})
