import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { localizedCloudAdapter } from '../plugin-cloud-storage/versionedCloudStorage.js'

export default buildConfigWithDefaults({
  config: {
    collections: [
      {
        slug: 'localized-drafts',
        fields: [
          { name: 'caption', type: 'text' },
          { name: 'storageMarker', type: 'text' },
        ],
        upload: { localized: true },
        versions: { drafts: { autosave: true } },
      },
    ],
    localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
    plugins: [
      cloudStoragePlugin({
        collections: { 'localized-drafts': { adapter: localizedCloudAdapter } },
      }),
    ],
    typescript: { autoGenerate: false },
  },
  seed: async (payload) => {
    await payload.create({ collection: 'users', data: devUser, overrideAccess: true })
  },
  suite: 'upload-localization-restore-concurrency',
})
