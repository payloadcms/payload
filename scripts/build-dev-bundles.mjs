// Run in a package after building its normal distribution. The development
// entries are additive: production builds still see the original split chunks.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import ts from 'typescript'

const require = createRequire(path.resolve('package.json'))
const esbuild = require('esbuild')
const { name, publishConfig } = require('./package.json')
const client = process.argv[2] ?? '.'
const publicEntry = name + client.slice(1)
const outdir = path.resolve('dist/dev')
const clientEntry = path.resolve(publishConfig.exports[client].import)
const options = {
  bundle: true,
  format: 'esm',
  minify: true,
  logOverride: { 'ignored-bare-import': 'silent' },
  outdir,
  packages: 'external',
  target: 'es2022',
  // Never resolve workspace aliases to source in a published bundle.
  tsconfigRaw: {},
}

// Fold the package's own split chunks into one module. Keep imports in the
// client entry so React, Lexical, contexts and the toast bus all come from the
// consumer's module graph. Only the package's implementation travels as an asset.
const result = await esbuild.build({
  ...options,
  define: { 'process.env.NEXT_PUBLIC_ENABLE_ROUTER_CACHE_REFRESH': '__routerCacheRefresh' },
  entryPoints: [clientEntry],
  external: ['*.css'],
  platform: 'browser',
  write: false,
})
const source = result.outputFiles[0].text
const file = ts.createSourceFile(
  'client.js',
  source,
  ts.ScriptTarget.Latest,
  false,
  ts.ScriptKind.JS,
)
const imports = []
const modules = new Map()
const bindings = []
const exports = []
const body = []
let cursor = 0
for (const statement of file.statements) {
  if (ts.isImportDeclaration(statement)) {
    const specifier = statement.moduleSpecifier.text
    const clause = statement.importClause
    if (!clause) {
      const asset = path.resolve(path.dirname(clientEntry), specifier)
      const target = specifier.startsWith('.')
        ? path.relative(outdir, asset).split(path.sep).join('/')
        : specifier
      imports.push(`import "${target}";`)
    } else {
      // There are thousands of repeated imports of React hooks. Pass each
      // module once and unpack the bindings inside the static implementation.
      if (!modules.has(specifier)) {
        const id = modules.size
        modules.set(specifier, id)
        imports.push(`import * as dependency${id} from "${specifier}";`)
      }
      const ref = `__dependencies[${modules.get(specifier)}]`
      if (clause.name) bindings.push(`${clause.name.text}=${ref}.default`)
      if (clause.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          bindings.push(`${clause.namedBindings.name.text}=${ref}`)
        } else {
          for (const { name, propertyName } of clause.namedBindings.elements) {
            bindings.push(`${name.text}=${ref}.${(propertyName ?? name).text}`)
          }
        }
      }
    }
  } else if (ts.isExportDeclaration(statement)) {
    if (
      statement.moduleSpecifier ||
      !statement.exportClause ||
      !ts.isNamedExports(statement.exportClause)
    ) {
      throw new Error('Expected a bundled entry with named exports')
    }
    for (const { name, propertyName } of statement.exportClause.elements) {
      exports.push({ local: (propertyName ?? name).text, name: name.text })
    }
  } else {
    continue
  }
  body.push(source.slice(cursor, statement.getStart(file)))
  cursor = statement.end
}
body.push(source.slice(cursor))
if (!exports.length) throw new Error('Missing client exports')

// A dynamic import here makes *every* importer async. Turbopack then sees a
// Promise instead of the component exports and full-reloads custom components
// on edit. Keep both entry points synchronous, including during Fast Refresh.
const implementation = `"use strict";
module.exports = function initialize(__dependencies, __routerCacheRefresh) {
const ${bindings.join(',')};
${body.join('')}
return [${exports.map(({ local }) => local).join(',')}]
}
//# sourceURL=${name}/dist/dev/runtime.cjs
`

// Resolve dependencies statically in Next. Compile only our own immutable
// package code in the browser. No configuration or application input is ever
// interpolated into the function body. Next dev already requires unsafe-eval.
// Node loads the same file through its normal CommonJS loader.
const entry = `"use client";
${[...new Set(imports)].join('\n')}
import implementation from './runtime.cjs' with { turbopackModuleType: 'text' };
const runtime = {};
if (typeof window === 'undefined') {
  runtime.exports = process.getBuiltinModule('node:module').createRequire(import.meta.url)('./runtime.cjs')
} else {
  new Function('module', implementation)(runtime)
}
export const [${exports.map(({ name }) => name).join(',')}] = runtime.exports(
  [${Array.from(modules.values(), (id) => 'dependency' + id).join(',')}], process.env.NEXT_PUBLIC_ENABLE_ROUTER_CACHE_REFRESH
)
`

fs.mkdirSync(outdir, { recursive: true })

// Catch invalid bindings or collisions during publication, before Next loads the files.
for (const [filename, contents] of [
  ['runtime.cjs', implementation],
  ['client.js', entry],
]) {
  await esbuild.transform(contents, { sourcefile: filename })
  fs.writeFileSync(path.join(outdir, filename), contents)
}

// Server components use relative imports of the client barrel. Those bypass
// Turbopack's package alias and would initialize a second copy of React contexts.
// The public export resolves to that same barrel outside Turbopack development.
for (const filename of fs.globSync('dist/**/*.js')) {
  const code = fs.readFileSync(filename, 'utf8')
  if (!code.includes('exports/client/index.js')) continue

  const relative = path.relative(path.dirname(filename), clientEntry).split(path.sep).join('/')
  const updated = code
    .replaceAll(`from '${relative}'`, `from '${publicEntry}'`)
    .replaceAll(`from "${relative}"`, `from "${publicEntry}"`)
  if (code !== updated) fs.writeFileSync(filename, updated)
}
