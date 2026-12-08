import type { RequestContext } from 'payload'

export type DraftHookCall = {
  draft: boolean | undefined
  stage: string
}

const validationCallsByToken = new Map<string, DraftHookCall[]>()

export const registerValidationDraftHookCalls = ({
  calls,
  token,
}: {
  calls: DraftHookCall[]
  token: string
}): (() => void) => {
  validationCallsByToken.set(token, calls)
  return () => validationCallsByToken.delete(token)
}

export const recordDraftHook = ({
  context,
  draft,
  stage,
}: {
  context: RequestContext
  draft?: boolean
  stage: string
}): void => {
  const calls =
    typeof context.draftHookToken === 'string'
      ? validationCallsByToken.get(context.draftHookToken)
      : context.draftHookCalls

  if (Array.isArray(calls)) {
    calls.push({ draft, stage })
  }
}
