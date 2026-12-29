import { useBranchParam, useConfig } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import * as qs from 'qs-esm'

/**
 * Forward the displayed document's branch so SEO generators that fetch
 * content on the server see the same values as the editor.
 */
export const useGenerationURL = ({
  field,
}: {
  field: 'description' | 'image' | 'title' | 'url'
}) => {
  const {
    config: {
      routes: { api },
    },
  } = useConfig()
  const branch = useBranchParam()
  return formatAdminURL({
    apiRoute: api,
    path: `/plugin-seo/generate-${field}${qs.stringify({ branch }, { addQueryPrefix: true })}`,
  })
}
