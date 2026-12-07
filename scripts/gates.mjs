import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkArchitecture } from './check-arch.mjs'

const __filename = fileURLToPath(import.meta.url)
const REPO_ROOT = path.resolve(path.dirname(__filename), '..')
const PRE_COMMIT = process.argv.includes('--pre-commit')

function toPosix(p) {
  return p.split(path.sep).join('/')
}

function relFromRoot(absOrRel, baseDir = REPO_ROOT) {
  const abs = path.isAbsolute(absOrRel) ? absOrRel : path.resolve(baseDir, absOrRel)
  return toPosix(path.relative(REPO_ROOT, abs))
}

function runCmd(cmd, args, cwd = REPO_ROOT) {
  return spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
  })
}

function binPath(dir, name) {
  const local = path.join(dir, 'node_modules', '.bin', name)
  if (fs.existsSync(local)) return local
  const rootBin = path.join(REPO_ROOT, 'node_modules', '.bin', name)
  if (fs.existsSync(rootBin)) return rootBin
  return name
}

const violations = []
const seen = new Set()

function addViolation(rule, file, detail = '') {
  const cleanFile = toPosix(file)
  const key = `${rule}|${cleanFile}|${detail}`
  if (seen.has(key)) return
  seen.add(key)
  violations.push({ rule, file: cleanFile, detail })
}

