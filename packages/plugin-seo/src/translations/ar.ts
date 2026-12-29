import type { GenericTranslationsObject } from '@payloadcms/translations'

export const ar: GenericTranslationsObject = {
  $schema: './translation-schema.json',
  'plugin-seo': {
    almostThere: 'أوشكت على الانتهاء',
    autoGenerate: 'توليد تلقائي',
    bestPractices: 'أفضل الممارسات',
    characterCount: '{{current}}/{{minLength}}-{{maxLength}} أحرف، ',
    charactersLeftOver: '{{characters}} حرفًا متبقيًا',
    charactersToGo: '{{characters}} متبقية',
    charactersTooMany: '{{characters}} أكثر من اللازم',
    checksPassing: '{{current}}/{{max}} فحص ناجح',
    good: 'جيد',
    imageAutoGenerationTip: 'سيقوم التوليد التلقائي باسترجاع الصورة الرئيسية المحددة.',
    lengthTipDescription:
      'يجب أن يتراوح هذا بين {{minLength}} و{{maxLength}} حرفًا. للحصول على مساعدة في كتابة أوصاف ميتا ذات جودة، راجع ',
    lengthTipTitle:
      'يجب أن يتراوح هذا بين {{minLength}} و{{maxLength}} حرفًا. للحصول على مساعدة في كتابة عناوين ميتا ذات جودة، راجع ',
    missing: 'مفقود',
    noImage: 'لا توجد صورة',
    preview: 'معاينة',
    previewDescription: 'قد تختلف النتائج الدقيقة بناءً على المحتوى وملاءمة البحث.',
    tooLong: 'طويل جدًا',
    tooShort: 'قصير جدًا',
  },
}
