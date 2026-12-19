import type { WorkflowConfig } from 'payload'

export const createMediaWithContextJSONWorkflow: WorkflowConfig<'createMediaWithContextJSON'> = {
  slug: 'createMediaWithContextJSON',
  handler: [
    {
      id: '1',
      completesJob: true,
      input: ({ job }) => ({
        content: job.input.content,
        depth: job.input.depth,
        filename: job.input.filename,
        owner: job.input.owner,
      }),
      task: 'CreateMediaWithContext',
    },
  ],
  inputSchema: [
    {
      name: 'content',
      type: 'text',
      required: true,
    },
    {
      name: 'depth',
      type: 'number',
      required: true,
    },
    {
      name: 'filename',
      type: 'text',
      required: true,
    },
    {
      name: 'owner',
      type: 'text',
      required: true,
    },
  ],
}
