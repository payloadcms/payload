import { describe, expect, it, vi } from 'vitest'

import type { Job, Payload, TypedFallbackLocale, TypedLocale } from '../../../index.js'
import type { TaskConfig } from '../../config/types/taskTypes.js'
import type { WorkflowConfig } from '../../config/types/workflowTypes.js'

import { createDataloaderCacheKey } from '../../../collections/dataloader.js'
import { createPayloadRequest } from '../../../utilities/createPayloadRequest.js'
import { runJobs } from './index.js'

type InMemoryJob = {
  [key: string]: unknown
} & Job

const createDeferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const createBarrier = (expectedCount: number) => {
  let arrived = 0
  const gate = createDeferred()

  return async () => {
    arrived += 1
    if (arrived >= expectedCount) {
      gate.resolve()
    }
    await gate.promise
  }
}

const matchesJobWhere = (job: InMemoryJob, where: Record<string, unknown> | undefined): boolean => {
  if (!where) {
    return true
  }

  if (Array.isArray(where.and)) {
    return where.and.every((clause) => matchesJobWhere(job, clause as Record<string, unknown>))
  }

  if (Array.isArray(where.or)) {
    return where.or.some((clause) => matchesJobWhere(job, clause as Record<string, unknown>))
  }

  for (const [field, condition] of Object.entries(where)) {
    if (!condition || typeof condition !== 'object') {
      continue
    }

    const predicate = condition as Record<string, unknown>
    const value = job[field]

    if ('equals' in predicate && value !== predicate.equals) {
      return false
    }
    if ('not_equals' in predicate && value === predicate.not_equals) {
      return false
    }
    if ('exists' in predicate) {
      const exists = value !== null && value !== undefined
      if (predicate.exists !== exists) {
        return false
      }
    }
    if ('greater_than' in predicate) {
      if (
        value === null ||
        value === undefined ||
        String(value) <= String(predicate.greater_than)
      ) {
        return false
      }
    }
    if ('less_than' in predicate) {
      if (value === null || value === undefined || String(value) >= String(predicate.less_than)) {
        return false
      }
    }
    if ('less_than_equal' in predicate) {
      if (
        value === null ||
        value === undefined ||
        String(value) > String(predicate.less_than_equal)
      ) {
        return false
      }
    }
  }

  return true
}

