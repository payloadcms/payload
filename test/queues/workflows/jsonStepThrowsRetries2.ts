import type { WorkflowConfig } from 'payload'

export const jsonStepThrowsRetries2Workflow: WorkflowConfig<'jsonStepThrowsRetries2'> = {
  slug: 'jsonStepThrowsRetries2',
  inputSchema: [],
  handler: [
    {
      task: 'ThrowError',
      id: '1',
      retries: 2,
      completesJob: true,
    },
  ],
}
