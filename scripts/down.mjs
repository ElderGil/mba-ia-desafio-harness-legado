import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const REPO_ROOT = fs.realpathSync(path.resolve(path.dirname(__filename), '..'))
const COPY_ID = crypto.createHash('sha256').update(REPO_ROOT).digest('hex').slice(0, 8)
const STATE_DIR = path.join(os.tmpdir(), 'balcao-copies', COPY_ID)
const STATE_FILE = path.join(STATE_DIR, 'state.json')
const COMPOSE_PROJECT = `balcao-${COPY_ID}`

function isProcessAlive(pid) {
  if (!pid || typeof pid !== 'number') return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function stopProcessGroup(pid, label) {
  if (!pid || !isProcessAlive(pid)) return
  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      return
    }
  }
  const start = Date.now()
  while (Date.now() - start < 4000) {
    if (!isProcessAlive(pid)) {
      console.log(`[down] ${label} (pid ${pid}) encerrado.`)
      return
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // already exited
    }
  }
  console.log(`[down] ${label} (pid ${pid}) encerrado com SIGKILL.`)
}

async function main() {
  let state = null
  if (fs.existsSync(STATE_FILE)) {
    try {
      state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    } catch {
      state = null
    }
  }

  if (state?.pids) {
    await stopProcessGroup(state.pids.web, 'web')
    await stopProcessGroup(state.pids.worker, 'worker')
    await stopProcessGroup(state.pids.api, 'api')
  }

  const project = state?.composeProject || COMPOSE_PROJECT
  console.log(`[down] Derrubando Postgres (${project})...`)
  spawnSync('docker', ['compose', '-p', project, 'down', '--remove-orphans'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  })

  if (fs.existsSync(STATE_FILE)) {
    fs.rmSync(STATE_FILE, { force: true })
  }

  console.log(`[down] Cópia ${COPY_ID} derrubada.`)
}

main().catch((err) => {
  console.error('[down] Erro:', err.message)
  process.exit(1)
})
