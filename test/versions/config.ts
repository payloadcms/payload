import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'
import { fileURLToPath } from 'node:url'
import path from 'path'
const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import AutosavePosts from './collections/Autosave.js'
import AutosaveWithDraftButtonPosts from './collections/AutosaveWithDraftButton.js'
import AutosaveWithDraftValidate from './collections/AutosaveWithDraftValidate.js'
import AutosaveWithMultiSelectPosts from './collections/AutosaveWithMultiSelect.js'
import AutosaveWithVirtual from './collections/AutosaveWithVirtual.js'
import CustomIDs from './collections/CustomIDs.js'
import { Diff } from './collections/Diff/index.js'
import DisablePublish from './collections/DisablePublish.js'
import DraftPosts from './collections/Drafts.js'
import DraftsNoReadVersions from './collections/DraftsNoReadVersions.js'
import DraftWithChangeHook from './collections/DraftsWithChangeHook.js'
import DraftsWithCustomUnpublish from './collections/DraftsWithCustomUnpublish.js'
import DraftWithMax from './collections/DraftsWithMax.js'
import { DraftsWithUpload } from './collections/DraftsWithUpload.js'
import {
  DraftsWithUploadCloudStorage,
  mockCloudStorageAdapter,
} from './collections/DraftsWithUploadCloudStorage.js'
import DraftsWithValidate from './collections/DraftsWithValidate.js'
import ErrorOnUnpublish from './collections/ErrorOnUnpublish.js'
import LocalizedPosts from './collections/Localized.js'
import { Media } from './collections/Media.js'
import { Media2 } from './collections/Media2.js'
import NestedArraySelect from './collections/NestedArraySelect.js'
import { PointVersions } from './collections/PointVersions.js'
import Posts from './collections/Posts.js'
import RestoreAccess from './collections/RestoreAccess.js'
import RestoreAccessLocalized from './collections/RestoreAccessLocalized.js'
import { SecondaryAdminUsers } from './collections/SecondaryAdminUsers.js'
import { TextCollection } from './collections/Text.js'
import { Users } from './collections/Users.js'
import VersionPosts from './collections/Versions.js'
import { VersionsDisabledCollection } from './collections/VersionsDisabled.js'
import AutosaveGlobal from './globals/Autosave.js'
import AutosaveWithDraftButtonGlobal from './globals/AutosaveWithDraftButton.js'
import { AutosaveWithoutLocalization } from './globals/AutosaveWithoutLocalization.js'
import DisablePublishGlobal from './globals/DisablePublish.js'
import DraftGlobal from './globals/Draft.js'
import DraftUnlimitedGlobal from './globals/DraftUnlimited.js'
import DraftWithMaxGlobal from './globals/DraftWithMax.js'
import LocalizedGlobal from './globals/LocalizedGlobal.js'
import { MaxVersions } from './globals/MaxVersions.js'
import RestoreAccessGlobal, { RestoreAccessNoVersionsGlobal } from './globals/RestoreAccess.js'
import SimpleDraftGlobal from './globals/SimpleDraft.js'
import { VersionsDisabledGlobal } from './globals/VersionsDisabled.js'
import { seed } from './seed.js'
import { BASE_PATH } from './shared.js'
import { draftWithUploadCloudStorageCollectionSlug } from './slugs.js'
process.env.NEXT_BASE_PATH = BASE_PATH
export default buildConfigWithDefaults({
  suite: 'versions',
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
      // The autosave test uses this format in order to compare timestamps in the UI
      dateFormat: 'MMMM do yyyy, h:mm:ss a',
    },
    collections: [
      DisablePublish,
      Posts,
      AutosavePosts,
      AutosaveWithDraftButtonPosts,
      AutosaveWithVirtual,
      AutosaveWithMultiSelectPosts,
      NestedArraySelect,
      AutosaveWithDraftValidate,
      DraftPosts,
      DraftsNoReadVersions,
      DraftWithMax,
      DraftWithChangeHook,
      DraftsWithCustomUnpublish,
      DraftsWithValidate,
      ErrorOnUnpublish,
      LocalizedPosts,
      VersionPosts,
      CustomIDs,
      Diff,
      TextCollection,
      PointVersions,
      DraftsWithUpload,
      DraftsWithUploadCloudStorage,
      Media,
      Media2,
      RestoreAccess,
      RestoreAccessLocalized,
      Users,
      SecondaryAdminUsers,
      VersionsDisabledCollection,
    ],
    globals: [
      AutosaveGlobal,
      AutosaveWithoutLocalization,
      AutosaveWithDraftButtonGlobal,
      DraftGlobal,
      DraftWithMaxGlobal,
      DisablePublishGlobal,
      LocalizedGlobal,
      MaxVersions,
      DraftUnlimitedGlobal,
      SimpleDraftGlobal,
      RestoreAccessGlobal,
      RestoreAccessNoVersionsGlobal,
      VersionsDisabledGlobal,
    ],
    indexSortableFields: true,
    jobs: {
      jobsCollectionOverrides: ({ defaultJobsCollection }) => ({
        ...defaultJobsCollection,
        hooks: {
          ...defaultJobsCollection.hooks,
          beforeDelete: [
            ...(defaultJobsCollection.hooks?.beforeDelete ?? []),
            ({ req }) => {
              if (req.headers.get('x-fail-job-deletion') === 'beforeDelete') {
                throw new Error('Could not delete job')
              }
            },
          ],
          beforeOperation: [
            ...(defaultJobsCollection.hooks?.beforeOperation ?? []),
            ({ operation, req }) => {
              if (
                operation === 'delete' &&
                req.headers.get('x-fail-job-deletion') === 'beforeOperation'
              ) {
                throw new Error('Could not delete job')
              }
            },
          ],
        },
      }),
    },
    localization: {
      defaultLocale: 'en',
      locales: [
        {
          code: 'en',
          label: 'English',
        },
        {
          code: 'es',
          label: {
            de: 'Spanisch',
            en: 'Spanish',
            es: 'Español',
          },
        },
        {
          code: 'de',
          label: {
            de: 'Deutsch',
            en: 'German',
            es: 'Alemán',
          },
        },
      ],
    },
    plugins: [
      cloudStoragePlugin({
        collections: {
          [draftWithUploadCloudStorageCollectionSlug]: {
            adapter: mockCloudStorageAdapter,
          },
        },
      }),
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
  seed,
})
