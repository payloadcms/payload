import type { Config } from 'payload'

import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { fileURLToPath } from 'node:url'
import path from 'path'

import { devUser } from '../credentials.js'
import { seed } from './seed.js'
import { CreateMediaWithContextTask } from './tasks/CreateMediaWithContextTask.js'
import { CreateSimpleRetries0Task } from './tasks/CreateSimpleRetries0Task.js'
import { CreateSimpleRetriesUndefinedTask } from './tasks/CreateSimpleRetriesUndefinedTask.js'
import { CreateSimpleTask } from './tasks/CreateSimpleTask.js'
import { CreateSimpleWithDuplicateMessageTask } from './tasks/CreateSimpleWithDuplicateMessageTask.js'
import { DoNothingTask } from './tasks/DoNothingTask.js'
import { ExternalTask } from './tasks/ExternalTask.js'
import { ReadLinkedItemAsUserTask } from './tasks/ReadLinkedItemAsUserTask.js'
import { SelfCancelTask } from './tasks/SelfCancelTask.js'
import { ThrowErrorTask } from './tasks/ThrowErrorTask.js'
import { UpdatePostStep2Task } from './tasks/UpdatePostStep2Task.js'
import { UpdatePostTask } from './tasks/UpdatePostTask.js'
import { waitAtParallelJobBarrier } from './utilities.js'
import { createMediaWithContextJSONWorkflow } from './workflows/createMediaWithContextJSON.js'
import { exclusiveConcurrencyWorkflow } from './workflows/exclusiveConcurrency.js'
import { externalWorkflow } from './workflows/externalWorkflow.js'
import { failsImmediatelyWorkflow } from './workflows/failsImmediately.js'
import { fastParallelTaskWorkflow } from './workflows/fastParallelTaskWorkflow.js'
import { inlineTaskTestWorkflow } from './workflows/inlineTaskTest.js'
import { inlineTaskTestDelayedWorkflow } from './workflows/inlineTaskTestDelayed.js'
import { longRunningWorkflow } from './workflows/longRunning.js'
import { noConcurrencyWorkflow } from './workflows/noConcurrency.js'
import { noRetriesSetWorkflow } from './workflows/noRetriesSet.js'
import { parallelTaskWorkflow } from './workflows/parallelTaskWorkflow.js'
import { queueSpecificConcurrencyWorkflow } from './workflows/queueSpecificConcurrency.js'
import { retries0Workflow } from './workflows/retries0.js'
import { retriesBackoffTestWorkflow } from './workflows/retriesBackoffTest.js'
import { retriesRollbackTestWorkflow } from './workflows/retriesRollbackTest.js'
import { retriesTestWorkflow } from './workflows/retriesTest.js'
import { retriesWorkflowLevelTestWorkflow } from './workflows/retriesWorkflowLevelTest.js'
import { selfCancelWorkflow } from './workflows/selfCancel.js'
import { subTaskWorkflow } from './workflows/subTask.js'
import { subTaskFailsWorkflow } from './workflows/subTaskFails.js'
import { supersedesConcurrencyWorkflow } from './workflows/supersedesConcurrency.js'
import { throwsInHandlerNoRetriesWorkflow } from './workflows/throwsInHandlerNoRetries.js'
import { throwsInHandlerRetries1Workflow } from './workflows/throwsInHandlerRetries1.js'
import { updatePostWorkflow } from './workflows/updatePost.js'
import { updatePostJSONWorkflow } from './workflows/updatePostJSON.js'
import { workflowAndTasksRetriesUndefinedWorkflow } from './workflows/workflowAndTasksRetriesUndefined.js'
import { workflowRetries2TasksRetries0Workflow } from './workflows/workflowRetries2TasksRetries0.js'
import { workflowRetries2TasksRetriesUndefinedWorkflow } from './workflows/workflowRetries2TasksRetriesUndefined.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

