import type { ClientCollectionConfig } from 'payload'

import { toast } from 'sonner'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import { requests } from '../../../utilities/api.js'
import { Restore } from './index.js'

vi.stubGlobal('process', { env: {} })

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

vi.mock('../../../utilities/api.js', () => ({
  requests: { post: vi.fn() },
}))

vi.mock('../../../elements/ConfirmationModal/index.js', () => ({
  ConfirmationModal: ({ onConfirm }: { onConfirm: () => void }) => (
    <button onClick={onConfirm} type="button">
      Confirm
    </button>
  ),
}))

vi.mock('../../../elements/Modal/index.js', () => ({
  useModal: () => ({ toggleModal: vi.fn() }),
}))

vi.mock('../../../providers/Config/index.js', () => ({
  useConfig: () => ({ config: { routes: { admin: '/admin', api: '/api' } } }),
}))

vi.mock('../../../providers/RouterAdapter/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('../../../providers/RouteTransition/index.js', () => ({
  useRouteTransition: () => ({ startRouteTransition: vi.fn() }),
}))

vi.mock('../../../providers/Translation/index.js', () => ({
  useTranslation: () => ({ i18n: { language: 'en' }, t: (key: string) => key }),
}))

test('should show the error message returned by the API when restoring fails', async () => {
  vi.mocked(requests.post).mockResolvedValue(
    Response.json(
      { errors: [{ message: 'This version is blocked by the restore policy.' }] },
      { status: 400 },
    ),
  )

  const screen = await render(
    <Restore
      collectionConfig={{ slug: 'posts' } as ClientCollectionConfig}
      label="Post"
      originalDocID="1"
      versionDateFormatted="Today"
      versionID="2"
    />,
  )

  await screen.getByRole('button', { name: 'Confirm' }).click()

  await vi.waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith('This version is blocked by the restore policy.'),
  )
})
