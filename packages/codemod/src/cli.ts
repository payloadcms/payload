import type { Project } from 'ts-morph'

/* eslint-disable no-console */
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import type { TransformRunResult } from './runner.js'
import type { Transform } from './types.js'

import { renderHelp } from './cli.help.js'
import { parseFlags } from './cli.parseFlags.js'
import { optInTransforms, transforms as registry } from './registry.js'
import { runTransforms } from './runner.js'
import { runDispatch } from './upgrade/dispatch.js'
import { runUpgrade } from './upgrade/index.js'
import { prepareUpgrade } from './upgrade/prepare.js'
import { renderUpgradePrompt } from './upgrade/prompt.js'
import { resolveSelfCommand } from './upgrade/selfCommand.js'
import { loadPackageJsons, serializePackageJson } from './utils/packageJson.js'
import { loadProject } from './utils/project.js'

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const flags = parseFlags(argv)

  // Checked first so `--help` on any command prints usage instead of running it.
  if (flags.help) {
    console.log(renderHelp({ command: resolveSelfCommand() }))
    return
  }

  if (flags.command === 'upgrade') {
    if (flags.upgrade === 'prompt') {
      try {
        const plan = await prepareUpgrade({
          path: flags.path,
          tag: flags.tag,
          ...(flags.packageManager ? { packageManager: flags.packageManager } : {}),
        })
        if (plan) {
          console.log(
            renderUpgradePrompt({
              command: resolveSelfCommand(),
              currentVersion: plan.project.currentVersion,
              hasNext: plan.project.dependencies.some(
                ({ name }) => name === 'next' || name === '@payloadcms/next',
              ),
              kind: plan.kind,
              packageManager: flags.packageManager,
              targetVersion: plan.targetVersion,
              ...(flags.yes ? { yes: true } : {}),
            }),
          )
        }
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error))
        process.exitCode = 1
      }
      return
    }

    if (flags.upgrade === 'run') {
      const { failed } = await runUpgrade({
        flags: {
          dry: flags.dry,
          force: flags.force,
          packageManager: flags.packageManager,
          tag: flags.tag,
          ...(flags.yes ? { yes: true } : {}),
        },
        path: flags.path,
      })
      if (failed) {
        process.exitCode = 1
      }
      return
    }

    const { failed } = await runDispatch({
      agentFlag: flags.agent,
      path: flags.path,
      upgradeFlags: {
        dry: flags.dry,
        force: flags.force,
        packageManager: flags.packageManager,
        tag: flags.tag,
        ...(flags.yes ? { yes: true } : {}),
      },
    })
    if (failed) {
      process.exitCode = 1
    }
    return
  }

  if (flags.list) {
    printList()
    return
  }

  const selected = selectTransforms(
    flags.transform ? [...registry, ...optInTransforms] : registry,
    flags.transform,
  )
  if (selected.length === 0) {
    console.error(`No transforms matched${flags.transform ? ` "${flags.transform}"` : ''}.`)
    process.exitCode = 1
    return
  }

  const project = loadProject(resolve(flags.path))
  const snapshot = snapshotProject(project)

  const packageJsons = loadPackageJsons(resolve(flags.path))

  const { failed, results } = await runTransforms({
    // Shares the same `data` reference, so transform mutations are visible
    // below for change detection (do not clone here).
    packageJsons: packageJsons.map(({ data, path }) => ({ data, path })),
    project,
    transforms: selected,
  })

  const changed = project
    .getSourceFiles()
    .filter((file) => snapshot.get(file.getFilePath()) !== file.getFullText())

  const changedPackageJsons = packageJsons.filter(
    (pkg) => serializePackageJson(pkg.data, pkg.originalText) !== pkg.originalText,
  )

  if (flags.print) {
    if (changed.length === 0 && changedPackageJsons.length === 0) {
      console.log('(no files changed)')
    } else {
      for (const file of changed) {
        console.log(`// ${file.getFilePath()}`)
        console.log(file.getFullText())
      }
      for (const pkg of changedPackageJsons) {
        console.log(`// ${pkg.path}`)
        console.log(serializePackageJson(pkg.data, pkg.originalText))
      }
    }
  } else if (!flags.dry) {
    await Promise.all(changed.map((file) => file.save()))
    for (const pkg of changedPackageJsons) {
      writeFileSync(pkg.path, serializePackageJson(pkg.data, pkg.originalText))
    }
  }

  printSummary(results)

  if (failed) {
    process.exitCode = 1
  }
}

function selectTransforms(available: Transform[], name: string | undefined): Transform[] {
  if (!name) {
    return available
  }
  return available.filter((t) => t.name === name)
}

function printList(): void {
  const available = [...registry, ...optInTransforms]
  if (available.length === 0) {
    console.log('No transforms registered.')
    return
  }
  for (const t of available) {
    console.log(`${t.name}  ${t.description}`)
  }
}

function snapshotProject(project: Project): Map<string, string> {
  return new Map(project.getSourceFiles().map((file) => [file.getFilePath(), file.getFullText()]))
}

function printSummary(results: TransformRunResult[]): void {
  console.log('')
  console.log('Codemod summary:')
  for (const r of results) {
    if (r.error) {
      console.log(`  [FAIL] ${r.name} — ${r.error.message}`)
      continue
    }
    console.log(`  [ok] ${r.name} — ${r.filesChanged.length} file(s) changed`)
    for (const note of r.notes ?? []) {
      console.log(`      note: ${note}`)
    }
  }
}