// Needs to be a function to prevent object reference issues due to duplicative configs
export const getConfig: () => Partial<Config> = () => ({
  admin: {
    autoLogin: {
      email: devUser.email,
      password: devUser.password,
      prefillOnly: true,
    },
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  collections: [
    {
      slug: 'posts',
      admin: {
        useAsTitle: 'title',
      },
      fields: [
        {
          name: 'title',
          type: 'text',
          required: true,
        },
        {
          name: 'content',
          type: 'richText',
        },
        {
          name: 'jobStep1Ran',
          type: 'text',
        },
        {
          name: 'jobStep2Ran',
          type: 'text',
        },
      ],
      hooks: {
        afterChange: [
          async ({ context, doc, req }) => {
            await req.payload.jobs.queue({
              input: {
                message: 'hello',
                post: doc.id,
              },
              req,
              workflow: context.useJSONWorkflow ? 'updatePostJSONWorkflow' : 'updatePost',
              overrideAccess: true,
            })
          },
        ],
      },
      versions: false,
    },
    {
      slug: 'simple',
      admin: {
        useAsTitle: 'title',
      },
      fields: [
        {
          name: 'title',
          type: 'text',
          required: true,
        },
      ],
      versions: false,
    },
    {
      slug: 'media',
      fields: [
        {
          name: 'owner',
          type: 'text',
          required: true,
        },
        {
          name: 'observedContextOwner',
          type: 'text',
        },
        {
          name: 'observedCallerTag',
          type: 'text',
        },
        {
          name: 'observedExistingQuery',
          type: 'text',
        },
        {
          name: 'observedQueryDepth',
          type: 'number',
        },
      ],
      hooks: {
        beforeChange: [
          ({ data, req }) => {
            return {
              ...data,
              observedCallerTag:
                typeof req.context?.callerTag === 'string' ? req.context.callerTag : undefined,
              observedContextOwner:
                typeof req.context?.owner === 'string' ? req.context.owner : undefined,
              observedExistingQuery:
                typeof req.query?.existingParam === 'string' ? req.query.existingParam : undefined,
              observedQueryDepth:
                typeof req.query?.depth === 'number' ? req.query.depth : undefined,
            }
          },
        ],
        beforeOperation: [
          async ({ operation }) => {
            if (operation === 'create') {
              await waitAtParallelJobBarrier()
            }
          },
        ],
      },
      upload: {
        staticDir: path.resolve(dirname, 'media'),
      },
    },
    {
      slug: 'restricted-notes',
      access: {
        read: ({ req }) => {
          if (req.user?.email === devUser.email) {
            return true
          }
          if (req.user?.email) {
            return {
              ownerEmail: {
                equals: req.user.email,
              },
            }
          }
          return false
        },
      },
      fields: [
        {
          name: 'ownerEmail',
          type: 'text',
          required: true,
        },
        {
          name: 'secretText',
          type: 'text',
          required: true,
        },
      ],
    },
    {
      slug: 'linked-items',
      access: {
        read: () => true,
      },
      fields: [
        {
          name: 'title',
          type: 'text',
          required: true,
        },
        {
          name: 'note',
          type: 'relationship',
          relationTo: 'restricted-notes',
        },
      ],
    },
  ],
  editor: lexicalEditor(),
  jobs: {
    autoRun: [
      {
        silent: true,
        // Every second
        cron: '* * * * * *',
        limit: 100,
        queue: 'autorunSecond',
      },
      // add as many cron jobs as you want
    ],
    jobsCollectionOverrides: ({ defaultJobsCollection }) => {
      return {
        ...defaultJobsCollection,
        admin: {
          ...(defaultJobsCollection?.admin || {}),
          hidden: false,
        },
      }
    },
    processingOrder: {
      queues: {
        lifo: '-createdAt',
      },
    },
    shouldAutoRun: () => true,
    tasks: [
      CreateMediaWithContextTask,
      UpdatePostTask,
      UpdatePostStep2Task,
      CreateSimpleTask,
      CreateSimpleRetriesUndefinedTask,
      CreateSimpleRetries0Task,
      CreateSimpleWithDuplicateMessageTask,
      ExternalTask,
      ReadLinkedItemAsUserTask,
      ThrowErrorTask,
      DoNothingTask,
      SelfCancelTask,
    ],
    workflows: [
      createMediaWithContextJSONWorkflow,
      selfCancelWorkflow,
      updatePostWorkflow,
      updatePostJSONWorkflow,
      retriesTestWorkflow,
      retriesRollbackTestWorkflow,
      retriesWorkflowLevelTestWorkflow,
      noRetriesSetWorkflow,
      retries0Workflow,
      workflowAndTasksRetriesUndefinedWorkflow,
      workflowRetries2TasksRetriesUndefinedWorkflow,
      workflowRetries2TasksRetries0Workflow,
      inlineTaskTestWorkflow,
      failsImmediatelyWorkflow,
      fastParallelTaskWorkflow,
      inlineTaskTestDelayedWorkflow,
      externalWorkflow,
      retriesBackoffTestWorkflow,
      subTaskWorkflow,
      subTaskFailsWorkflow,
      longRunningWorkflow,
      parallelTaskWorkflow,
      exclusiveConcurrencyWorkflow,
      noConcurrencyWorkflow,
      queueSpecificConcurrencyWorkflow,
      supersedesConcurrencyWorkflow,
      throwsInHandlerNoRetriesWorkflow,
      throwsInHandlerRetries1Workflow,
    ],
  },
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
})

export { seed }
