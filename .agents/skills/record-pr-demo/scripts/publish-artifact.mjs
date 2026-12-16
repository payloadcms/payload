#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { verifyCandidateManifest } from './prepare-demo.mjs'

const currentName = 'PR Demo - New'
const previousName = 'PR Demo - Previous'
const attachment = /^https:\/\/github\.com\/user-attachments\/assets\/[\da-f-]+$/m
const pinned = '<!-- record-pr-demo: pinned baseline -->'

const { values } = parseArgs({
  options: {
    before: { type: 'string' },
    'before-description': { type: 'string' },
    description: { type: 'string' },
    'from-artifact': { type: 'string' },
    manifest: { type: 'string' },
    pr: { type: 'string' },
    rotate: { type: 'boolean' },
    title: { type: 'string' },
  },
})

const from = values['from-artifact']
if (
  !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(values.pr ?? '') ||
  (from !== undefined
    ? !/^[1-9]\d*$/.test(from) ||
      values.manifest ||
      values.title ||
      values.description ||
      values.before
    : !values.manifest || !values.title || !values.description) ||
  Boolean(values.before) !== Boolean(values['before-description']) ||
  (values.before && values.rotate)
) {
  throw new Error(
    'Expected --pr URL and either --from-artifact NUMBER or --title TEXT --manifest PATH --description TEXT [--before PATH --before-description TEXT]. Use --rotate to release a pinned baseline.',
  )
}

const directory = await mkdtemp(path.join(tmpdir(), 'pr-demo-'))
try {
  // The default list omits demos from earlier commits. Names are scoped to the author.
  const login = gh(['api', 'user', '--jq', '.login']).trim()
  const reports = JSON.parse(
    gh([
      'pr-artifact',
      'list',
      values.pr,
      '--commit',
      'all',
      '--json',
      'name,number,creator,body,commitOid',
    ]),
  ).filter((report) => report.creator?.login === login)
  const current = reports.find((report) => report.name === currentName)
  const previous = reports.find((report) => report.name === previousName)

  // Verify both recordings before changing either report.
  const next = from
    ? reports.find((report) => String(report.number) === from)
    : await prepare({ manifest: values.manifest, description: values.description })
  if (!next || (from && !attachment.test(next.body))) {
    throw new Error('Expected your own existing PR demo with a GitHub video attachment.')
  }

  const changed = !matches({ existing: current, report: next })
  if (values.before) {
    const baseline = await prepare({
      manifest: values.before,
      description: values['before-description'],
      baseline: true,
    })
    if (!matches({ existing: previous, report: baseline }))
      publish({ name: previousName, report: baseline })
  } else if (current && changed && (values.rotate || !previous?.body.includes(pinned))) {
    // Copy the published Markdown so GitHub reuses the attachment and its original commit.
    if (!matches({ existing: previous, report: current }))
      publish({ name: previousName, report: current })
  }
  if (changed) publish({ name: currentName, report: next })
} finally {
  await rm(directory, { recursive: true, force: true })
}

function gh(args) {
  return execFileSync('gh', args, {
    cwd: directory,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
}

function matches({ existing, report }) {
  if (!existing || existing.commitOid !== report.commitOid) return false
  // GitHub replaces the local video reference with its uploaded URL.
  const body = report.file
    ? existing.body.replace(attachment, `![](./${report.file})`)
    : existing.body
  return body.trim() === report.body.trim()
}

function publish({ name, report }) {
  const args = [
    'pr-artifact',
    'publish',
    values.pr,
    '--name',
    name,
    '--body',
    report.body,
    '--commit',
    report.commitOid ?? '',
  ]
  if (report.file) args.push('--attach', report.file)
  process.stdout.write(gh(args))
}

async function prepare({ manifest, description, baseline = false }) {
  const { mp4, sha256, source } = await verifyCandidateManifest(manifest)
  const bytes = await readFile(mp4)
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('Video changed during verification. Review it again before publishing.')
  }
  const file = baseline ? 'before.mp4' : 'demo.mp4'
  await writeFile(path.join(directory, file), bytes)
  const commitOid = source?.dirty === false && source.commit ? source.commit : null
  const body = [
    `# ${values.title}`,
    description,
    `![](./${file})`,
    `<!-- record-pr-demo: ${sha256} -->`,
    ...(baseline ? [pinned] : []),
  ].join('\n\n')
  return { body, commitOid, file }
}
