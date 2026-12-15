import type { AcceptedLanguages } from '@payloadcms/translations'

import { en } from '@payloadcms/translations/languages/en'

import type { RichTextSanitizer } from '../fields/config/sanitize.js'
import type { OrderableJoinInfo } from '../fields/config/sanitizeJoinField.js'
import type { GlobalConfig } from '../globals/config/types.js'
import type {
  CollectionConfig,
  CollectionSlug,
  GlobalSlug,
  SanitizedCollectionConfig,
} from '../index.js'
import type { SanitizedJobsConfig } from '../queues/config/types/index.js'
import type {
  Config,
  DashboardConfig,
  LocalizationConfigWithLabels,
  LocalizationConfigWithNoLabels,
  SanitizedConfig,
  Timezone,
  Widget,
  WidgetInstance,
} from './types.js'

import { defaultUserCollection } from '../auth/defaultUser.js'
import { authRootEndpoints } from '../auth/endpoints/index.js'
import { supportedPasswordHashIterations } from '../auth/strategies/local/generatePasswordSaltHash.js'
import {
  getBranchChangesCollection,
  getBranchesCollection,
  getBranchMergesCollection,
} from '../branching/collections.js'
import { injectBranchFields, injectGlobalBranchFields } from '../branching/injectBranchFields.js'
import {
  corePayloadCollectionSlugs,
  sanitizeBranchingConfig,
} from '../branching/sanitizeBranchingConfig.js'
import { getScheduleMergeTask } from '../branching/schedule/job.js'
import { protectSharedCollection, protectSharedGlobal } from '../branching/scope.js'
import { sanitizeCollection } from '../collections/config/sanitize.js'
import { migrationsCollection } from '../database/migrations/migrationsCollection.js'
import { DuplicateCollection, InvalidConfiguration } from '../errors/index.js'
import { defaultTimezones } from '../fields/baseFields/timezone/defaultTimezones.js'
import { sanitizeGlobal } from '../globals/config/sanitize.js'
import { resolveHierarchyCollections } from '../hierarchy/resolveHierarchyCollections.js'
import { baseBlockFields, formatLabels, sanitizeFields } from '../index.js'
import { addLLMInstructions } from '../llm-instructions/addLLMInstructions.js'
import {
  getLockedDocumentsCollection,
  lockedDocumentsCollectionSlug,
} from '../locked-documents/config.js'
import { getPreferencesCollection, preferencesCollectionSlug } from '../preferences/config.js'
import { getQueryPresetsConfig, queryPresetsCollectionSlug } from '../query-presets/config.js'
import { getDefaultJobsCollection, jobsCollectionSlug } from '../queues/config/collection.js'
import { getJobStatsGlobal } from '../queues/config/global.js'
import {
  stagedUploadEndpoints,
  uploadInstructionsEndpoint,
} from '../uploads/endpoints/uploadInstructions.js'
import { getUploadSessionsCollection } from '../uploads/sessions/collection.js'
import { flattenAllFields, flattenBlock } from '../utilities/flattenAllFields.js'
import { hasScheduledPublishEnabled } from '../utilities/getVersionsConfig.js'
import { validateTimezones } from '../utilities/validateTimezones.js'
import { getSchedulePublishTask } from '../versions/schedule/job.js'
import { assertValidSidebarTabs } from './assertValidSidebarTabs.js'
import { addDefaultsToConfig } from './defaults.js'
import { addOrderableEndpoint, addOrderableFieldsAndHook } from './orderable/index.js'