const createRunJobsTestHarness = ({
  initialJobs,
  tasks = [],
  workflows = [],
}: {
  initialJobs: InMemoryJob[]
  tasks?: TaskConfig[]
  workflows?: WorkflowConfig[]
}) => {
  const jobsStore = initialJobs.map((job) => ({
    ...job,
    log: Array.isArray(job.log) ? [...job.log] : [],
  }))
  let nextTx = 1

  const db = {
    name: 'sqlite',
    beginTransaction: vi.fn(async () => `tx-${nextTx++}`),
    commitTransaction: vi.fn(async () => undefined),
    count: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => ({
      totalDocs: jobsStore.filter((job) => matchesJobWhere(job, where)).length,
    })),
    defaultIDType: 'text',
    deleteMany: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => {
      for (let i = jobsStore.length - 1; i >= 0; i -= 1) {
        if (matchesJobWhere(jobsStore[i]!, where)) {
          jobsStore.splice(i, 1)
        }
      }
    }),
    find: vi.fn(
      async ({ limit = 10, where }: { limit?: number; where?: Record<string, unknown> }) => {
        const docs = jobsStore.filter((job) => matchesJobWhere(job, where)).slice(0, limit)
        return {
          docs,
          hasNextPage: false,
          hasPrevPage: false,
          limit,
          nextPage: null,
          page: 1,
          pagingCounter: 1,
          prevPage: null,
          totalDocs: docs.length,
          totalPages: 1,
        }
      },
    ),
    rollbackTransaction: vi.fn(async () => undefined),
    updateJobs: vi.fn(
      async ({
        id,
        data,
        limit,
        returning,
        where,
      }: {
        data: Record<string, unknown>
        id?: number | string
        limit?: number
        returning?: boolean
        where?: Record<string, unknown>
      }) => {
        const matched = jobsStore.filter((job) =>
          id !== undefined ? job.id === id : matchesJobWhere(job, where),
        )
        const toUpdate = limit !== undefined ? matched.slice(0, limit) : matched

        for (const job of toUpdate) {
          for (const [key, value] of Object.entries(data)) {
            if (key === 'log' && value && typeof value === 'object' && '$push' in value) {
              const pushEntry = (value as { $push: NonNullable<Job['log']>[number] }).$push
              job.log = [...(job.log ?? []), pushEntry]
            } else if (value !== undefined) {
              job[key] = value
            }
          }
        }

        if (returning === false) {
          return null
        }

        return toUpdate.map((job) => ({
          ...job,
          log: [...(job.log ?? [])],
        }))
      },
    ),
  }

  const payload = {
    collections: {
      'payload-jobs': {
        config: {
          defaultSort: 'createdAt',
        },
      },
      posts: {
        config: {
          trash: false,
        },
      },
    },
    config: {
      i18n: {
        fallbackLanguage: 'en',
        supportedLanguages: { en: {} },
        translations: {},
      },
      jobs: {
        access: {
          run: () => true,
        },
        deleteJobOnComplete: false,
        processingLease: {
          duration: 20 * 60 * 1000,
          safetyBuffer: 30 * 1000,
        },
        tasks,
        workflows,
      },
      localization: {
        defaultLocale: 'en',
        fallback: true,
        localeCodes: ['en', 'es', 'fr'],
        locales: [
          { code: 'en', label: 'English' },
          { code: 'es', label: 'Spanish' },
          { code: 'fr', label: 'French' },
        ],
      },
    },
    db,
    logger: {
      debug: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
    },
  } as unknown as Payload

  return { jobsStore, payload }
}

const makeQueuedJob = (
  id: string,
  input: Record<string, unknown>,
  taskSlug = 'probeTask',
): InMemoryJob =>
  ({
    id,
    completedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    error: null,
    hasError: false,
    input,
    log: [],
    processingToken: null,
    processingUntil: null,
    queue: 'default',
    taskSlug,
    totalTried: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    waitUntil: null,
  }) as unknown as InMemoryJob

