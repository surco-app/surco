type Param = string | number

interface Where {
  where: string
  params: Param[]
}

interface Rule {
  col: unknown
  con: unknown
  param: unknown
}

const TEXT_COLUMNS = new Set(['album', 'artist', 'comment', 'genre', 'label', 'title'])

const NUMBER_COLUMNS: Readonly<Record<string, string>> = {
  'ROUND(bpmAnalyzed)': 'ROUND(t.bpmAnalyzed)',
  year: 't.year',
  length: 't.length',
  'IFNULL(rating, 0)': 'IFNULL(t.rating, 0)',
  dateAdded: 't.dateAdded',
}

const COMPARISONS = new Set(['>', '<', '='])
const INTEGER = /^-?\d+$/

// Engine writes the LIKE pattern with its % already placed, so BEGINSWITH and ENDSWITH
// are the same LIKE as the plain one.
const LIKE_OPERATORS: Readonly<Record<string, string>> = {
  LIKE: 'LIKE',
  'NOT LIKE': 'NOT LIKE',
  BEGINSWITH: 'LIKE',
  ENDSWITH: 'LIKE',
}

function quoted(param: string): string | null {
  const found = param.match(/^'((?:[^']|'')*)'$/)
  return found ? found[1].replace(/''/g, "'") : null
}

function integer(param: string): number | null {
  if (!INTEGER.test(param)) return null
  const value = Number(param)
  return Number.isSafeInteger(value) ? value : null
}

function integers(list: string[]): number[] | null {
  const values = list.map(integer)
  return values.every((value) => value !== null) ? (values as number[]) : null
}

function textRule(column: string, con: string, param: string): Where | null {
  const expression = `t.${column}`
  const text = quoted(param)
  if (text === null) return null
  if (Object.hasOwn(LIKE_OPERATORS, con))
    return { where: `${expression} ${LIKE_OPERATORS[con]} ? ESCAPE '\\'`, params: [text] }
  if (con === '=' || con === '!=') return { where: `${expression} ${con} ?`, params: [text] }
  // The quoted 'true' or 'false' Engine writes after IS and IS NOT carries no meaning.
  if (con === 'IS') return { where: `(${expression} IS NULL OR ${expression} = '')`, params: [] }
  if (con === 'IS NOT')
    return { where: `(${expression} IS NOT NULL AND ${expression} <> '')`, params: [] }
  return null
}

function numberRule(expression: string, con: string, param: string): Where | null {
  if (COMPARISONS.has(con)) {
    const value = integer(param)
    return value === null ? null : { where: `${expression} ${con} ?`, params: [value] }
  }
  if (con === 'BETWEEN') {
    const bounds = integers(param.split(' AND '))
    return bounds?.length === 2 ? { where: `${expression} BETWEEN ? AND ?`, params: bounds } : null
  }
  return null
}

function keyRule(con: string, param: string): Where | null {
  if (con === '=') return numberRule('t.key', con, param)
  const list = con === 'IN' ? param.match(/^\((.*)\)$/) : null
  const values = list ? integers(list[1].split(',')) : null
  if (!values) return null
  return { where: `t.key IN (${values.map(() => '?').join(', ')})`, params: values }
}

// A track Engine never analysed has NULL here, and the Grid exists rule counts it as false.
function analyzedRule(con: string, param: string): Where | null {
  if (con !== '=' || (param !== 'true' && param !== 'false')) return null
  return { where: 'IFNULL(t.isAnalyzed, 0) = ?', params: [param === 'true' ? 1 : 0] }
}

function translate({ col, con, param }: Rule): Where | null {
  if (typeof col !== 'string' || typeof con !== 'string' || typeof param !== 'string') return null
  if (TEXT_COLUMNS.has(col)) return textRule(col, con, param)
  if (col === 'fileType') return con === 'LIKE' ? textRule(col, con, param) : null
  if (Object.hasOwn(NUMBER_COLUMNS, col)) return numberRule(NUMBER_COLUMNS[col], con, param)
  if (col === 'key') return keyRule(con, param)
  if (col === 'isAnalyzed') return analyzedRule(con, param)
  return null
}

function parse(rules: string): { match: unknown; rules: unknown[] } | null {
  let document: unknown
  try {
    document = JSON.parse(rules)
  } catch {
    return null
  }
  if (typeof document !== 'object' || document === null) return null
  const { match, rules: list } = document as { match?: unknown; rules?: unknown }
  return Array.isArray(list) ? { match, rules: list } : null
}

const isRule = (value: unknown): value is Rule => typeof value === 'object' && value !== null

// 'stems' is not a column: Engine computes it from its own .stems files, which Surco cannot,
// so the list is shown but stays empty rather than showing tracks Engine would not.
export function engineSmartListContent(rules: string): Where | 'stems' | null {
  const parsed = parse(rules)
  if (!parsed || parsed.rules.length === 0) return null
  if (parsed.match !== 'all' && parsed.match !== 'one') return null
  const parts: Where[] = []
  let stems = false
  for (const rule of parsed.rules) {
    if (!isRule(rule)) return null
    if (rule.col === 'stemsStatus') {
      if (rule.con !== '=' || (rule.param !== 'true' && rule.param !== 'false')) return null
      stems = true
      continue
    }
    const part = translate(rule)
    if (!part) return null
    parts.push(part)
  }
  if (stems) return 'stems'
  return {
    where: parts.map((part) => `(${part.where})`).join(parsed.match === 'all' ? ' AND ' : ' OR '),
    params: parts.flatMap((part) => part.params),
  }
}
