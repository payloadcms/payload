// Run after build:swc: node --test packages/tanstack-start/test/workaround-filters.mjs
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { build } from 'vite'

import { clientModuleResolution } from '../dist/withPayload/workarounds/clientModuleResolution.js'
import { payloadDevTransforms } from '../dist/withPayload/workarounds/devTransforms.js'
import { reactDomServerInRsc } from '../dist/withPayload/workarounds/reactDomServerInRsc.js'
import { ssrStripDistStyleImports } from '../dist/withPayload/workarounds/stripDistStyleImports.js'
import { stubPrettierInClient } from '../dist/withPayload/workarounds/stubPrettierInClient.js'
import { wrapCjsForClient } from '../dist/withPayload/workarounds/wrapCjsForClient.js'

const modules = new Map([
  ['@payloadcms/next/rsc', ['\0payload:server-stub:@payloadcms/next/rsc', '']],
  ['@payloadcms/plugin-example/client', ['\0plugin-client.js', '']],
  ['@payloadcms/storage-example/client', ['\0storage-client.js', '']],
  ['payload', ['\0payload.js', '']],
  ['prettier', ['\0payload:prettier-client-stub', '']],
  ['react-dom/server.edge', ['\0payload:react-dom-server-rsc', '']],
  ['./style.SCSS', ['\0ssr-empty-style', '']],
  [
    './dependency.js',
    ['\0/node_modules/example/dist/index.js?v=1', "import './style.SCSS'\nimport './lower.scss'"],
  ],
  ['./lower.scss', ['\0lower-style', '']],
  ['./common.cjs', ['\0/node_modules/example/index.cjs?v=1', 'module.exports = 1']],
  ['./optimized.cjs', ['\0/node_modules/.vite/example.cjs', 'module.exports = process.cwd()']],
  ['./cwd.js', ['\0cwd.js', 'globalThis.cwd = process.cwd()']],
  ['./unrelated.js', ['\0unrelated.js', 'globalThis.unrelated = 1']],
])

test('Vite build dispatches all eleven filtered hooks only for matching inputs', async (t) => {
  const plugins = [
    clientModuleResolution(),
    stubPrettierInClient(),
    reactDomServerInRsc(),
    ssrStripDistStyleImports(),
    wrapCjsForClient(),
    payloadDevTransforms(),
  ]
  const hookNames = ['resolveId', 'load', 'transform']
  const expected = [
    [
      'resolveId',
      [
        '@payloadcms/next/rsc',
        '@payloadcms/plugin-example/client',
        '@payloadcms/storage-example/client',
        'payload',
      ],
    ],
    ['load', ['\0payload:server-stub:@payloadcms/next/rsc']],
    ['resolveId', ['prettier']],
    ['load', ['\0payload:prettier-client-stub']],
    ['resolveId', ['react-dom/server.edge']],
    ['load', ['\0payload:react-dom-server-rsc']],
    ['resolveId', ['./style.SCSS', './lower.scss']],
    ['load', ['\0ssr-empty-style']],
    ['transform', ['\0/node_modules/example/dist/index.js?v=1']],
    ['transform', ['\0/node_modules/example/index.cjs?v=1']],
    ['transform', ['\0cwd.js']],
  ]

  async function collectCalls({ filtered }) {
    const calls = []
    const probes = plugins.map((plugin) => {
      const probe = { name: plugin.name, enforce: 'pre' }
      for (const name of hookNames) {
        const hook = plugin[name]
        if (!hook) continue

        const inputs = []
        calls.push({ name, inputs })
        // The fixture supplies every module. Record native dispatch without running
        // the workaround or letting one plugin's resolution hide another probe.
        const handler = (...args) => {
          inputs.push(args[name === 'transform' ? 1 : 0])
        }
        probe[name] = filtered ? { filter: hook.filter, handler } : handler
      }
      return probe
    })

    const sources = new Map(modules.values())
    const imports = [...modules.keys()]
      .filter((id) => id !== './lower.scss')
      .map((id) => 'import ' + JSON.stringify(id))
    sources.set('\0entry.js', imports.join('\n'))
    await build({
      configFile: false,
      logLevel: 'silent',
      plugins: [
        ...probes,
        {
          name: 'workaround-filter-fixture',
          enforce: 'pre',
          resolveId(id) {
            if (id === 'fixture-entry') return '\0entry.js'
            return modules.get(id)?.[0]
          },
          load(id) {
            return sources.get(id)
          },
        },
      ],
      build: {
        minify: false,
        write: false,
        rolldownOptions: { input: 'fixture-entry' },
      },
    })
    return calls
  }

  const before = await collectCalls({ filtered: false })
  const after = await collectCalls({ filtered: true })
  assert.deepEqual(
    after.map(({ name, inputs }) => [name, [...new Set(inputs)].sort()]),
    expected.map(([name, inputs]) => [name, inputs.toSorted()]),
  )
  const count = (calls) => calls.reduce((total, { inputs }) => total + inputs.length, 0)
  assert.ok(count(after) < count(before))
  t.diagnostic(
    'Fixture hook invocations with filters omitted vs enabled: ' +
      count(before) +
      ' -> ' +
      count(after),
  )
})

test('client module resolution keeps normal resolution and the workspace source fallback', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'payload-client-resolution-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'src', 'exports')
  await mkdir(source, { recursive: true })
  const entry = join(source, 'client.ts')
  await writeFile(entry, 'export const fixture = true')
  const hook = clientModuleResolution().resolveId
  const resolveId = typeof hook === 'function' ? hook : hook.handler
  const id = '@payloadcms/plugin-example/client'
  const importer = '/project/app.ts'
  const regular = { id: '/project/node_modules/example/dist/exports/client.js' }

  assert.equal(await resolveId.call({ resolve: () => regular }, id, importer), regular)

  const attempted = []
  const context = {
    resolve(specifier, from, options) {
      assert.equal(from, importer)
      assert.equal(options.skipSelf, true)
      attempted.push(specifier)
      return specifier === '@payloadcms/plugin-example' ? { id: join(root, 'index.ts') } : null
    },
  }
  assert.equal(await resolveId.call(context, id, importer), entry)
  assert.deepEqual(attempted, [id, '@payloadcms/plugin-example'])
  assert.equal(await resolveId.call(context, './client', importer), undefined)
  assert.equal(await resolveId.call(context, id, importer, { ssr: true }), undefined)
  assert.deepEqual(attempted, [id, '@payloadcms/plugin-example'])
})