describe('runJobs request isolation', () => {
  it('isolates req.file, req.payloadUploadSizes, req.context, req.query, and req.locale across parallel jobs', async () => {
    type RecordedObservation = {
      contextAfterAwait: Record<string, unknown>
      fallbackLocaleAfterAwait: unknown
      fileNameAfterAwait: unknown
      initialContextTag: unknown
      initialFile: unknown
      initialFiles: unknown
      initialPayloadUploadSizes: unknown
      localeAfterAwait: unknown
      queryAfterAwait: Record<string, unknown>
      txAfterAwait: unknown
      uploadSizeBytesAfterAwait: unknown
    }

    const observations = new Map<string, RecordedObservation>()
    const jobEntries = [
      { id: 'job-a', depth: 1, fallbackLocale: 'en', locale: 'es', tag: 'alpha' },
      { id: 'job-b', depth: 2, fallbackLocale: 'es', locale: 'fr', tag: 'beta' },
      { id: 'job-c', depth: 3, fallbackLocale: 'fr', locale: 'en', tag: 'gamma' },
      { id: 'job-d', depth: 4, fallbackLocale: 'en', locale: 'es', tag: 'delta' },
    ]
    const waitForAllJobs = createBarrier(jobEntries.length)

    const probeTask: TaskConfig = {
      slug: 'probeTask',
      handler: async ({ input, req }) => {
        const taskInput = input as {
          depth: number
          fallbackLocale: string
          locale: string
          tag: string
        }
        const key = taskInput.tag
        const depth = taskInput.depth
        const locale = taskInput.locale
        const fallbackLocale = taskInput.fallbackLocale

        const initialContextTag = req.context.callerTag
        const initialFile = req.file
        const initialFiles = req.files
        const initialPayloadUploadSizes = req.payloadUploadSizes

        // Simulate a Local API call (`createPayloadRequest` mutates `req` in place)
        // followed by local upload setup (`req.file`, `req.payloadUploadSizes`) and plugin hooks (`req.context`).
        await createPayloadRequest({
          context: { fromLocalApi: key },
          depth,
          fallbackLocale: fallbackLocale as TypedFallbackLocale,
          locale: locale as TypedLocale,
          payload: req.payload,
          req,
        })

        req.file = {
          name: `${key}.txt`,
          data: Buffer.from(`contents-of-${key}`),
          mimetype: 'text/plain',
          size: key.length,
        }
        req.payloadUploadSizes = {
          thumb: Buffer.from(`thumb-${key}`),
        }
        req.context.owner = key
        req.context._payloadCloudStorage = { fileName: `${key}.txt` }
        req.transactionID = `job-tx-${key}`

        // Force all parallel jobs to interleave before reading back request fields.
        await waitForAllJobs()

        observations.set(key, {
          contextAfterAwait: { ...req.context },
          fallbackLocaleAfterAwait: req.fallbackLocale,
          fileNameAfterAwait: req.file?.name,
          initialContextTag,
          initialFile,
          initialFiles,
          initialPayloadUploadSizes,
          localeAfterAwait: req.locale,
          queryAfterAwait: { ...req.query },
          txAfterAwait: req.transactionID,
          uploadSizeBytesAfterAwait: req.payloadUploadSizes?.thumb?.toString(),
        })

        return { output: { recorded: key } }
      },
    }

    const { jobsStore, payload } = createRunJobsTestHarness({
      initialJobs: jobEntries.map((entry) => makeQueuedJob(entry.id, entry)),
      tasks: [probeTask],
    })

    const callerFile = {
      name: 'caller.txt',
      data: Buffer.from('caller-file'),
      mimetype: 'text/plain',
      size: 11,
    }
    const callerUploadSizes = {
      callerThumb: Buffer.from('caller-thumb'),
    }
    const callerReq = await createPayloadRequest({
      context: { callerTag: 'from-caller' },
      locale: 'en',
      payload,
    })
    callerReq.file = callerFile
    callerReq.files = { attachment: callerFile }
    callerReq.payloadUploadSizes = callerUploadSizes
    callerReq.query = { existingParam: 'keep-me' }
    callerReq.transactionID = 'caller-tx'

    const result = await runJobs({
      limit: jobEntries.length + 1,
      overrideAccess: true,
      req: callerReq,
      silent: true,
    })

    expect(jobsStore.map((job) => job.error)).toEqual(jobEntries.map(() => null))
    for (const entry of jobEntries) {
      expect(result.jobStatus?.[entry.id]?.status).toBe('success')
    }
    expect(observations.size).toBe(jobEntries.length)

    for (const entry of jobEntries) {
      const observed = observations.get(entry.tag)
      expect(observed).toBeDefined()
      expect(observed!.initialContextTag).toBe('from-caller')
      expect(observed!.initialFile).toBeUndefined()
      expect(observed!.initialFiles).toBeUndefined()
      expect(observed!.initialPayloadUploadSizes).toBeUndefined()
      expect(observed!.fileNameAfterAwait).toBe(`${entry.tag}.txt`)
      expect(observed!.uploadSizeBytesAfterAwait).toBe(`thumb-${entry.tag}`)
      expect(observed!.contextAfterAwait).toEqual({
        _payloadCloudStorage: { fileName: `${entry.tag}.txt` },
        callerTag: 'from-caller',
        fromLocalApi: entry.tag,
        owner: entry.tag,
      })
      expect(observed!.queryAfterAwait).toEqual({
        depth: entry.depth,
        existingParam: 'keep-me',
      })
      expect(observed!.localeAfterAwait).toBe(entry.locale)
      expect(observed!.fallbackLocaleAfterAwait).toBe(entry.fallbackLocale)
      expect(observed!.txAfterAwait).toBe(`job-tx-${entry.tag}`)
    }

    // Caller's original request properties remain untouched.
    expect(callerReq.context).toEqual({ callerTag: 'from-caller' })
    expect(callerReq.file).toBe(callerFile)
    expect(callerReq.files).toEqual({ attachment: callerFile })
    expect(callerReq.payloadUploadSizes).toBe(callerUploadSizes)
    expect(callerReq.query).toEqual({ existingParam: 'keep-me' })
    expect(callerReq.locale).toBe('en')
    expect(callerReq.transactionID).toBe('caller-tx')
  })

  it('produces identical isolated results in parallel and sequential modes', async () => {
    const runBatch = async (sequential: boolean) => {
      const recorded = new Map<string, { contextOwner: unknown; fileName: unknown }>()
      const entries = [
        { id: 'seq-1', tag: 'first' },
        { id: 'seq-2', tag: 'second' },
      ]
      const barrier = sequential ? async () => undefined : createBarrier(entries.length)

      const probeTask: TaskConfig = {
        slug: 'probeTask',
        handler: async ({ input, req }) => {
          const tag = String((input as { tag: string }).tag)
          req.context.owner = tag
          req.file = {
            name: `${tag}.txt`,
            data: Buffer.from(tag),
            mimetype: 'text/plain',
            size: tag.length,
          }

          await barrier()

          recorded.set(tag, {
            contextOwner: req.context.owner,
            fileName: req.file?.name,
          })

          return { output: {} }
        },
      }

      const { payload } = createRunJobsTestHarness({
        initialJobs: entries.map((entry) => makeQueuedJob(entry.id, entry)),
        tasks: [probeTask],
      })

      const req = await createPayloadRequest({
        context: { shared: 'caller' },
        payload,
      })

      await runJobs({
        limit: entries.length,
        overrideAccess: true,
        req,
        sequential,
        silent: true,
      })

      return Object.fromEntries(recorded.entries())
    }

    const parallelResults = await runBatch(false)
    const sequentialResults = await runBatch(true)

    expect(parallelResults).toEqual({
      first: { contextOwner: 'first', fileName: 'first.txt' },
      second: { contextOwner: 'second', fileName: 'second.txt' },
    })
    expect(parallelResults).toEqual(sequentialResults)
  })

  it('isolates request context and files across concurrent JSON workflow jobs', async () => {
    const observations = new Map<string, { contextOwner: unknown; fileName: unknown }>()
    const tags = ['wf-a', 'wf-b', 'wf-c']
    const waitForAllWorkflows = createBarrier(tags.length)

    const workflowStepTask = {
      slug: 'workflowStepTask',
      handler: async ({ input, req }) => {
        const tag = String((input as { tag: string }).tag)
        req.context.owner = tag
        req.file = {
          name: `${tag}.txt`,
          data: Buffer.from(tag),
          mimetype: 'text/plain',
          size: tag.length,
        }

        await waitForAllWorkflows()

        observations.set(tag, {
          contextOwner: req.context.owner,
          fileName: req.file?.name,
        })

        return { output: { tag } }
      },
    } as TaskConfig

    const jsonWorkflow: WorkflowConfig = {
      slug: 'jsonProbeWorkflow',
      handler: [
        {
          id: 'step-1',
          completesJob: true,
          input: ({ job }) => job.input as { tag: string },
          task: 'workflowStepTask',
        },
      ],
    }

    const initialJobs = tags.map((tag) => ({
      ...makeQueuedJob(`job-${tag}`, { tag }),
      taskSlug: undefined,
      workflowSlug: 'jsonProbeWorkflow',
    })) as unknown as InMemoryJob[]

    const { payload } = createRunJobsTestHarness({
      initialJobs,
      tasks: [workflowStepTask],
      workflows: [jsonWorkflow],
    })

    const callerReq = await createPayloadRequest({
      context: { inherited: true },
      payload,
    })

    const result = await runJobs({
      limit: tags.length + 1,
      overrideAccess: true,
      req: callerReq,
      silent: true,
    })

    for (const tag of tags) {
      expect(result.jobStatus?.[`job-${tag}`]?.status).toBe('success')
      expect(observations.get(tag)).toEqual({
        contextOwner: tag,
        fileName: `${tag}.txt`,
      })
    }
    expect(callerReq.context).toEqual({ inherited: true })
    expect(callerReq.file).toBeUndefined()
  })

  it('binds a separate payloadDataLoader to each job request', async () => {
    const loaderFindCalls = new Map<
      string,
      { contextTag: unknown; reqUserId: unknown; tx: unknown }
    >()
    const jobEntries = [
      { id: 'dl-job-a', docId: 'doc-a', tag: 'alpha', userId: 'user-a' },
      { id: 'dl-job-b', docId: 'doc-b', tag: 'beta', userId: 'user-b' },
    ]
    const waitForAllJobs = createBarrier(jobEntries.length)

    const dataloaderTask: TaskConfig = {
      slug: 'dataloaderTask',
      handler: async ({ input, req }) => {
        const taskInput = input as { docId: string; tag: string; userId: string }

        await createPayloadRequest({
          context: { jobTag: taskInput.tag },
          payload: req.payload,
          req,
          user: {
            id: taskInput.userId,
            collection: 'users',
          } as unknown as Payload['collections'] extends never
            ? never
            : NonNullable<typeof req.user>,
        })

        await waitForAllJobs()

        await req.payloadDataLoader.load(
          createDataloaderCacheKey({
            collectionSlug: 'posts',
            currentDepth: 0,
            depth: 0,
            docID: taskInput.docId,
            draft: false,
            fallbackLocale: false,
            locale: 'en',
            overrideAccess: false,
            showHiddenFields: false,
            transactionID: req.transactionID ?? '',
          }),
        )

        return { output: { docId: taskInput.docId } }
      },
    }

    const { payload } = createRunJobsTestHarness({
      initialJobs: jobEntries.map((entry) => makeQueuedJob(entry.id, entry, 'dataloaderTask')),
      tasks: [dataloaderTask],
    })

    payload.find = vi.fn(async (findArgs) => {
      const requestedIds = (findArgs.where?.id as { in?: string[] } | undefined)?.in ?? []
      for (const docId of requestedIds) {
        loaderFindCalls.set(docId, {
          contextTag: findArgs.req?.context?.jobTag,
          reqUserId: findArgs.req?.user?.id,
          tx: findArgs.req?.transactionID,
        })
      }
      return {
        docs: requestedIds.map((id) => ({ id })),
        hasNextPage: false,
        hasPrevPage: false,
        limit: 10,
        nextPage: null,
        page: 1,
        pagingCounter: 1,
        prevPage: null,
        totalDocs: requestedIds.length,
        totalPages: 1,
      }
    }) as unknown as Payload['find']

    const callerReq = await createPayloadRequest({
      context: { jobTag: 'caller-admin' },
      payload,
      user: { id: 'admin-caller', collection: 'users' } as unknown as NonNullable<
        Parameters<typeof createPayloadRequest>[0]['user']
      >,
    })

    const result = await runJobs({
      limit: jobEntries.length + 1,
      overrideAccess: true,
      req: callerReq,
      silent: true,
    })

    for (const entry of jobEntries) {
      expect(result.jobStatus?.[entry.id]?.status).toBe('success')
      expect(loaderFindCalls.get(entry.docId)).toEqual({
        contextTag: entry.tag,
        reqUserId: entry.userId,
        tx: '',
      })
    }

    expect(callerReq.user?.id).toBe('admin-caller')
    expect(callerReq.context.jobTag).toBe('caller-admin')
  })
})