const sanitizeAdminConfig = (configToSanitize: Config): Partial<SanitizedConfig> => {
  const sanitizedConfig = { ...configToSanitize }

  // default logging level will be 'error' if not provided
  sanitizedConfig.loggingLevels = {
    Forbidden: 'info',
    Locked: 'info',
    MissingFile: 'info',
    NotFound: 'info',
    ValidationError: 'info',
    ...(sanitizedConfig.loggingLevels || {}),
  }
  // add default user collection if none provided
  if (!sanitizedConfig?.admin?.user) {
    const firstCollectionWithAuth = sanitizedConfig.collections!.find(({ auth }) => Boolean(auth))

    if (firstCollectionWithAuth) {
      sanitizedConfig.admin!.user = firstCollectionWithAuth.slug
    } else {
      sanitizedConfig.admin!.user = defaultUserCollection.slug
      sanitizedConfig.collections!.push(defaultUserCollection)
    }
  }

  const authCollections = sanitizedConfig.collections!.filter(({ auth }) => Boolean(auth))

  const userCollection = authCollections.find(({ slug }) => slug === sanitizedConfig.admin!.user)

  if (!userCollection || !userCollection.auth) {
    throw new InvalidConfiguration(
      `${sanitizedConfig.admin!.user} is not a valid admin user collection`,
    )
  }

  if (sanitizedConfig?.admin?.timezones) {
    if (typeof configToSanitize?.admin?.timezones?.supportedTimezones === 'function') {
      sanitizedConfig.admin.timezones.supportedTimezones =
        configToSanitize.admin.timezones.supportedTimezones({ defaultTimezones })
    }

    if (!sanitizedConfig?.admin?.timezones?.supportedTimezones) {
      sanitizedConfig.admin.timezones.supportedTimezones = defaultTimezones
    }
  } else {
    sanitizedConfig.admin!.timezones = {
      supportedTimezones: defaultTimezones,
    }
  }

  validateTimezones({
    source: 'admin.timezones.supportedTimezones',
    timezones: sanitizedConfig.admin!.timezones.supportedTimezones as Timezone[],
  })

  return sanitizedConfig as unknown as Partial<SanitizedConfig>
}

