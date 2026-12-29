const formulaStartPattern = /^(?:\s*[=+\-@＝＋－＠]|[\t\r\n])/u

// Cast only strings so negative numeric values keep their CSV representation.
export const escapeCSVFormulaString = (value: string): string =>
  formulaStartPattern.test(value) ? `'${value}` : value

// Reverts `escapeCSVFormulaString`, so that values keep their text when an export is imported again.
export const unescapeCSVFormulaString = (value: string): string =>
  value.startsWith("'") && formulaStartPattern.test(value.slice(1)) ? value.slice(1) : value
