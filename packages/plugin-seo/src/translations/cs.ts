import type { GenericTranslationsObject } from '@payloadcms/translations'

export const cs: GenericTranslationsObject = {
  $schema: './translation-schema.json',
  'plugin-seo': {
    almostThere: 'Skoro hotovo',
    autoGenerate: 'Generovat automaticky',
    bestPractices: 'osvědčené postupy',
    characterCount: '{{current}}/{{minLength}}-{{maxLength}} znaků, ',
    charactersLeftOver: 'zbývá {{characters}}',
    charactersToGo: 'ještě chybí {{characters}}',
    charactersTooMany: '{{characters}} navíc',
    checksPassing: '{{current}}/{{max}} kontrol úspěšně splněno',
    good: 'Dobré',
    imageAutoGenerationTip: 'Automatická generace načte vybraný hero obrázek.',
    lengthTipDescription:
      'Text by měl mít {{minLength}} až {{maxLength}} znaků. S psaním kvalitních meta popisů vám pomohou ',
    lengthTipTitle:
      'Text by měl mít {{minLength}} až {{maxLength}} znaků. S psaním kvalitních meta titulků vám pomohou ',
    missing: 'Chybí',
    noImage: 'Bez obrázku',
    preview: 'Náhled',
    previewDescription:
      'Přesný výsledek se může lišit v závislosti na obsahu a relevanci vyhledávání.',
    tooLong: 'Příliš dlouhé',
    tooShort: 'Příliš krátké',
  },
}
