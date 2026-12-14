import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'

import { Thumbnail } from './index.js'

test('should show an upload thumbnail before its collection icon', async () => {
  const image = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'
  const screen = await render(
    <>
      <Thumbnail
        doc={{ filename: 'Cover image' }}
        fileSrc={image}
        Placeholder={<span data-testid="cover-icon" />}
      />
      <Thumbnail Placeholder={<span data-testid="file-icon" />} />
    </>,
  )

  await expect.element(screen.getByRole('img', { name: 'Cover image' })).toBeVisible()
  await expect.element(screen.getByTestId('cover-icon')).not.toBeInTheDocument()
  await expect.element(screen.getByTestId('file-icon')).toBeInTheDocument()
})
