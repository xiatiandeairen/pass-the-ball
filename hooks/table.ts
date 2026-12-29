// 把文档工具返回的 XML 读成事项表、约定表、每一节的负责人和还没处理的建议。只认表头齐全的表。

export const STATES = ['未送达', '待补充', '待处理', '在办', '待确认', '已完成', '已撤回'] as const
export type State = (typeof STATES)[number]
const HEADERS = ['编号', '事项', '谁办', '状态', '回复', '最近更新'] as const
/** 约定的两张表：一人一行的职责表，和一人几行的事情表。 */
export const PACT_HEADERS = ['谁', '负责', '不负责', '确认'] as const
export const KIND_HEADERS = ['找谁', '哪类事', '要带什么'] as const
/** 以前的一张表。不再认它，只用来提醒文档主人换成新的。 */
const OLD_PACT_HEADERS = ['谁', '负责', '找我要带什么', '确认'] as const
/** 可以没有的两列：没写谁派的，就算文档主人派的。 */
export const BY_HEADER = '谁派的'
/** 文档太长时用来找这几张表的表头。 */
export const LANDMARKS = ['最近更新', '不负责', '要带什么'] as const
export const CONFIRMED = '已确认'
/** 约定里由本人写的几样，和它们的表头。bring 是某一类事要带什么，要连着类名说。 */
export const TERMS = { duty: '负责', not: '不负责', bring: '要带什么' } as const
export type Term = keyof typeof TERMS
/** 插件替人写的回复都以它开头，和本人说的分得开。 */
export const BY_AGENT = 'agent：'
/** 对方不要代答、要本人看时，回复格里写的话。写在文档里，换一台电脑也认得。 */
export const IN_PERSON = '找本人'
/** 先留着或被退回的又派出去、没说补了什么：不算有人回过话，办事人那边照样查缺。 */
export const AGAIN = '重新派出'
/** 派的人自己先留着、等补齐再派的，回复格以它开头：办的人还不知道有这件事，不能去打扰。 */
export const KEPT = '先留着：缺'

type El = { tag: string; attrs: Record<string, string>; kids: (El | string)[] }
export type Cell = { id: string; text: string; /** 图片、@ 和没被接受的建议都没有文字，但也算有内容。 */ isBlank: boolean; /** 只有文字，没有图片这些。 */ isPlain: boolean; isCommented: boolean; blocks: { id: string; h: string }[]; mentions: { name: string; id?: string; isSelf: boolean; /** 这个 @ 在文档里的位置，评论挂在它上面。 */ at: string }[]; enumId?: string }
export type Row = {
  id: string
  table: string
  /** 表里第几行，不算表头，从 1 数。 */
  line: number
  no: string
  topic: Cell
  /** 谁派的。 */
  by: Cell
  who: Cell
  state: Cell
  reply: Cell
  time: Cell
  /** 挂在这一行上的评论串。 */
  threads: string[]
}
/** 事情表里的一行：来找这个人的一类事，和要带什么。 */
export type Kind = { id: string; h: string; table: string; who: Cell; name: Cell; bring: Cell; threads: string[] }
/** 一个人的约定：职责表里他那一行，加上事情表里他的几行。 */
export type Pact = { id: string; table: string; who: Cell; duty: Cell; not: Cell; confirm: Cell; kinds: Kind[]; /** 挂在这几行上的评论串。 */ threads: string[] }
/** 写了负责人的一节。下面的小标题没另写负责人的，也归它。 */
export type Section = { id: string; title: string; owners: { name: string; isSelf: boolean }[]; /** 已定稿；没写状态的当作还在写。 */ isFinal: boolean; /** 挂在这一节正文上的评论串。 */ threads: string[] }
/** 一条还没被接受的建议。place 是它所在的节，没写负责人的取最近的标题。 */
export type Proposal = { id: string; by: string; name?: string; isSelf: boolean; at: number; change: string; /** 太长读不全的文档，不知道在哪，是空的。 */ place: string; title: string }
/** 一张事项表或约定表：表头按从左到右的顺序，加一行时照着排。options 是状态或确认那一列的下拉框。 */
export type Table = { id: string; heads: string[]; options?: string }
export type Page = { rev: number; hasChanges: boolean; hasTable: boolean; tables: Table[]; pactTables: Table[]; kindTables: Table[]; /** 约定还是以前那一张表。 */ hasOldPact?: boolean; /** 约定表下面的几条维护要求。 */ rules: string[]; isMisnamed?: boolean; isPartial?: boolean; owner?: { name?: string; id?: string; isSelf?: boolean }; rows: Row[]; pacts: Pact[]; /** 事情表里的每一行，不管归没归到人。 */ kinds: Kind[]; sections: Section[]; proposals: Proposal[] }

