import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

function loadTypeScript(repoRoot) {
  const candidates = [
    path.join(repoRoot, 'node_modules', 'typescript'),
    path.join(repoRoot, 'api', 'node_modules', 'typescript'),
    path.join(repoRoot, 'web', 'node_modules', 'typescript'),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return require(candidate)
    }
  }
  return require('typescript')
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'])
const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']

function toPosix(filePath) {
  return filePath.split(path.sep).join('/')
}

function walkFiles(rootDir, baseDir, out = []) {
  if (!fs.existsSync(rootDir)) return out
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue
    const full = path.join(rootDir, entry.name)
    if (entry.isDirectory()) {
      walkFiles(full, baseDir, out)
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      out.push(toPosix(path.relative(baseDir, full)))
    }
  }
  return out
}

function resolveRelativeTarget(repoRoot, fromRel, specifier) {
  const absDir = path.dirname(path.join(repoRoot, fromRel))
  const rawAbs = path.resolve(absDir, specifier)

  if (fs.existsSync(rawAbs) && fs.statSync(rawAbs).isFile()) {
    return toPosix(path.relative(repoRoot, rawAbs))
  }
  for (const ext of RESOLVE_EXTENSIONS) {
    const withExt = rawAbs + ext
    if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) {
      return toPosix(path.relative(repoRoot, withExt))
    }
  }
  if (fs.existsSync(rawAbs) && fs.statSync(rawAbs).isDirectory()) {
    for (const ext of RESOLVE_EXTENSIONS) {
      const idx = path.join(rawAbs, 'index' + ext)
      if (fs.existsSync(idx) && fs.statSync(idx).isFile()) {
        return toPosix(path.relative(repoRoot, idx))
      }
    }
  }
  // Even if file doesn't exist on disk yet, return normalized relative path so boundary rules still fire.
  return toPosix(path.relative(repoRoot, rawAbs))
}

function isPackageMatch(specifier, pkg) {
  return specifier === pkg || specifier.startsWith(`${pkg}/`)
}

function isProcessExpr(ts, node) {
  if (ts.isIdentifier(node) && node.text === 'process') return true
  if (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'process' &&
    ts.isIdentifier(node.expression) &&
    (node.expression.text === 'globalThis' || node.expression.text === 'global')
  ) {
    return true
  }
  return false
}

function isImportMetaExpr(ts, node) {
  return (
    ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.name.text === 'meta'
  )
}

function getStringLiteralValue(ts, node) {
  if (!node) return null
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text
  }
  return null
}

const FORBIDDEN_HARDCODED_PATTERNS = [
  'localhost:4000',
  'localhost:5173',
  '127.0.0.1:4000',
  '127.0.0.1:5173',
  '/tmp/balcao',
  'dev-secret',
]

function findCycles(nodes, edges) {
  let index = 0
  const indices = new Map()
  const lowlink = new Map()
  const stack = []
  const onStack = new Set()
  const cycleFiles = new Set()

  function strongConnect(v) {
    indices.set(v, index)
    lowlink.set(v, index)
    index++
    stack.push(v)
    onStack.add(v)

    const neighbors = edges.get(v) || []
    for (const w of neighbors) {
      if (!nodes.has(w)) continue
      if (!indices.has(w)) {
        strongConnect(w)
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)))
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)))
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = []
      while (true) {
        const w = stack.pop()
        onStack.delete(w)
        scc.push(w)
        if (w === v) break
      }
      if (scc.length > 1) {
        for (const f of scc) cycleFiles.add(f)
      } else if (scc.length === 1) {
        const self = scc[0]
        if ((edges.get(self) || []).includes(self)) {
          cycleFiles.add(self)
        }
      }
    }
  }

  for (const v of nodes) {
    if (!indices.has(v)) {
      strongConnect(v)
    }
  }

  return [...cycleFiles].sort()
}

