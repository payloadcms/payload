import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(dirname, '../../..')

const firstPartySharpManifests = [
  'package.json',
  'packages/transformer-sharp/package.json',
  'templates/ecommerce/package.json',
  'test/package.json',
] as const

describe('sharp version alignment', () => {
  it('should pin the same exact sharp version in every first-party manifest', () => {
    const versions = firstPartySharpManifests.map((relativePath) => ({
      relativePath,
      version: readSharpPin({ relativePath }),
    }))

    const expected = versions[0]?.version
    expect(expected).toMatch(/^\d+\.\d+\.\d+$/)

    for (const { relativePath, version } of versions) {
      expect(version, relativePath).toBe(expected)
    }
  })

  it('should pin a sharp version that the template Next.js release also accepts', () => {
    const pinnedSharp = readSharpPin({
      relativePath: 'packages/transformer-sharp/package.json',
    })
    const nextRange = readNextSharpRange()

    expect(
      satisfiesSharpRange({ range: nextRange, version: pinnedSharp }),
      `transformer-sharp pins sharp@${pinnedSharp}, but Next.js accepts ${nextRange}`,
    ).toBe(true)
  })

  it('should resolve the same installed sharp for transformer-sharp and Next.js', () => {
    const transformerSharp = readInstalledPackageVersion({
      fromDir: path.join(repoRoot, 'packages/transformer-sharp'),
      name: 'sharp',
    })
    const nextSharp = readInstalledPackageVersion({
      fromDir: path.dirname(resolveNextPackageJson()),
      name: 'sharp',
    })

    expect(transformerSharp).toBe(nextSharp)
  })
})

type PackageManifest = {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  name?: string
  optionalDependencies?: Record<string, string>
  version?: string
}

function readJson({ filePath }: { filePath: string }): PackageManifest {
  return JSON.parse(readFileSync(filePath, 'utf8')) as PackageManifest
}

function readSharpPin({ relativePath }: { relativePath: string }): string {
  const pkg = readJson({ filePath: path.join(repoRoot, relativePath) })
  const version = pkg.dependencies?.sharp ?? pkg.devDependencies?.sharp

  if (!version) {
    throw new Error(`Could not read sharp from ${relativePath}`)
  }

  return version
}

function resolveNextPackageJson(): string {
  const require = createRequire(path.join(repoRoot, 'templates/blank/package.json'))
  return require.resolve('next/package.json')
}

function readNextSharpRange(): string {
  const nextPkg = readJson({ filePath: resolveNextPackageJson() })
  const range = nextPkg.optionalDependencies?.sharp

  if (!range) {
    throw new Error('Could not read sharp from next optionalDependencies')
  }

  return range
}

function readInstalledPackageVersion({ fromDir, name }: { fromDir: string; name: string }): string {
  // sharp 0.35+ no longer exports ./package.json, so resolve the entry and walk up.
  const require = createRequire(path.join(fromDir, 'package.json'))
  let dir = path.dirname(require.resolve(name))

  for (;;) {
    const pkgPath = path.join(dir, 'package.json')
    try {
      const pkg = readJson({ filePath: pkgPath })
      if (pkg.name === name && typeof pkg.version === 'string') {
        return pkg.version
      }
    } catch {
      // keep walking up
    }

    const parent = path.dirname(dir)
    if (parent === dir) {
      break
    }
    dir = parent
  }

  throw new Error(`Could not find installed ${name} from ${fromDir}`)
}

function satisfiesSharpRange({ range, version }: { range: string; version: string }): boolean {
  if (range === version) {
    return true
  }

  const caret = range.match(/^\^(\d+)\.(\d+)\.(\d+)$/)
  const parsed = version.match(/^(\d+)\.(\d+)\.(\d+)$/)

  if (!caret || !parsed) {
    throw new Error(`Unsupported sharp range "${range}" or version "${version}"`)
  }

  const rangeMajor = Number(caret[1])
  const rangeMinor = Number(caret[2])
  const rangePatch = Number(caret[3])
  const versionMajor = Number(parsed[1])
  const versionMinor = Number(parsed[2])
  const versionPatch = Number(parsed[3])

  // Match npm caret semantics, including the 0.x case Next uses for sharp:
  // ^1.2.3 => >=1.2.3 <2.0.0, ^0.35.6 => >=0.35.6 <0.36.0, ^0.0.3 => >=0.0.3 <0.0.4
  if (rangeMajor > 0) {
    return (
      versionMajor === rangeMajor &&
      (versionMinor > rangeMinor || (versionMinor === rangeMinor && versionPatch >= rangePatch))
    )
  }

  if (rangeMinor > 0) {
    return versionMajor === 0 && versionMinor === rangeMinor && versionPatch >= rangePatch
  }

  return versionMajor === 0 && versionMinor === 0 && versionPatch === rangePatch
}