const decode = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#39);/g, (_, n: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", amp: '&' })[n] ?? '')

const parse = (xml: string): El => {
  const root: El = { tag: '', attrs: {}, kids: [] }
  const stack = [root]
  // 同一次编辑写下的块只有第一个带完整 id，后面的省略前缀。
  let prefix = ''
  for (const m of xml.matchAll(/<(\/?)([a-zA-Z-]+)((?:\s+[\w-]+='[^']*')*)\s*(\/?)>|([^<]+)/g)) {
    const [, isEnd, tag = '', rawAttrs = '', isEmpty, text] = m
    const top = stack.at(-1) ?? root
    if (text !== undefined) top.kids.push(decode(text))
    else if (isEnd) stack.length > 1 && stack.pop()
    else {
      const attrs = Object.fromEntries([...rawAttrs.matchAll(/([\w-]+)='([^']*)'/g)].map(a => [a[1], decode(a[2] ?? '')]))
      const id = /^([^.]*)(\.\d+)$/.exec(attrs.id ?? '')
      if (id?.[1]) prefix = id[1]
      else if (id) attrs.id = prefix + id[2]
      const el: El = { tag, attrs, kids: [] }
      top.kids.push(el)
      if (!isEmpty) stack.push(el)
    }
  }
  return root
}

// 还没被接受的新增建议不算正文。
const isProposed = (el: El) => el.tag === 'ins' || el.attrs.suggest === 'ins'
const all = (el: El, tag: string): El[] => el.kids.flatMap(k => (typeof k === 'string' || isProposed(k) ? [] : [...(k.tag === tag ? [k] : []), ...all(k, tag)]))
const textOf = (el: El): string => el.kids.map(k => (typeof k === 'string' ? k : isProposed(k) ? '' : k.tag === 'date' ? (k.attrs.value ?? '') : textOf(k))).join('')

const mentionsAsText = (el: El): string => el.kids.map(k => (typeof k === 'string' ? k : isProposed(k) ? '' : k.tag === 'mention' ? `@${k.attrs.name ?? ''}` : k.tag === 'date' ? (k.attrs.value ?? '') : mentionsAsText(k))).join('')

const isPlain = (el: El): boolean => el.kids.every(k => typeof k === 'string' || ((k.tag === 'paragraph' || k.tag === 'text') && isPlain(k)))
const isBlank = (el: El): boolean => isPlain(el) && !textOf(el).trim()

const cellOf = (el: El | undefined): Cell => ({
  id: el?.attrs.id ?? '',
  text: el ? textOf(el).replace(/\s+/g, ' ').trim() : '',
  isBlank: !el || isBlank(el),
  isPlain: !el || isPlain(el),
  isCommented: Boolean(el && all(el, 'comment').length),
  blocks: el ? all(el, 'paragraph').map(p => ({ id: p.attrs.id ?? '', h: p.attrs.h ?? '' })) : [],
  mentions: el ? all(el, 'mention').map(m => ({ name: m.attrs.name ?? m.attrs.label ?? '同事', id: m.attrs.user, isSelf: m.attrs.self === 'true', at: m.attrs.id ?? '' })) : [],
  enumId: el && all(el, 'dropdown')[0]?.attrs.enum,
})

/** 两格里 @ 的是不是同一个人。 */
const isSamePerson = (a: Cell, b: Cell) => {
  const [x, y] = [a.mentions[0], b.mentions[0]]
  return x !== undefined && y !== undefined && (x.id && y.id ? x.id === y.id : x.name === y.name)
}

/** 把事情表里的几行归到各人名下。同一个人写了几行职责的，算在第一行上；职责表里没有的人不算。 */
export const withKinds = (pacts: Pact[], kinds: Kind[]): Pact[] => {
  const ownerOf = (k: Kind) => pacts.find(p => isSamePerson(p.who, k.who))
  return pacts.map(p => {
    const own = kinds.filter(k => ownerOf(k) === p)
    return { ...p, kinds: own.filter(k => k.name.text), threads: [...p.threads, ...own.flatMap(k => k.threads)] }
  })
}

const optionsIn = (body: El[], column = -1) => body.map(r => cellOf(all(r, 'cell')[column]).enumId).find(Boolean)

/** 搜索结果里命中的表：只有 id 可用，行是折叠的。 */
export const tablesIn = (xml: string) => {
  const root = parse(xml)
  return { rev: Number(all(root, 'doc')[0]?.attrs.rev ?? 0), ids: all(root, 'table').flatMap(t => t.attrs.id ?? []) }
}

// 工具附带的说明和建议清单，不是文档里的内容。
const NOTES = ['pending-suggestions', 'suggestions']

/** 给 Claude 读的纯文字：标题带 #，表格一行一行，没被接受的建议不算。 */
export const plainText = (xml: string): string => {
  const line = (el: El): string[] => {
    if (isProposed(el) || NOTES.includes(el.tag)) return []
    if (el.tag === 'row') return [all(el, 'cell').map(c => mentionsAsText(c).replace(/\s+/g, ' ').trim()).join(' | ')]
    if (el.tag === 'paragraph') return [`${el.attrs.heading ? `${'#'.repeat(Number(el.attrs.heading) || 1)} ` : ''}${mentionsAsText(el)}`]
    return el.kids.flatMap(k => (typeof k === 'string' ? (k.trim() ? [k.trim()] : []) : line(k)))
  }
  return line(parse(xml)).filter(Boolean).join('\n')
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

/** 一条建议改了什么：收齐它在这一块里新增的、删掉的和只改样式的字。 */
const changesIn = (el: El, found: Map<string, Record<'ins' | 'del' | 'style', string[]>>) => {
  for (const k of el.kids) {
    if (typeof k === 'string') continue
    const n = k.attrs.s
    const how = k.tag === 'ins' || k.tag === 'del' ? k.tag : k.attrs.suggest === 'del' ? 'del' : k.attrs.suggest === 'ins' ? undefined : 'style'
    if (n === undefined || !how) {
      // 整段新增的，字在里面的 ins 里；先占个位，新增的是图片时也知道有这么一条。
      if (n !== undefined && !found.has(n)) found.set(n, { ins: [], del: [], style: [] })
      changesIn(k, found)
      continue
    }
    const one = found.get(n) ?? { ins: [], del: [], style: [] }
    one[how].push(flat(mentionsAsText(k)))
    found.set(n, one)
    if (k.attrs.suggest !== 'del') changesIn(k, found)
  }
}

const quoted = (parts: string[]) => {
  const text = parts.filter(Boolean).join(' … ')
  return text && `“${text.length > 24 ? `${text.slice(0, 24)}…` : text}”`
}
const changeText = ({ ins, del, style }: Record<'ins' | 'del' | 'style', string[]>) => {
  const [added, removed] = [quoted(ins), quoted(del)]
  if (added && removed) return `${removed}→${added}`
  return added ? `加上${added}` : removed ? `删掉${removed}` : quoted(style) ? `改${quoted(style)}的样式` : '改了一处'
}

/** 顺着标题往下走，算出每一节的负责人、挂在上面的评论，和每条建议落在哪一节。 */
const readSections = (blocks: El[], doc: El): Pick<Page, 'sections' | 'proposals'> => {
  const sections: Section[] = []
  const path: { level: number; id: string; title: string; section?: Section }[] = []
  const changes = new Map<string, { place: string; title: string; text: string }>()
  for (const [i, b] of blocks.entries()) {
    const level = isProposed(b) ? 0 : Number(b.attrs.heading ?? 0)
    if (level) {
      while ((path.at(-1)?.level ?? 0) >= level) path.pop()
      const here = { level, id: b.attrs.id ?? '', title: flat(textOf(b)), section: path.at(-1)?.section }
      const line = blocks.slice(i + 1).find(x => !isProposed(x) && !(x.tag === 'paragraph' && isBlank(x)))
      const owners = line?.tag === 'paragraph' && /^负责人\s*[:：]/.test(flat(textOf(line))) ? all(line, 'mention').map(m => ({ name: m.attrs.name ?? '同事', isSelf: m.attrs.self === 'true' })) : []
      if (line && owners.length > 0) sections.push((here.section = { id: here.id, title: here.title, owners, isFinal: textOf(line).includes('已定稿'), threads: [] }))
      path.push(here)
    }
    const here = path.at(-1)
    here?.section?.threads.push(...all(b, 'comment').flatMap(c => c.attrs.id ?? []))
    const found: Parameters<typeof changesIn>[1] = new Map()
    changesIn({ tag: '', attrs: {}, kids: [b] }, found)
    // 一条建议改了好几处的，算在第一处所在的节。
    for (const [n, one] of found) if (!changes.has(n)) changes.set(n, { place: here?.section?.id ?? here?.id ?? '', title: here?.section?.title ?? here?.title ?? '', text: changeText(one) })
  }
  const names = new Map(all(doc, 'mention').map(m => [m.attrs.user, m.attrs.name]))
  const proposals = all(doc, 's').flatMap((s): Proposal[] => {
    const change = changes.get(s.attrs.n ?? '')
    return change && s.attrs.id ? [{ id: s.attrs.id, by: s.attrs.by ?? '', name: names.get(s.attrs.by), isSelf: s.attrs.mine === '1', at: Date.parse(s.attrs.at ?? '') || 0, change: change.text, place: change.place, title: change.title }] : []
  })
  return { sections, proposals }
}

export const readPage = (xml: string, sinceRev?: number): Page => {
  const root = parse(xml)
  const doc = all(root, 'doc')[0] ?? root
  const blocks = doc.kids.filter((k): k is El => typeof k !== 'string' && !NOTES.includes(k.tag))
  const rev = Number(doc.attrs.rev ?? 0)
  if (sinceRev !== undefined && doc.attrs.since !== 'unavailable' && blocks.every(b => b.tag === 'gap')) return { rev, hasChanges: false, hasTable: false, tables: [], pactTables: [], kindTables: [], rules: [], rows: [], pacts: [], kinds: [], sections: [], proposals: [] }

  const firstTable = blocks.findIndex(b => b.tag === 'table')
  const byline = blocks.slice(0, Math.max(0, firstTable)).flatMap(b => all(b, 'mention'))[0]
  const tables: Table[] = []
  const pactTables: Table[] = []
  const kindTables: Table[] = []
  let isMisnamed = false
  let hasOldPact = false
  const pacts: Pact[] = []
  const kinds: Kind[] = []
  const rows = all(doc, 'table').flatMap(table => {
    const [head, ...body] = table.kids.filter((k): k is El => typeof k !== 'string' && k.tag === 'row' && !isProposed(k))
    const names = head ? all(head, 'cell').map(c => textOf(c).trim()) : []
    const pactAt = PACT_HEADERS.map(h => names.indexOf(h))
    if (!pactAt.includes(-1)) {
      pactTables.push({ id: table.attrs.id ?? '', heads: names, options: optionsIn(body, pactAt[3]) })
      for (const r of body) {
        const cells = all(r, 'cell')
        const [who, duty, not, confirm] = pactAt.map(n => cellOf(cells[n]))
        if (who && duty && not && confirm) pacts.push({ id: r.attrs.id ?? '', table: table.attrs.id ?? '', who, duty, not, confirm, kinds: [], threads: all(r, 'comment').flatMap(c => c.attrs.id ?? []) })
      }
      return []
    }
    const kindAt = KIND_HEADERS.map(h => names.indexOf(h))
    if (!kindAt.includes(-1)) {
      kindTables.push({ id: table.attrs.id ?? '', heads: names })
      for (const r of body) {
        const cells = all(r, 'cell')
        const [who, name, bring] = kindAt.map(n => cellOf(cells[n]))
        if (who && name && bring) kinds.push({ id: r.attrs.id ?? '', h: r.attrs.h ?? '', table: table.attrs.id ?? '', who, name, bring, threads: all(r, 'comment').flatMap(c => c.attrs.id ?? []) })
      }
      return []
    }
    if (OLD_PACT_HEADERS.every(h => names.includes(h))) {
      hasOldPact = true
      return []
    }
    const at = HEADERS.map(h => names.indexOf(h))
    if (at.includes(-1)) {
      // 对上四列以上才当成写错了表头的事项表，免得把别的表也报出来。
      isMisnamed ||= at.filter(n => n >= 0).length >= 4
      return []
    }
    tables.push({ id: table.attrs.id ?? '', heads: names, options: optionsIn(body, at[3]) })
    return body.flatMap((r, i): Row[] => {
      const cells = all(r, 'cell')
      const [no, topic, who, state, reply, time] = at.map(n => cellOf(cells[n]))
      if (!no || !topic || !who || !state || !reply || !time) return []
      return [{ id: r.attrs.id ?? '', table: table.attrs.id ?? '', line: i + 1, no: no.text, topic, by: cellOf(cells[names.indexOf(BY_HEADER)]), who, state, reply, time, threads: all(r, 'comment').flatMap(c => c.attrs.id ?? []) }]
    })
  })
  const pactAt = blocks.findLastIndex(b => b.tag === 'table' && [pactTables[0]?.id, kindTables[0]?.id].includes(b.attrs.id))
  const below = pactAt < 0 ? undefined : blocks.slice(pactAt + 1).find(b => !(b.tag === 'paragraph' && isBlank(b)))
  const rules = below?.tag === 'list' ? all(below, 'listItem').map(x => flat(mentionsAsText(x))).filter(Boolean) : []
  return { rev, hasChanges: true, hasTable: tables.length > 0, tables, pactTables, kindTables, hasOldPact, rules, isMisnamed, owner: byline && { name: byline.attrs.name, id: byline.attrs.user, isSelf: byline.attrs.self === 'true' }, rows, pacts: withKinds(pacts, kinds), kinds, ...readSections(blocks, doc) }
}