const addDefaultDashboardWidgets = ({
  config,
  richTextSanitizers,
  validRelationships,
}: {
  config: Partial<SanitizedConfig>
  richTextSanitizers: RichTextSanitizer[]
  validRelationships: string[]
}): void => {
  const collectionQueryFields: NonNullable<Widget['fields']> = [
    {
      name: 'title',
      type: 'text',
      label: ({ t }) => t('dashboard:widgetTitleLabel'),
    },
    {
      name: 'relatedCollection',
      type: 'select',
      label: ({ t }) => t('general:collection'),
      // Only offer collections that are visible in the admin UI. Collections hidden via a function
      // are kept since they may still be visible for some users.
      options: (config.collections ?? [])
        .filter((collection) => collection.admin?.hidden !== true)
        .map((collection) => ({
          label: collection.labels?.plural || collection.slug,
          value: collection.slug,
        })),
      required: true,
    },
    {
      name: 'where',
      type: 'json',
      admin: {
        components: {
          Field: '@payloadcms/ui#QueryPresetsWhereField',
        },
      },
      label: ({ t }) => t('general:filters'),
    },
    {
      name: 'sortField',
      type: 'text',
      admin: {
        components: {
          Field: '@payloadcms/ui#CollectionQuerySortField',
        },
      },
      label: ({ t }) => t('dashboard:widgetSortFieldLabel'),
    },
    {
      name: 'sortDirection',
      type: 'select',
      defaultValue: 'desc',
      label: ({ t }) => t('dashboard:widgetSortDirectionLabel'),
      options: [
        {
          label: ({ t }) => t('general:ascending'),
          value: 'asc',
        },
        {
          label: ({ t }) => t('general:descending'),
          value: 'desc',
        },
      ],
    },
    {
      name: 'limit',
      type: 'number',
      defaultValue: 5,
      label: ({ t }) => t('dashboard:widgetLimitLabel'),
      max: 25,
      min: 1,
    },
  ]

  const recentlyViewedFields: NonNullable<Widget['fields']> = [
    {
      name: 'excludedCollections',
      type: 'select',
      admin: {
        components: {
          // Presents an inclusion filter (all collections checked by default) while persisting the
          // inverse as an exclusion list, so collections added later stay visible by default.
          Field: '@payloadcms/ui#CollectionFilter',
        },
        description: ({ t }) => t('dashboard:widgetRecentlyViewedFilterDescription'),
      },
      hasMany: true,
      label: ({ t }) => t('general:collections'),
      // Exclusion list, so an empty value shows every collection and newly added collections are
      // included by default. Hidden collections are never offered as options.
      options: (config.collections ?? [])
        .filter((collection) => collection.admin?.hidden !== true)
        .map((collection) => ({
          label: collection.labels?.plural || collection.slug,
          value: collection.slug,
        })),
    },
  ]

  const uploadCollections = (config.collections ?? []).filter(
    (collection) =>
      collection.upload &&
      collection.upload.bulkUpload !== false &&
      collection.admin?.hidden !== true,
  )

  const adminConfig: NonNullable<Config['admin']> = config.admin ?? { dashboard: { widgets: [] } }
  const dashboard: DashboardConfig = (adminConfig.dashboard ??= { widgets: [] })

  dashboard.widgets.push({
    slug: 'welcome',
    Component: '@payloadcms/ui/rsc#WelcomeWidget',
    label: ({ t }) => t('general:welcome'),
    maxWidth: 'full',
    minWidth: 'full',
  })
  dashboard.widgets.push({
    slug: 'collections',
    Component: '@payloadcms/ui/rsc#CollectionCards',
    minWidth: 'full',
  })
  dashboard.widgets.push({
    slug: 'collection-query',
    Component: '@payloadcms/ui/rsc#CollectionQueryWidget',
    fields: sanitizeFields({
      config: config as unknown as Config,
      existingFieldNames: new Set(),
      fields: collectionQueryFields,
      parentIsLocalized: false,
      richTextSanitizers,
      validRelationships,
    }),
    minWidth: 'x-small',
  })
  dashboard.widgets.push({
    slug: 'activity',
    Component: '@payloadcms/ui/rsc#ActivityWidget',
    fields: sanitizeFields({
      config: config as unknown as Config,
      existingFieldNames: new Set(),
      fields: recentlyViewedFields,
      parentIsLocalized: false,
      richTextSanitizers,
      validRelationships,
    }),
    label: ({ t }) => t('dashboard:widgetRecentsAndPinned'),
    minWidth: 'small',
  })
  if (uploadCollections.length > 0) {
    dashboard.widgets.push({
      slug: 'upload-dropzone',
      Component: '@payloadcms/ui/rsc#UploadDropzoneWidget',
      fields: sanitizeFields({
        config: config as unknown as Config,
        existingFieldNames: new Set(),
        fields: [
          {
            name: 'excludedCollections',
            type: 'select',
            admin: {
              components: {
                Field: '@payloadcms/ui#UploadDropzoneCollectionsField',
              },
            },
            hasMany: true,
            label: ({ t }) => t('general:collections'),
            options: uploadCollections.map((collection) => ({
              label: collection.labels?.plural || collection.slug,
              value: collection.slug,
            })),
          },
        ],
        parentIsLocalized: false,
        richTextSanitizers,
        validRelationships,
      }),
      label: ({ t }) => t('dashboard:widgetUploadFiles'),
      minWidth: 'x-small',
    })
  }
  dashboard.defaultLayout ??= [
    {
      widgetSlug: 'welcome',
      width: 'full',
    } satisfies WidgetInstance,
    {
      widgetSlug: 'activity',
      width: 'full',
    } satisfies WidgetInstance,
    {
      widgetSlug: 'collections',
      width: 'full',
    } satisfies WidgetInstance,
  ]
}

