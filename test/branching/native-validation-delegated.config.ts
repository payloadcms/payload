import { defaultBranchMergeValidation } from 'payload'

import { getNativeValidationConfig } from './getNativeValidationConfig.js'

export default getNativeValidationConfig({
  useDefaultWriteAccess: true,
  branching: {
    validate: (args) =>
      defaultBranchMergeValidation({ ...args, candidates: structuredClone(args.candidates) }),
  },
})
