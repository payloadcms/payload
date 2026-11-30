import { spawn } from 'child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { DevServerResult } from './nextDevServer.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const READY_SENTINEL = 'Listening on'

/**
 * Boot a real production TanStack Start server.
 * Runs `vite build` to produce the `dist/app-tanstack` output,
 * then serves it with `srvx` — TanStack's recommended Node host,
 * which serves the built `{ fetch }` handler and the static client assets in one process.
 *
 * `vite preview` cannot be used here — it only serves the static client build,
 * but this app has no `index.html`; all HTML is streamed by the server handler.
 *
 * The build bundles Payload's own code but leaves its packages external, and Node can't reach them walking up from `dist/`.
 * Before serving we link them onto the output's resolution chain — direct deps from `test/node_modules`, transitive deps from pnpm's flat virtual store.
 */
export async function startTanstackProdServer({
  port,
  testSuiteArg,
}: {
  port: number
  testSuiteArg: string
}): Promise<DevServerResult> {
  const adminRoute = '/admin'

  const testDir = path.resolve(__dirname, '../..')
  const repoRoot = path.resolve(testDir, '..')
  const viteBin = path.resolve(testDir, 'node_modules/.bin/vite')
  const configPath = path.resolve(testDir, 'vite.tanstack.prod.config.ts')

  const outDir = path.resolve(repoRoot, 'dist/app-tanstack')
  const clientDir = path.resolve(outDir, 'client')
  const serverEntry = path.resolve(outDir, 'server/server.js')

  const buildEnv = {
    ...process.env,
    NODE_ENV: 'production' as const,
    PAYLOAD_CORE_DEV: 'true',
    PAYLOAD_TEST_SUITE: testSuiteArg,
    ROOT_DIR: testDir,
  }

  await new Promise<void>((resolve, reject) => {
    const build = spawn(viteBin, ['build', '--configLoader', 'runner', '--config', configPath], {
      cwd: testDir,
      env: buildEnv,
      stdio: 'inherit',
    })

    build.on('error', reject)
    build.on('exit', (code) => {
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(`vite build exited with code ${code}`))
      }
    })
  })

  // The build bundles Payload's own code but leaves its packages external, and
  // Node can't reach them walking up from `dist/`. They live in two places:
  // direct deps (`payload`, `@payloadcms/*`) at the top level of `test/node_modules`,
  // transitive deps (`pino`, `mongodb`, …) only in pnpm's flat virtual store.
  // Link both onto the output's resolution chain so every external resolves:
  // `server/node_modules` covers direct deps, `node_modules` (a level up) the store.
  const testNodeModules = path.resolve(testDir, 'node_modules')
  const pnpmVirtualStore = path.resolve(testNodeModules, '.pnpm/node_modules')
  const nodeModulesLinks: [string, string][] = [
    [testNodeModules, path.resolve(outDir, 'server/node_modules')],
    [pnpmVirtualStore, path.resolve(outDir, 'node_modules')],
  ]
  for (const [target, linkPath] of nodeModulesLinks) {
    if (fs.existsSync(target)) {
      fs.rmSync(linkPath, { force: true, recursive: true })
      fs.symlinkSync(target, linkPath, 'junction')
    }
  }

  const srvxBin = resolveSrvxBin({ repoRoot, testNodeModules })

  return new Promise<DevServerResult>((resolve, reject) => {
    const server = spawn(
      process.execPath,
      [srvxBin, '--prod', '--port', String(port), '-s', clientDir, serverEntry],
      {
        cwd: repoRoot,
        env: { ...buildEnv, PORT: String(port) },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    )

    let resolved = false

    server.stdout?.on('data', (data: Buffer) => {
      const output = data.toString()
      process.stdout.write(output)
      if (!resolved && output.includes(READY_SENTINEL)) {
        resolved = true
        resolve({ adminRoute, port, rootDir: testDir })
      }
    })

    server.stderr?.on('data', (data: Buffer) => {
      process.stderr.write(data.toString())
    })

    server.on('error', (err) => {
      if (!resolved) {
        reject(err)
      }
    })

    server.on('exit', (code) => {
      if (!resolved) {
        reject(new Error(`srvx exited with code ${code}`))
      }
    })

    process.on('SIGINT', () => server.kill('SIGINT'))
    process.on('SIGTERM', () => server.kill('SIGTERM'))
  })
}

/**
 * Serve with the srvx that `test/package.json` pins, which must match the blank-tanstack template,
 * so the prod e2e runs the same server real apps get from `pnpm start`. Never pick it up from
 * pnpm's virtual-store hoist: that copy is whichever version some other package pulls in, and it
 * changes (or disappears) as the dependency graph does.
 */
function resolveSrvxBin({
  repoRoot,
  testNodeModules,
}: {
  repoRoot: string
  testNodeModules: string
}): string {
  const srvxDir = path.resolve(testNodeModules, 'srvx')
  const srvxPackageJSONPath = path.resolve(srvxDir, 'package.json')
  if (!fs.existsSync(srvxPackageJSONPath)) {
    throw new Error(
      `srvx is not installed in ${testNodeModules}. It's a devDependency of test/package.json, reinstall test/ dependencies.`,
    )
  }

  const readJSON = (filePath: string) => JSON.parse(fs.readFileSync(filePath, 'utf8'))
  const installedVersion: string = readJSON(srvxPackageJSONPath).version
  const templateVersion: string | undefined = readJSON(
    path.resolve(repoRoot, 'templates/blank-tanstack/package.json'),
  ).dependencies?.srvx

  if (installedVersion !== templateVersion) {
    throw new Error(
      `test/ has srvx ${installedVersion} but templates/blank-tanstack pins ${templateVersion}. Pin the same version in both package.json files.`,
    )
  }

  return path.resolve(srvxDir, 'bin/srvx.mjs')
}