export const sanitizeConfig = (incomingConfig: Config): SanitizedConfig => {
  const configWithDefaults = addDefaultsToConfig(incomingConfig)

  // RFC 6265 cookie names use HTTP token characters.
  if (
    typeof configWithDefaults.cookiePrefix !== 'string' ||
    /[^\w!#$%&'*+.^`|~-]/.test(configWithDefaults.cookiePrefix)
  ) {
    throw new InvalidConfiguration(
      '`cookiePrefix` must contain only valid cookie-name characters; whitespace is not allowed.',
    )
  }

  const { duration, safetyBuffer } = configWithDefaults.jobs!.processingLease!
  if (!(safetyBuffer! >= 0 && safetyBuffer! < duration!)) {
    throw new InvalidConfiguration(
      '`jobs.processingLease.safetyBuffer` must be non-negative and less than `jobs.processingLease.duration`.',
    )
  }

  if (!supportedPasswordHashIterations.includes(configWithDefaults.auth!.passwordHashIterations!)) {
    throw new InvalidConfiguration(
      `\`auth.passwordHashIterations\` must be one of ${supportedPasswordHashIterations.join(', ')}.`,
    )
  }

  const config: Partial<SanitizedConfig> = sanitizeAdminConfig(configWithDefaults)

  if (!config.endpoints) {
    config.endpoints = []
  }

  if (configWithDefaults.collections?.some(({ upload }) => upload)) {
    config.endpoints.push(uploadInstructionsEndpoint, ...stagedUploadEndpoints)
  }

  for (const endpoint of authRootEndpoints) {
    config.endpoints.push(endpoint)
  }

  if (config.localization) {
    // clone localization config so to not break everything
    const firstLocale = config.localization.locales[0]
    if (typeof firstLocale === 'string') {
      config.localization.localeCodes = [
        ...(config.localization as unknown as LocalizationConfigWithNoLabels).locales,
      ]

      // is string[], so convert to Locale[]
      config.localization.locales = (
        config.localization as unknown as LocalizationConfigWithNoLabels
      ).locales.map((locale) => ({
        code: locale,
        label: locale,
        rtl: false,
        toString: () => locale,
      }))
    } else {
      // is Locale[], so convert to string[] for localeCodes
      config.localization.localeCodes = config.localization.locales.map((locale) => locale.code)

      config.localization.locales = (
        config.localization as LocalizationConfigWithLabels
      ).locales.map((locale) => ({
        ...locale,
        toString: () => locale.code,
      }))
    }

    // Default fallback to true if not provided
    config.localization.fallback = config.localization?.fallback ?? true
  }

  const i18nConfig: SanitizedConfig['i18n'] = {
    fallbackLanguage: 'en',
    supportedLanguages: {
      en,
    },
    translations: {},
  }

  if (incomingConfig?.i18n) {
    i18nConfig.supportedLanguages =
      incomingConfig.i18n?.supportedLanguages || i18nConfig.supportedLanguages

    const supportedLangKeys = <AcceptedLanguages[]>Object.keys(i18nConfig.supportedLanguages)
    const fallbackLang = incomingConfig.i18n?.fallbackLanguage || i18nConfig.fallbackLanguage

    i18nConfig.fallbackLanguage = supportedLangKeys.includes(fallbackLang)
      ? fallbackLang
      : supportedLangKeys[0]!
    i18nConfig.translations =
      (incomingConfig.i18n?.translations as SanitizedConfig['i18n']['translations']) ||
      i18nConfig.translations
  }

  config.i18n = i18nConfig

  const richTextSanitizers: RichTextSanitizer[] = []

  const schedulePublishCollections: CollectionSlug[] = []

  const queryPresetsCollections: CollectionSlug[] = []

  const schedulePublishGlobals: GlobalSlug[] = []

  const collectionSlugs = new Set<CollectionSlug>()

  const validRelationships = [
    ...(config.collections?.map((c) => c.slug) ?? []),
    jobsCollectionSlug,
    lockedDocumentsCollectionSlug,
    preferencesCollectionSlug,
  ]

  const dashboardWidgets = config.admin?.dashboard?.widgets ?? ([] as Widget[])

  for (const widget of dashboardWidgets) {
    if (widget.fields?.length) {
      widget.fields = sanitizeFields({
        config: config as unknown as Config,
        existingFieldNames: new Set(),
        fields: widget.fields,
        parentIsLocalized: false,
        richTextSanitizers,
        validRelationships,
      })
    }
  }

  /**
   * Blocks sanitization needs to happen before collections, as collection/global join field sanitization needs config.blocks
   * to be populated with the sanitized blocks
   */
  config.blocks = []

  if (incomingConfig.blocks?.length) {
    for (const block of incomingConfig.blocks) {
      const sanitizedBlock = block

      if (sanitizedBlock._sanitized === true) {
        continue
      }
      sanitizedBlock._sanitized = true

      sanitizedBlock.fields = sanitizedBlock.fields.concat(baseBlockFields)

      sanitizedBlock.labels = !sanitizedBlock.labels
        ? formatLabels(sanitizedBlock.slug)
        : sanitizedBlock.labels

      sanitizedBlock.fields = sanitizeFields({
        config: config as unknown as Config,
        existingFieldNames: new Set(),
        fields: sanitizedBlock.fields,
        parentIsLocalized: false,
        richTextSanitizers,
        validRelationships,
      })

      const flattenedSanitizedBlock = flattenBlock({ block })

      config.blocks.push(flattenedSanitizedBlock)
    }
  }

  // Track orderable join fields during sanitization
  const orderableJoins: OrderableJoinInfo[] = []

  // Must be resolved before the sanitizeCollection loop below, which performs
  // `_branch` field injection and unique-index rewriting, and after the default
  // user collection has been injected above so auth detection sees it.
  const branching = sanitizeBranchingConfig(config as unknown as Config)
  config.branching = branching
  const readOnlySharedContent = branching.scope && branching.scope.sharedContent !== 'main'

  for (let i = 0; i < config.collections!.length; i++) {
    if (collectionSlugs.has(config.collections![i]!.slug)) {
      throw new DuplicateCollection('slug', config.collections![i]!.slug)
    }

    collectionSlugs.add(config.collections![i]!.slug)

    const draftsConfig = config.collections![i]?.versions?.drafts

    if (typeof draftsConfig === 'object' && draftsConfig.schedulePublish) {
      schedulePublishCollections.push(config.collections![i]!.slug)
    }

    if (config.collections![i]!.enableQueryPresets) {
      queryPresetsCollections.push(config.collections![i]!.slug)

      if (!validRelationships.includes(queryPresetsCollectionSlug)) {
        validRelationships.push(queryPresetsCollectionSlug)
      }
    }

    if (branching.branchableCollections.has(config.collections![i]!.slug)) {
      // Mutates the collection in place. Must run before sanitizeCollection
      // below, which flattens fields and resolves compound indexes.
      injectBranchFields(config.collections![i] as unknown as CollectionConfig)
    } else if (readOnlySharedContent) {
      const collection = config.collections![i]!
      if (
        !corePayloadCollectionSlugs.some((slug) => slug === collection.slug) &&
        collection.slug !== config.kv?.kvCollection?.slug
      ) {
        protectSharedCollection({ collection })
      }
    }

    config.collections![i] = sanitizeCollection(
      config as unknown as Config,
      config.collections![i]!,
      richTextSanitizers,
      validRelationships,
      orderableJoins,
    )
  }

  // Process orderable features after all collections are sanitized
  const fieldsToAdd = new Map<SanitizedCollectionConfig, string[]>()
  const joinFieldPathsByCollection = new Map<string, Map<string, string>>()

  // Handle collection.orderable
  for (const collection of config.collections!) {
    if (collection.orderable) {
      const currentFields = fieldsToAdd.get(collection) || []
      fieldsToAdd.set(collection, [...currentFields, '_order'])
      collection.defaultSort = collection.defaultSort ?? '_order'
    }
  }

  // Handle orderable join fields (tracked during sanitization)
  for (const joinInfo of orderableJoins) {
    const targetCollection = config.collections!.find(
      (c) => c.slug === joinInfo.targetCollectionSlug,
    )
    if (targetCollection) {
      const currentFields = fieldsToAdd.get(targetCollection) || []
      fieldsToAdd.set(targetCollection, [...currentFields, joinInfo.orderFieldName])

      const currentJoinFieldPaths =
        joinFieldPathsByCollection.get(targetCollection.slug) || new Map<string, string>()
      currentJoinFieldPaths.set(joinInfo.orderFieldName, joinInfo.joinFieldOn)
      joinFieldPathsByCollection.set(targetCollection.slug, currentJoinFieldPaths)
    }
  }

  // Add fields, hooks, and update flattenedFields
  for (const [collection, orderableFields] of fieldsToAdd) {
    addOrderableFieldsAndHook(
      collection,
      config as unknown as Config,
      orderableFields,
      joinFieldPathsByCollection,
    )
    // Regenerate flattenedFields since we added new fields
    collection.flattenedFields = flattenAllFields({ fields: collection.fields })
  }

  // Add endpoint if any orderable features exist
  if (fieldsToAdd.size > 0) {
    addOrderableEndpoint(config as SanitizedConfig, joinFieldPathsByCollection)
  }

  if (config.globals!.length > 0) {
    for (let i = 0; i < config.globals!.length; i++) {
      if (hasScheduledPublishEnabled(config.globals![i]!)) {
        schedulePublishGlobals.push(config.globals![i]!.slug)
      }

      if (branching.branchableGlobals.has(config.globals![i]!.slug)) {
        injectGlobalBranchFields(config.globals![i] as unknown as GlobalConfig)
      } else if (readOnlySharedContent) {
        protectSharedGlobal({ global: config.globals![i]! })
      }

      config.globals![i] = sanitizeGlobal(
        config as unknown as Config,
        config.globals![i]!,
        richTextSanitizers,
        validRelationships,
      )
    }
  }

  // Resolve hierarchy relationships across collections (also adds sidebar tabs)
  resolveHierarchyCollections(config as unknown as Config)

  assertValidSidebarTabs({ config: config as unknown as Config })

  if (schedulePublishCollections.length || schedulePublishGlobals.length) {
    ;((config.jobs ??= {} as SanitizedJobsConfig).tasks ??= []).push(
      getSchedulePublishTask({
        authCollectionSlugs: config
          .collections!.filter(({ auth }) => Boolean(auth))
          .map(({ slug }) => slug),
        collections: schedulePublishCollections,
        globals: schedulePublishGlobals,
      }),
    )
  }

  // Registered whenever branching is on, so a branch can always be scheduled. Like
  // scheduled publish, it only ever fires if the jobs queue is actually running.
  if (branching.enabled) {
    ;((config.jobs ??= {} as SanitizedJobsConfig).tasks ??= []).push(
      getScheduleMergeTask({
        authCollectionSlugs: config
          .collections!.filter(({ auth }) => Boolean(auth))
          .map(({ slug }) => slug),
        scoped: Boolean(branching.scope),
      }),
    )
  }

  ;(config.jobs ??= {} as SanitizedJobsConfig).enabled = Boolean(
    (Array.isArray(configWithDefaults.jobs?.tasks) && configWithDefaults.jobs?.tasks?.length) ||
    (Array.isArray(configWithDefaults.jobs?.workflows) &&
      configWithDefaults.jobs?.workflows?.length),
  )
  config.jobs.hasConcurrency = Boolean(
    config.jobs.tasks?.some((task) => task.concurrency) ||
    config.jobs.workflows?.some((workflow) => workflow.concurrency),
  )

  // Need to add default jobs collection before locked documents collections
  if (config.jobs.enabled) {
    // Check for schedule property in both tasks and workflows
    const hasScheduleProperty =
      (config?.jobs?.tasks?.length && config.jobs.tasks.some((task) => task.schedule)) ||
      (config?.jobs?.workflows?.length &&
        config.jobs.workflows.some((workflow) => workflow.schedule))

    if (hasScheduleProperty) {
      config.jobs.scheduling = true
    }

    // Add payload-jobs-stats global for tracking job system metadata.
    ;(config.globals ??= []).push(
      sanitizeGlobal(
        config as unknown as Config,
        getJobStatsGlobal(),
        richTextSanitizers,
        validRelationships,
      ),
    )

    let defaultJobsCollection = getDefaultJobsCollection(config.jobs)

    if (typeof config.jobs.jobsCollectionOverrides === 'function') {
      defaultJobsCollection = config.jobs.jobsCollectionOverrides({
        defaultJobsCollection,
      })
    }
    const sanitizedJobsCollection = sanitizeCollection(
      config as unknown as Config,
      defaultJobsCollection,
      richTextSanitizers,
      validRelationships,
    )

    ;(config.collections ??= []).push(sanitizedJobsCollection)
  }

  if (branching.enabled) {
    // Registered after user collections are sanitized so the polymorphic `doc`
    // relationship on the changeset registry can reference the resolved
    // branchable set. All are hard-excluded from branching themselves.
    for (const branchCollection of [
      getBranchesCollection(branching),
      getBranchChangesCollection(config as unknown as Config),
      getBranchMergesCollection(branching),
    ]) {
      validRelationships.push(branchCollection.slug)

      configWithDefaults.collections!.push(
        sanitizeCollection(
          config as unknown as Config,
          branchCollection,
          richTextSanitizers,
          validRelationships,
        ),
      )
    }
  }

  const lockedDocumentsCollection = getLockedDocumentsCollection(config as unknown as Config)

  if (lockedDocumentsCollection) {
    configWithDefaults.collections!.push(
      sanitizeCollection(
        config as unknown as Config,
        lockedDocumentsCollection,
        richTextSanitizers,
        validRelationships,
      ),
    )
  }

  const segmentedUploadCollections = configWithDefaults.collections!.filter(
    ({ upload }) => typeof upload === 'object' && upload.uploadInstructions?.segmented,
  )

  if (segmentedUploadCollections.length) {
    // Resolve transfer preferences per collection so the Admin can read them from client config.
    for (const collection of segmentedUploadCollections) {
      if (typeof collection.upload === 'object') {
        collection.upload.transfer = {
          ...configWithDefaults.upload?.transfer,
          ...collection.upload.transfer,
        }
      }
    }

    configWithDefaults.collections!.push(
      sanitizeCollection(
        config as unknown as Config,
        getUploadSessionsCollection(),
        richTextSanitizers,
        validRelationships,
      ),
    )
  }

  configWithDefaults.collections!.push(
    sanitizeCollection(
      config as unknown as Config,
      getPreferencesCollection(config as unknown as Config),
      richTextSanitizers,
      validRelationships,
    ),
  )

  const migrations = sanitizeCollection(
    config as unknown as Config,
    migrationsCollection,
    richTextSanitizers,
    validRelationships,
  )

  // @ts-expect-error indexSortableFields is only valid for @payloadcms/db-mongodb
  if (config?.db?.indexSortableFields) {
    migrations.indexes = [
      {
        fields: ['batch', 'name'],
        unique: false,
      },
    ]
  }
  configWithDefaults.collections!.push(migrations)

  if (queryPresetsCollections.length > 0) {
    configWithDefaults.collections!.push(
      sanitizeCollection(
        config as unknown as Config,
        getQueryPresetsConfig(config as unknown as Config),
        richTextSanitizers,
        validRelationships,
      ),
    )
  }

  addDefaultDashboardWidgets({
    config,
    richTextSanitizers,
    validRelationships,
  })

  if (config.serverURL !== '') {
    config.csrf!.push(config.serverURL!)
  }

  if (!config.storage) {
    config.storage = []
  }

  if (!config.upload) {
    config.upload = { adapters: [], transformers: [] }
  }

  config.upload.adapters = Array.from(
    new Set(config.collections!.map((c) => c.upload?.adapter).filter(Boolean) as string[]),
  )
  config.upload.transformers = config.upload.transformers ?? []

  // Pass through the email config as is so adapters don't break
  if (incomingConfig.email) {
    config.email = incomingConfig.email
  }

  if (typeof incomingConfig.editor === 'function') {
    config.editor = incomingConfig.editor({
      config: config as SanitizedConfig,
      isRoot: true,
      parentIsLocalized: false,
    })
  }

  if (config.llmInstructions !== false) {
    const instructionsCollection = addLLMInstructions({ config: config as SanitizedConfig })

    config.collections!.push(
      sanitizeCollection(
        config as unknown as Config,
        instructionsCollection,
        richTextSanitizers,
        validRelationships,
      ),
    )
  }

  for (const sanitizeRichText of richTextSanitizers) {
    sanitizeRichText(config as SanitizedConfig)
  }

  return config as SanitizedConfig
}
