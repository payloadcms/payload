import { defaultBranchMergeValidation } from 'payload'

import { getNativeValidationConfig } from './getNativeValidationConfig.js'

export default getNativeValidationConfig({
  branching: {
    validate: (args) =>
      defaultBranchMergeValidation({ ...args, candidates: structuredClone(args.candidates) }),
  },
})