// G1: TypeScript typecheck in api/ and web/ (including web/vite.config.ts)
function runG1() {
  const checks = [
    { sub: 'api', project: 'tsconfig.json' },
    { sub: 'web', project: 'tsconfig.json' },
    { sub: 'web', project: 'tsconfig.node.json' },
  ]
  for (const { sub, project } of checks) {
    const subDir = path.join(REPO_ROOT, sub)
    const tsc = binPath(subDir, 'tsc')
    const res = runCmd(tsc, ['--noEmit', '--pretty', 'false', '-p', project], subDir)
    if (res.status !== 0) {
      const output = `${res.stdout || ''}\n${res.stderr || ''}`
      let matched = false
      for (const line of output.split(/\r?\n/)) {
        const m = line.match(/^([^\s(].*?)\(\d+,\d+\):\s+error\s+(TS\d+):\s*(.*)$/)
        if (m) {
          matched = true
          addViolation('G1', relFromRoot(m[1], subDir), `${m[2]}: ${m[3]}`)
        }
      }
      if (!matched) {
        addViolation('G1', `${sub}/${project}`, output.trim().split('\n')[0] || 'erro de tipo')
      }
    }
  }
}

// G2: ESLint without errors or warnings in api/ and web/
function runG2() {
  const eslint = binPath(REPO_ROOT, 'eslint')
  const targets = ['api/src', 'api/prisma', 'api/test', 'web/src', 'web/vite.config.ts'].filter((t) =>
    fs.existsSync(path.join(REPO_ROOT, t)),
  )
  const res = runCmd(eslint, ['--format', 'json', '--max-warnings', '0', '--no-cache', ...targets], REPO_ROOT)
  const stdout = (res.stdout || '').trim()
  let parsed = null
  try {
    if (stdout) parsed = JSON.parse(stdout)
  } catch {
    parsed = null
  }
  if (Array.isArray(parsed)) {
    for (const fileReport of parsed) {
      const rel = relFromRoot(fileReport.filePath)
      for (const msg of fileReport.messages || []) {
        const ruleName = msg.ruleId || 'lint'
        addViolation('G2', rel, `${ruleName}: ${msg.message}`)
      }
    }
  }
  if (res.status !== 0 && !violations.some((v) => v.rule === 'G2')) {
    addViolation('G2', 'eslint.config.mjs', (res.stderr || stdout || 'erro ao executar eslint').split('\n')[0])
  }
}

// G3: API unit tests (api/src/**/*.test.ts)
function runG3() {
  const apiDir = path.join(REPO_ROOT, 'api')
  const vitest = binPath(apiDir, 'vitest')
  const reportFile = path.join(os.tmpdir(), `balcao-vitest-${process.pid}-${Date.now()}.json`)
  let parsed = null
  let res
  try {
    res = runCmd(vitest, ['run', '--reporter=json', `--outputFile=${reportFile}`], apiDir)
    if (fs.existsSync(reportFile)) {
      try {
        parsed = JSON.parse(fs.readFileSync(reportFile, 'utf8'))
      } catch {
        parsed = null
      }
    } else {
      const stdout = res.stdout || ''
      const jsonStart = stdout.indexOf('{')
      if (jsonStart >= 0) {
        try {
          parsed = JSON.parse(stdout.slice(jsonStart))
        } catch {
          parsed = null
        }
      }
    }
  } finally {
    if (fs.existsSync(reportFile)) {
      fs.rmSync(reportFile, { force: true })
    }
  }

  if (parsed && Array.isArray(parsed.testResults)) {
    for (const suite of parsed.testResults) {
      if (suite.status !== 'passed') {
        const rel = relFromRoot(suite.name, apiDir)
        const failedAssertions = (suite.assertionResults || [])
          .filter((a) => a.status === 'failed')
          .map((a) => a.title)
        const detail = failedAssertions.length > 0 ? failedAssertions.join('; ') : suite.message || 'teste falhou'
        addViolation('G3', rel, detail.split('\n')[0])
      }
    }
  }
  if (res.status !== 0 && !violations.some((v) => v.rule === 'G3')) {
    const combined = `${res.stderr || ''}\n${res.stdout || ''}`
    const fileMatch = combined.match(/(api\/)?src\/[^\s:'"]+\.test\.ts/)
    const file = fileMatch ? (fileMatch[0].startsWith('api/') ? fileMatch[0] : `api/${fileMatch[0]}`) : 'api/vitest.config.mts'
    addViolation('G3', file, 'falha nos testes unitários')
  }
}

// G10: Unused files, exports (including types), and dependencies via knip
function runG10() {
  const knip = binPath(REPO_ROOT, 'knip')
  const res = runCmd(knip, ['--reporter', 'json', '--no-progress', '--include-entry-exports'], REPO_ROOT)
  const stdout = (res.stdout || '').trim()
  let parsed = null
  const jsonStart = stdout.indexOf('{')
  if (jsonStart >= 0) {
    try {
      parsed = JSON.parse(stdout.slice(jsonStart))
    } catch {
      parsed = null
    }
  }

  if (parsed) {
    for (const unusedFile of parsed.files || []) {
      const rel = toPosix(unusedFile)
      if (rel.startsWith('api/') || rel.startsWith('web/')) {
        addViolation('G10', rel, 'arquivo sem uso')
      }
    }

    for (const issue of parsed.issues || []) {
      const rel = toPosix(issue.file)
      if (!rel.startsWith('api/') && !rel.startsWith('web/')) continue

      for (const dep of issue.dependencies || []) {
        addViolation('G10', `${rel} ${dep.name}`, 'dependência sem uso')
      }
      for (const dep of issue.devDependencies || []) {
        addViolation('G10', `${rel} ${dep.name}`, 'devDependency sem uso')
      }
      for (const exp of issue.exports || []) {
        addViolation('G10', rel, `export sem uso: ${exp.name}`)
      }
      for (const typ of issue.types || []) {
        addViolation('G10', rel, `export de tipo sem uso: ${typ.name}`)
      }
      for (const ns of issue.nsExports || []) {
        addViolation('G10', rel, `namespace export sem uso: ${ns.name}`)
      }
      for (const ns of issue.nsTypes || []) {
        addViolation('G10', rel, `namespace type export sem uso: ${ns.name}`)
      }
    }
  }

  if (res.status !== 0 && !violations.some((v) => v.rule === 'G10')) {
    addViolation('G10', 'knip.json', (res.stderr || stdout || 'erro ao executar knip').split('\n')[0])
  }
}

// Execute all gates without stopping on first failure
runG1()
runG2()

if (!PRE_COMMIT) {
  runG3()
  for (const v of checkArchitecture(REPO_ROOT)) {
    addViolation(v.rule, v.file, v.detail)
  }
  runG10()
}

const RULE_ORDER = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10', 'G11', 'G12']
violations.sort((a, b) => {
  const ra = RULE_ORDER.indexOf(a.rule)
  const rb = RULE_ORDER.indexOf(b.rule)
  if (ra !== rb) return ra - rb
  return a.file.localeCompare(b.file) || a.detail.localeCompare(b.detail)
})

if (violations.length === 0) {
  console.log(PRE_COMMIT ? 'Pre-commit gates (tipo e lint): OK' : 'Todos os gates passaram (zero violações).')
  process.exit(0)
}

console.log('Violações encontradas:')
for (const v of violations) {
  const suffix = v.detail ? ` — ${v.detail}` : ''
  console.log(`${v.rule} ${v.file}${suffix}`)
}
process.exit(1)
