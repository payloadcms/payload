import { getNativeValidationConfig } from './getNativeValidationConfig.js'

export {
  nativeDraftValidationSlug,
  nativeLifecycleEvents,
  nativeValidationGlobalSlug,
  nativeValidationSlug,
} from './getNativeValidationConfig.js'

export default getNativeValidationConfig({
  access: {
    create: async ({ req }) => {
      if (req.context.tryAccessWrite) {
        await req.payload.jobs.queue({ task: 'nativeValidationProbe', input: {}, req })
      }
      return req.operation === 'create'
    },
    update: ({ req }) => req.operation === 'update' && !req.context.denyUpdate,
    validate: () => false,
  },
  jobs: { tasks: [{ slug: 'nativeValidationProbe', handler: () => ({ output: {} }) }] },
})
