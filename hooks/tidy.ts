// 事项表的规矩：写了内容才算事项，算事项才有编号。这里只算该怎么整理，不联网。

import { isSpare, type Row } from './table'

const isOver = (r: Row) => r.state.text === '已完成' || r.state.text === '已撤回'
const isFilled = (r: Row) => !r.topic.isBlank && r.who.mentions.length > 0
/** 编号里的数，不是 T1 这种写法就是 0。 */
const numberOf = (no: string) => Number(/^T(\d+)$/i.exec(no)?.[1] ?? 0)
/** 手写的 1、2。 */
const digitsOf = (no: string) => (/^\d{1,6}$/.test(no) ? Number(no) : 0)

/** 用过的最大编号。空行不占号；old 是以前见过的，行删了号也不再用。 */
export const topOf = (rows: Row[], old = 0) => Math.max(old, ...rows.filter(r => !isSpare(r)).map(r => numberOf(r.no)))
/** 新加一件用什么编号：手写的 1、2 还没整理，也让开。 */
export const nextNo = (rows: Row[], old?: number) => `T${Math.max(topOf(rows, old), ...rows.filter(r => !isSpare(r)).map(r => digitsOf(r.no))) + 1}`

/** 一张表里多出来的空行：只有表尾那行、又没写编号的留着。needsOne 是去掉之后要补一行新的。 */
export const sparesIn = (rows: Row[], table: string): { extra: Row[]; needsOne: boolean } => {
  const own = rows.filter(r => r.table === table)
  const spares = own.filter(isSpare)
  const last = own.at(-1)
  const kept = last && isSpare(last) && !last.no ? last : undefined
  return { extra: spares.filter(r => r !== kept), needsOne: !kept && spares.length > 0 }
}

export type Tidy = {
  /** 要换编号的行。 */
  numbers: { row: Row; no: string }[]
  /** 每张表去掉哪几行空的，要不要在表尾补一行。 */
  spares: { table: string; extra: Row[]; needsOne: boolean }[]
  /** 编号和别的行一样，又不敢替人定的。 */
  stuck: Row[]
}

/** 该怎么整理。top 是用过的最大编号，born 是每一行第一次见到的时间：编号撞了，后来的换。 */
export const tidyOf = (rows: Row[], top: number, born: Record<string, number>): Tidy => {
  const real = rows.filter(r => !isSpare(r))
  // 评论挂在编号上，改了就没地方挂。
  const canChange = (r: Row) => isFilled(r) && !isOver(r) && r.threads.length === 0 && r.mark.blocks.length === 1 && (r.mark.isBlank || r.mark.isPlain)
  const taken = new Set(real.map(r => numberOf(r.no)).filter(Boolean))
  const numbers: Tidy['numbers'] = []
  const stuck: Row[] = []
  const later: Row[] = []
  for (const r of real) {
    if (numberOf(r.no) || !canChange(r)) continue
    const n = digitsOf(r.no)
    if (n > top && !taken.has(n)) {
      taken.add(n)
      numbers.push({ row: r, no: `T${n}` })
    } else later.push(r)
  }
  for (const n of new Set(real.map(r => numberOf(r.no)).filter(Boolean))) {
    const same = real.filter(r => numberOf(r.no) === n)
    if (same.length === 1) continue
    const at = (r: Row) => born[r.id] ?? Infinity
    const first = same.reduce((a, b) => (at(b) < at(a) ? b : a))
    // 事项也一样的，多半是复制来当模板、还没改。
    const others = same.filter(r => r !== first && r.topic.text !== first.topic.text)
    for (const r of others) (at(r) > at(first) && canChange(r) ? later : stuck).push(r)
  }
  let next = Math.max(top, ...taken)
  for (const r of later) numbers.push({ row: r, no: `T${++next}` })
  const spares = [...new Set(rows.map(r => r.table))].map(table => {
    const { extra, needsOne } = sparesIn(rows, table)
    // 手填用掉了那行空的，补一行：下拉框要照着它选。
    const isUsedUp = numbers.some(x => x.row.table === table && !x.row.no) && !rows.some(r => r.table === table && isSpare(r))
    return { table, extra, needsOne: needsOne || isUsedUp }
  }).filter(x => x.extra.length > 0 || x.needsOne)
  return { numbers, spares, stuck }
}
export const isTidy = ({ numbers, spares }: Tidy) => numbers.length === 0 && spares.length === 0
