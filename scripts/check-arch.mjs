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
const JS_TO_TS_EXT_MAP = {
  '.js': ['.ts', '.tsx', '.d.ts', '.js', '.jsx'],
  '.jsx': ['.tsx', '.ts', '.jsx', '.js'],
  '.mjs': ['.mts', '.mjs'],
  '.cjs': ['.cts', '.cjs'],
}
const SKIPPED_BUILD_DIRS = new Set(['dist', 'api/dist', 'web/dist'])

function toPosix(filePath) {
  return filePath.split(path.sep).join('/')
}

function walkFiles(rootDir, baseDir, out = []) {
  if (!fs.existsSync(rootDir)) return out
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    const full = path.join(rootDir, entry.name)
    const rel = toPosix(path.relative(baseDir, full))
    if (entry.isDirectory()) {
      if (SKIPPED_BUILD_DIRS.has(rel)) continue
      walkFiles(full, baseDir, out)
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      out.push(rel)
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

  // TypeScript ESM-style specifiers: './foo.js' -> './foo.ts' / './foo.tsx'
  const specExt = path.extname(rawAbs)
  if (specExt && JS_TO_TS_EXT_MAP[specExt]) {
    const stem = rawAbs.slice(0, -specExt.length)
    for (const candidateExt of JS_TO_TS_EXT_MAP[specExt]) {
      const candidate = stem + candidateExt
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return toPosix(path.relative(repoRoot, candidate))
      }
    }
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

function isProcessModule(spec) {
  return spec === 'process' || spec === 'node:process'
}

function getStringLiteralValue(ts, node) {
  if (!node) return null
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text
  }
  return null
}

function isRequireProcessCall(ts, node) {
  if (!ts.isCallExpression(node) || node.arguments.length < 1) return false
  const isReq = ts.isIdentifier(node.expression) && node.expression.text === 'require'
  const isDynImport = node.expression.kind === ts.SyntaxKind.ImportKeyword
  if (!isReq && !isDynImport) return false
  const arg = getStringLiteralValue(ts, node.arguments[0])
  return Boolean(arg && isProcessModule(arg))
}

function isImportMetaExpr(ts, node) {
  return (
    ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.name.text === 'meta'
  )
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

function collectBindingNames(ts, bindingName, out = []) {
  if (ts.isIdentifier(bindingName)) {
    out.push(bindingName.text)
  } else if (ts.isObjectBindingPattern(bindingName) || ts.isArrayBindingPattern(bindingName)) {
    for (const el of bindingName.elements) {
      if (ts.isBindingElement(el)) {
        collectBindingNames(ts, el.name, out)
      }
    }
  }
  return out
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

    // Lexical scope stack mapping identifier name -> 'process' | 'importMeta' | 'other'
    const scopeStack = [new Map([['process', 'process']])]

    function lookupBinding(name) {
      for (let i = scopeStack.length - 1; i >= 0; i--) {
        if (scopeStack[i].has(name)) {
          return scopeStack[i].get(name)
        }
      }
      return null
    }

    function setBinding(name, kind) {
      scopeStack[scopeStack.length - 1].set(name, kind)
    }

    function isProcessReference(node) {
      if (ts.isParenthesizedExpression(node)) return isProcessReference(node.expression)
      if (ts.isAwaitExpression(node)) return isProcessReference(node.expression)
      if (ts.isIdentifier(node)) {
        return lookupBinding(node.text) === 'process'
      }
      if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === 'process' &&
        ts.isIdentifier(node.expression) &&
        (node.expression.text === 'globalThis' || node.expression.text === 'global')
      ) {
        return true
      }
      if (isRequireProcessCall(ts, node)) {
        return true
      }
      return false
    }

    function isImportMetaReference(node) {
      if (isImportMetaExpr(ts, node)) return true
      if (ts.isIdentifier(node)) {
        return lookupBinding(node.text) === 'importMeta'
      }
      return false
    }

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
        if (spec && isProcessModule(spec) && node.importClause) {
          if (node.importClause.name) {
            setBinding(node.importClause.name.text, 'process')
          }
          const bindings = node.importClause.namedBindings
          if (bindings) {
            if (ts.isNamespaceImport(bindings)) {
              setBinding(bindings.name.text, 'process')
            } else if (ts.isNamedImports(bindings)) {
              for (const el of bindings.elements) {
                const importedName = el.propertyName ? el.propertyName.text : el.name.text
                if (importedName === 'env') usesProcessEnv = true
              }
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
        const spec = getStringLiteralValue(ts, node.moduleReference.expression)
        recordSpecifier(spec)
        if (spec && isProcessModule(spec)) {
          setBinding(node.name.text, 'process')
        }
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

      // Track variable declarations (aliases, shadowing, destructuring)
      if (ts.isVariableDeclaration(node)) {
        if (ts.isIdentifier(node.name)) {
          if (node.initializer && isProcessReference(node.initializer)) {
            setBinding(node.name.text, 'process')
          } else if (node.initializer && isImportMetaReference(node.initializer)) {
            setBinding(node.name.text, 'importMeta')
          } else {
            setBinding(node.name.text, 'other')
          }
        } else if (ts.isObjectBindingPattern(node.name)) {
          if (node.initializer) {
            const destructuresEnv = node.name.elements.some((el) => {
              const prop = el.propertyName ? el.propertyName.getText(sf) : el.name.getText(sf)
              return prop === 'env'
            })
            if (destructuresEnv) {
              if (isProcessReference(node.initializer)) usesProcessEnv = true
              if (isImportMetaReference(node.initializer)) usesImportMetaEnv = true
            }
          }
          for (const localName of collectBindingNames(ts, node.name)) {
            setBinding(localName, 'other')
          }
        } else {
          for (const localName of collectBindingNames(ts, node.name)) {
            setBinding(localName, 'other')
          }
        }
      }

      // Property access: process.env / runtime.env / globalThis.process.env / import.meta.env
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'env') {
        if (isProcessReference(node.expression)) usesProcessEnv = true
        if (isImportMetaReference(node.expression)) usesImportMetaEnv = true
      }

      // Element access: process['env'] / runtime['env'] / import.meta['env']
      if (ts.isElementAccessExpression(node)) {
        const key = getStringLiteralValue(ts, node.argumentExpression)
        if (key === 'env') {
          if (isProcessReference(node.expression)) usesProcessEnv = true
          if (isImportMetaReference(node.expression)) usesImportMetaEnv = true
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

      // Manage lexical scope for functions / blocks / catch clauses
      const isScopeNode =
        ts.isFunctionLike(node) || ts.isBlock(node) || ts.isCatchClause(node) || ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)

      if (isScopeNode) {
        scopeStack.push(new Map())
        if (ts.isFunctionLike(node)) {
          for (const param of node.parameters) {
            for (const localName of collectBindingNames(ts, param.name)) {
              setBinding(localName, 'other')
            }
          }
        }
        if (ts.isCatchClause(node) && node.variableDeclaration) {
          for (const localName of collectBindingNames(ts, node.variableDeclaration.name)) {
            setBinding(localName, 'other')
          }
        }
        ts.forEachChild(node, visit)
        scopeStack.pop()
        return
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
