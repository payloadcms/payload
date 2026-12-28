import type { PluginDefaultTranslationsObject, PluginLanguage } from '../types.js'

export const svTranslations: PluginDefaultTranslationsObject = {
  'plugin-multi-tenant': {
    'assign-tenant-button-label': 'Tilldela klientorganisation',
    'assign-tenant-modal-title': 'Tilldela "{{title}}"',
    'field-assignedTenant-label': 'Tilldelad klientorganisation',
    'nav-tenantSelector-label': 'Filtrera efter klientorganisation',
  },
}

export const sv: PluginLanguage = {
  dateFNSKey: 'sv',
  translations: svTranslations,
}
