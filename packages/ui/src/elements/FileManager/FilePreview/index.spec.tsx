import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'

import { FilePreview } from './index.js'

const renderPreview = ({
  data,
  selectedSize,
  selectedSizeData,
}: {
  data: Record<string, unknown>
  selectedSize?: string
  selectedSizeData?: Record<string, unknown>
}) =>
  render(
    <FilePreview
      collectionSlug="media"
      data={data}
      selectedSize={selectedSize}
      selectedSizeData={selectedSizeData}
      setSelectedSize={() => {}}
      uploadConfig={{} as never}
      UploadFilePreview={<div />}
    />,
  )

test('should leave out the file size when the document has none', async () => {
  const screen = await renderPreview({
    data: {
      filesize: null,
      height: 600,
      mimeType: 'image/png',
      width: 800,
    },
  })

  await expect.element(screen.getByText('800 × 600 – image/png')).toBeInTheDocument()
})

test('should describe only the selected size, never the original', async () => {
  const screen = await renderPreview({
    data: {
      filesize: 1_200_000,
      height: 1500,
      mimeType: 'image/jpeg',
      width: 2000,
    },
    selectedSize: 'card',
    // A size built when it is requested has no stored file, so it has no file size. Its
    // transformer can know the output type without knowing the dimensions, such as when it adds a
    // border.
    selectedSizeData: {
      filesize: null,
      height: null,
      mimeType: 'image/png',
      width: null,
    },
  })

  await expect.element(screen.getByText('image/png', { exact: true })).toBeInTheDocument()
})
