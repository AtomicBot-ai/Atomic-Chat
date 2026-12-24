export type Sheet = { name: string; start?: [number, number]; rows: string[][] }
export type FilePackage = {
  sheets: Sheet[]
  entries: [string, number][]
  parts: [string, string][]
}

// Count delimiters outside quotes, including in spreadsheet exports that use
// a decimal comma. Keep quoted newlines, leading zeroes and trailing fields.
export function parseTable(text: string, tsv: boolean) {
  const separators = new Map([
    [',', 0],
    [';', 0],
    ['\t', 0],
  ])
  let quoted = false
  for (const c of text) {
    if (c === '"') quoted = !quoted
    if (quoted) continue
    if (c === '\r' || c === '\n') break
    if (separators.has(c)) separators.set(c, separators.get(c)! + 1)
  }
  const delimiter = tsv
    ? '\t'
    : [...separators].sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let count = 0
  quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted && c === '"' && text[i + 1] === '"') {
      value += '"'
      i++
    } else if (c === '"' && (quoted || !value)) quoted = !quoted
    else if (!quoted && (c === delimiter || c === '\r' || c === '\n')) {
      if (++count > 100000 || row.length >= 512) return null
      row.push(value)
      value = ''
      if (c !== delimiter) {
        rows.push(row)
        row = []
        if (c === '\r' && text[i + 1] === '\n') i++
      }
    } else value += c
  }
  if (quoted || row.length >= 512) return null
  if (value || row.length || text.endsWith('"')) rows.push([...row, value])
  return rows.length ? rows : null
}
