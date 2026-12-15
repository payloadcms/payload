#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { verifyCandidateManifest } from './prepare-demo.mjs'

const { values } = parseArgs({
  options: {
    before: { type: 'string' },
    'before-description': { type: 'string' },
    description: { type: 'string' },
    manifest: { type: 'string' },
    pr: { type: 'string' },
    title: { type: 'string' },
  },
})

if (
  !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(values.pr ?? '') ||
  !values.manifest ||
  !values.title ||
  !values.description ||
  Boolean(values.before) !== Boolean(values['before-description'])
) {
  throw new Error(
    'Expected --pr URL --title TEXT --manifest PATH --description TEXT [--before PATH --before-description TEXT]',
  )
}

// Job directories can contain identically named videos. Stage only the verified bytes.
const directory = await mkdtemp(path.join(tmpdir(), 'pr-demo-'))
const args = ['pr-artifact', 'publish', values.pr, '--name', 'pr-demo', '--body-file', 'report.md']
const sections = [`# ${values.title}`]
try {
  if (values.before) {
    await addVideo({
      manifest: values.before,
      label: 'Before',
      description: values['before-description'],
    })
  }
  const commit = await addVideo({
    manifest: values.manifest,
    label: values.before ? 'After' : 'Demo',
    description: values.description,
  })
  await writeFile(path.join(directory, 'report.md'), sections.join('\n\n') + '\n')
  execFileSync('gh', [...args, '--commit', commit], { cwd: directory, stdio: 'inherit' })
} finally {
  await rm(directory, { recursive: true, force: true })
}

async function addVideo({ manifest, label, description }) {
  const { mp4, sha256, source } = await verifyCandidateManifest(manifest)
  const bytes = await readFile(mp4)
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('Video changed during verification. Review it again before publishing.')
  }
  const file = `${label.toLowerCase()}.mp4`
  await writeFile(path.join(directory, file), bytes)
  args.push('--attach', file)
  const commit = source?.dirty === false && source.commit ? source.commit : ''
  sections.push(
    `## ${label}`,
    description,
    `![](./${file})`,
    commit ? `Recorded at ${commit}` : 'Recorded without a verified clean commit.',
  )
  return commit
}
