// 事项表的规矩：写了内容才算事项，算事项才有编号。这里只算该怎么整理，不联网。

import { isSpare, type Row } from './table'

const isOver = (r: Row) => r.state.text === '已完成' || r.state.text === '已撤回'
const isFilled = (r: Row) => !r.topic.isBlank && r.who.mentions.length > 0
/** 编号里的数，不是 T1 这种写法就是 0。 */
const numberOf = (no: string) => Number(/^T(\d+)$/i.exec(no)?.[1] ?? 0)
/** 手写的 1、2。再长的多半是别处的单号。 */
const digitsOf = (no: string) => (/^\d{1,3}$/.test(no) ? Number(no) : 0)
/** 该有 T 编号却没写对的：空着、1、T3a。写成别的（比如别处的单号）是有意的，换掉就丢了。 */
const isMisnumbered = (no: string) => /^(\d{1,3}|T?\d{1,3}[a-z])?$/i.test(no)
/** 是不是同一件事：事项和办的人都一样，多半是复制来当模板、还没改。派给两个人的是两件。 */
const keyOf = (r: Row) => `${r.topic.text}|${r.who.mentions[0]?.id ?? r.who.text}`
/** 同一张表里编号相同的行。两张表各编各的，不算撞号。 */
const groupsOf = (rows: Row[]) => {
  const groups = new Map<string, Row[]>()
  for (const r of rows) if (!isSpare(r) && numberOf(r.no)) groups.set(`${r.table}#${numberOf(r.no)}`, [...(groups.get(`${r.table}#${numberOf(r.no)}`) ?? []), r])
  return groups
}
/** 一个编号归哪件事：记着那一行和它的内容。 */
export type Holder = { row: string; key: string }
/**
 * 每个编号归哪件事，行删了也记着。
 * 内容一样的就是它（剪切粘贴会换行 id）；没有一样的，看是不是同一行，或 isMoved 认出来是搬过去的；都不是就是别的事写了这个号，不改记录。
 * 原来那件还在表里、换了别的号的，是有人特意改的，听人的。
 */
export const holdersIn = (rows: Row[], old: Record<string, Holder>, isMoved: (r: Row) => boolean) => {
  const holders = { ...old }
  for (const [at, same] of groupsOf(rows)) {
    const was = old[at]
    const isGivenUp = was && rows.some(r => r.id === was.row && !same.includes(r))
    const alike = was ? same.filter(r => keyOf(r) === was.key) : []
    const it = (was && !(isGivenUp && alike.length === 0))
      ? (alike[0] ?? same.find(r => r.id === was.row || isMoved(r)))
      : new Set(same.map(keyOf)).size === 1 ? same[0] : undefined
    if (it) holders[at] = { row: it.id, key: keyOf(it) }
    else if (isGivenUp) delete holders[at]
  }
  return holders
}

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
  /** 不敢替人定的：撞了号又分不清是谁的，要改编号的那一行挂着评论，或和别的行是同一件、不知道是不是模板。 */
  stuck: { row: Row; why: 'same' | 'comment' | 'twin' }[]
}

/** 该怎么整理。top 是用过的最大编号，holders 是每个编号归哪件事：别的事写了这个号，就换一个。 */
export const tidyOf = (rows: Row[], top: number, holders: Record<string, Holder>): Tidy => {
  const real = rows.filter(r => !isSpare(r))
  const isWanted = (r: Row) => isFilled(r) && !isOver(r)
  // 评论挂在编号上，改了就没地方挂。
  const canChange = (r: Row) => r.threads.length === 0 && r.mark.blocks.length === 1 && (r.mark.isBlank || r.mark.isPlain)
  const taken = new Set(real.map(r => numberOf(r.no)).filter(Boolean))
  const numbers: Tidy['numbers'] = []
  const stuck: Tidy['stuck'] = []
  const later: Row[] = []
  for (const [i, r] of real.entries()) {
    if (numberOf(r.no) || !isMisnumbered(r.no) || !isWanted(r)) continue
    const twins = real.filter(x => x !== r && x.table === r.table && !isOver(x) && keyOf(x) === keyOf(r))
    if (twins.length > 0) {
      if (twins.some(x => numberOf(x.no) > 0 || real.indexOf(x) < i)) stuck.push({ row: r, why: 'twin' })
      continue
    }
    const n = digitsOf(r.no)
    if (!canChange(r)) stuck.push({ row: r, why: 'comment' })
    else if (n > top && !taken.has(n)) {
      taken.add(n)
      numbers.push({ row: r, no: `T${n}` })
    } else later.push(r)
  }
  for (const [at, same] of groupsOf(rows)) {
    const holder = holders[at]
    if (!holder && new Set(same.map(keyOf)).size === 1) continue
    const others = same.filter(r => isWanted(r) && keyOf(r) !== holder?.key)
    // 分不清的，一个编号只说一次。
    if (!holder) stuck.push(...others.slice(-1).map(row => ({ row, why: 'same' as const })))
    else for (const r of others) canChange(r) ? later.push(r) : stuck.push({ row: r, why: 'comment' })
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