export function checkArchitecture(repoRoot) {
  const ts = loadTypeScript(repoRoot)
  const apiSrcFiles = walkFiles(path.join(repoRoot, 'api', 'src'), repoRoot)
  const webAllFiles = walkFiles(path.join(repoRoot, 'web'), repoRoot)
  const allFiles = [...new Set([...apiSrcFiles, ...webAllFiles])].sort()

  const violations = []
  const seen = new Set()
  function addViolation(rule, file, detail) {
    const key = `${rule}|${file}|${detail}`
    if (seen.has(key)) return
    seen.add(key)
    violations.push({ rule, file, detail })
  }

  const apiNodes = new Set(apiSrcFiles)
  const apiEdges = new Map()
  const webSrcFiles = webAllFiles.filter((f) => f.startsWith('web/src/'))
  const webNodes = new Set(webSrcFiles)
  const webEdges = new Map()

  for (const relFile of allFiles) {
    const absFile = path.join(repoRoot, relFile)
    const content = fs.readFileSync(absFile, 'utf8')
    const scriptKind = relFile.endsWith('.tsx')
      ? ts.ScriptKind.TSX
      : relFile.endsWith('.jsx')
        ? ts.ScriptKind.JSX
        : relFile.endsWith('.js') || relFile.endsWith('.mjs') || relFile.endsWith('.cjs')
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS
    const sf = ts.createSourceFile(absFile, content, ts.ScriptTarget.Latest, true, scriptKind)

    const specifiers = []
    let usesProcessEnv = false
    let usesImportMetaEnv = false
    let hardcodedMatch = null

    function recordSpecifier(spec) {
      if (typeof spec === 'string' && spec.length > 0) {
        specifiers.push(spec)
      }
    }

    function visit(node) {
      // Static import / import type
      if (ts.isImportDeclaration(node)) {
        const spec = getStringLiteralValue(ts, node.moduleSpecifier)
        recordSpecifier(spec)
        if ((spec === 'process' || spec === 'node:process') && node.importClause?.namedBindings) {
          if (ts.isNamedImports(node.importClause.namedBindings)) {
            for (const el of node.importClause.namedBindings.elements) {
              const importedName = el.propertyName ? el.propertyName.text : el.name.text
              if (importedName === 'env') usesProcessEnv = true
            }
          }
        }
      }

      // Re-exports: export ... from 'x' / export type ... from 'x'
      if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
        recordSpecifier(getStringLiteralValue(ts, node.moduleSpecifier))
      }

      // import x = require('y')
      if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
        recordSpecifier(getStringLiteralValue(ts, node.moduleReference.expression))
      }

      // Inline type import: import('express').Request
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        recordSpecifier(getStringLiteralValue(ts, node.argument.literal))
      }

      // Dynamic import('x') and require('x')
      if (ts.isCallExpression(node) && node.arguments.length >= 1) {
        const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword
        const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require'
        if (isDynamicImport || isRequire) {
          recordSpecifier(getStringLiteralValue(ts, node.arguments[0]))
        }
      }

      // process.env / globalThis.process.env / import.meta.env
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'env') {
        if (isProcessExpr(ts, node.expression)) usesProcessEnv = true
        if (isImportMetaExpr(ts, node.expression)) usesImportMetaEnv = true
      }

      // process['env'] / import.meta['env']
      if (ts.isElementAccessExpression(node)) {
        const key = getStringLiteralValue(ts, node.argumentExpression)
        if (key === 'env') {
          if (isProcessExpr(ts, node.expression)) usesProcessEnv = true
          if (isImportMetaExpr(ts, node.expression)) usesImportMetaEnv = true
        }
      }

      // const { env } = process / const { env } = import.meta
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectBindingPattern(node.name)) {
        const destructuresEnv = node.name.elements.some((el) => {
          const prop = el.propertyName ? el.propertyName.getText(sf) : el.name.getText(sf)
          return prop === 'env'
        })
        if (destructuresEnv) {
          if (isProcessExpr(ts, node.initializer)) usesProcessEnv = true
          if (isImportMetaExpr(ts, node.initializer)) usesImportMetaEnv = true
        }
      }

      // Hardcoded literals for G12 (only AST string literals — ignores comments!)
      if (!hardcodedMatch && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
        const val = node.text
        for (const forbidden of FORBIDDEN_HARDCODED_PATTERNS) {
          if (val.includes(forbidden)) {
            hardcodedMatch = forbidden
            break
          }
        }
      }

      ts.forEachChild(node, visit)
    }

    visit(sf)

    const inApiSrc = relFile.startsWith('api/src/')
    const inApiHttp = relFile.startsWith('api/src/http/')
    const inApiServices = relFile.startsWith('api/src/services/')
    const inApiConfig = relFile.startsWith('api/src/config/')
    const inApiRepos = relFile.startsWith('api/src/repositories/')
    const inApiIntegrations = relFile.startsWith('api/src/integrations/')
    const inWeb = relFile.startsWith('web/')
    const inWebSrc = relFile.startsWith('web/src/')
    const inWebConfig = relFile.startsWith('web/src/config/')

    // G5
    if (inApiSrc && !inApiConfig && usesProcessEnv) {
      addViolation('G5', relFile, 'process.env fora de api/src/config/')
    }
    if (inWebSrc && !inWebConfig && usesImportMetaEnv) {
      addViolation('G5', relFile, 'import.meta.env fora de web/src/config/')
    }

    // G12
    if (((inApiSrc && !inApiConfig) || (inWebSrc && !inWebConfig)) && hardcodedMatch) {
      addViolation('G12', relFile, `valor fixo proibido fora de config/: ${hardcodedMatch}`)
    }

    // Import-based rules + cycle graphs
    for (const spec of specifiers) {
      const isRelative = spec.startsWith('.') || spec.startsWith('/')
      const resolved = isRelative ? resolveRelativeTarget(repoRoot, relFile, spec) : null

      // G4: api/src/http/ cannot import @prisma/client or api/src/repositories/
      if (inApiHttp) {
        if (isPackageMatch(spec, '@prisma/client')) {
          addViolation('G4', relFile, 'import proibido de @prisma/client em api/src/http/')
        } else if (resolved && resolved.startsWith('api/src/repositories/')) {
          addViolation('G4', relFile, `import proibido de repositório: ${resolved}`)
        }
      }

      // G6: api/src/services/ cannot import express, multer, or api/src/http/
      if (inApiServices) {
        if (
          isPackageMatch(spec, 'express') ||
          isPackageMatch(spec, 'multer') ||
          isPackageMatch(spec, '@types/express') ||
          isPackageMatch(spec, '@types/multer')
        ) {
          addViolation('G6', relFile, `import proibido em api/src/services/: ${spec}`)
        } else if (resolved && resolved.startsWith('api/src/http/')) {
          addViolation('G6', relFile, `import proibido de api/src/http/: ${resolved}`)
        }
      }

      // G7: openai only in api/src/integrations/
      if (isPackageMatch(spec, 'openai') && !inApiIntegrations) {
        addViolation('G7', relFile, 'import de openai fora de api/src/integrations/')
      }

      // G8: nothing in web/ imports from api/
      if (inWeb) {
        if (resolved && (resolved === 'api' || resolved.startsWith('api/'))) {
          addViolation('G8', relFile, `web/ importando arquivo de api/: ${resolved}`)
        }
      }

      // G11 (own rule #1): @prisma/client restricted to api/src/repositories/ (excluding http/ which is G4),
      // and api/src/http/ cannot import api/src/integrations/ directly
      if (inApiSrc && !inApiRepos && !inApiHttp && isPackageMatch(spec, '@prisma/client')) {
        addViolation('G11', relFile, '@prisma/client fora de api/src/repositories/')
      }
      if (inApiHttp && resolved && resolved.startsWith('api/src/integrations/')) {
        addViolation('G11', relFile, `api/src/http/ importando api/src/integrations/ diretamente: ${resolved}`)
      }

      // G9 graphs
      if (inApiSrc && resolved && apiNodes.has(resolved)) {
        if (!apiEdges.has(relFile)) apiEdges.set(relFile, [])
        apiEdges.get(relFile).push(resolved)
      }
      if (inWebSrc && resolved && webNodes.has(resolved)) {
        if (!webEdges.has(relFile)) webEdges.set(relFile, [])
        webEdges.get(relFile).push(resolved)
      }
    }
  }

  for (const f of findCycles(apiNodes, apiEdges)) {
    addViolation('G9', f, 'import circular em api/src/')
  }
  for (const f of findCycles(webNodes, webEdges)) {
    addViolation('G9', f, 'import circular em web/src/')
  }

  return violations
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
  const violations = checkArchitecture(repoRoot)
  for (const v of violations) {
    console.log(`${v.rule} ${v.file} — ${v.detail}`)
  }
  process.exit(violations.length > 0 ? 1 : 0)
}
