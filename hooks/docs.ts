// 和 claude.ai 打交道的部分：列文档、读表、读评论、改状态。不经过模型。

import type { EngineInterface } from 'claude-code'

import { cellAt, isSameCard, termsOf, type Draft, type Spot, type Terms } from './card'
import { AGAIN, BY_AGENT, BY_HEADER, CONFIRMED, isSpare, KEPT, LANDMARKS, plainText, readPage, tablesIn, withKinds, type Pact, type Page, type Row, type State, type Table } from './table'
import { isTidy, nextNo, sparesIn, tidyOf, type Tidy } from './tidy'
import { applyComments, applyPage, findRow, isOneLine, isActive, isConfirmed, isListening, isMyPact, newDoc, settle, type Doc, type Trouble, type Utterance } from './turn'
import { quoted } from './words'

const DOCS = 'claude.ai Claude Docs'
const ARTIFACTS = 'claude-artifacts'
// 实测 20 个请求同时发会有 3 个被拒，逐个发都成功。
const PARALLEL = 4
// 没有轮到我的文档轮流看，不管多少份都在 10 轮（约 100 秒）内看完一遍。
const ROUNDS = 10
// 不在列表里、又连着这么多次读不了（约 5 分钟，状态栏一直在说），当成被删或收回了权限。
const GIVE_UP = 30

type Listed = { title: string; url: string; rel: string; soft_deleted?: boolean; listedKind?: string }
type Found = { slug: string; title: string; url: string; isOwner: boolean }
type Body = { rev?: number; data?: { xml: string; complete: boolean; suggestions?: { id: string; by: string; at: string; mine?: boolean }[] }; rows?: Utterance[]; artifacts?: Listed[]; files?: { id: string; content: { id: string } }[]; frame?: { slug: string; url?: string }; lids?: Record<string, string>; value?: { name?: string; tabs?: Record<string, { order: string }>; artifact?: { creator?: { account?: string } }; options?: { name: string }[] } }

/** 这个连接器现在不在会话里（没连上，或名字不对）。 */
export const isNotConnected = (err: unknown) => /no connected MCP tool|no tool named/i.test(String(err))

async function call($: EngineInterface, server: string, tool: string, args: Record<string, unknown>): Promise<Body> {
  const r = await $.mcp.call(server, tool, args)
  const text = Array.isArray(r.content) ? r.content.map(c => ('text' in c ? String(c.text) : '')).join('\n') : String(r.content ?? '')
  // 正文是单独一行 JSON，前后可能有给模型看的说明。
  const json = text.split('\n').find(l => l.startsWith('{'))
  if (r.isError || !json) throw new Error(json ?? text)
  return JSON.parse(json) as Body
}

// 桌面端里文档连接器的名字是一串 id，每个账号不同，只能按它提供的工具来认。
let docsServer = DOCS
const DOCS_TOOLS = ['batch', 'guide', 'query', 'read', 'update']

async function findDocsServer($: EngineInterface) {
  const names = new Set((await $.tool.list()).map(t => t.name))
  const servers = [...names].flatMap(n => /^mcp__(.+)__read$/.exec(n)?.[1] ?? [])
  return servers.find(s => DOCS_TOOLS.every(t => names.has(`mcp__${s}__${t}`)))
}

export async function callDocs($: EngineInterface, tool: string, args: Record<string, unknown>): Promise<Body> {
  try {
    return await call($, docsServer, tool, args)
  } catch (err) {
    const server = isNotConnected(err) ? await findDocsServer($) : undefined
    if (!server || server === docsServer) throw err
    docsServer = server
    return call($, docsServer, tool, args)
  }
}

export const inDoc = (slug: string) => ({ kind: 'project', id: slug })

const pool = async <T,>(jobs: T[], run: (job: T) => Promise<void>) => {
  const queue = [...jobs]
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let job = queue.shift(); job !== undefined; job = queue.shift()) await run(job)
  }))
}

// 两种列法里同一份文档的 id 写法不同，链接末尾那段两边一样，文档工具也认。
const found = (a: Listed): Found => ({ slug: a.url.split('/').at(-1) ?? '', title: quoted(a.title, 80), url: a.url, isOwner: a.rel === 'mine' })

/**
 * 我能看到的全部文档。内置的 Artifact 工具一直能用，但列不出“分享给全公司、我还没打开过”的；
 * 那些只有 claude-artifacts 列得出，而它断网久一点就不再重连，所以缺了它也照常往下走。
 */
export async function listDocs($: EngineInterface): Promise<{ list: Found[]; isWhole: boolean }> {
  const builtin = $.tool.call({ tool: 'Artifact', action: 'list', scope: 'all', limit: 100 })
  const org = call($, ARTIFACTS, 'list_artifacts', { type: 'Docs', limit: 200 })
  const [a, b] = await Promise.allSettled([builtin, org])
  const own = a.status === 'fulfilled' && !a.value.isError ? (a.value.result as { artifacts?: Listed[] } | undefined)?.artifacts : undefined
  const typed = b.status === 'fulfilled' ? b.value.artifacts : undefined
  if (!own && !typed) throw b.status === 'rejected' ? b.reason : new Error('no list')
  const docs = [...(typed ?? []), ...(own ?? []).filter(x => x.listedKind === 'Docs')].filter(x => !x.soft_deleted).map(found)
  return { list: [...new Map(docs.map(d => [d.slug, d])).values()], isWhole: Boolean(own && typed) }
}

/** 平台不把账号标识给插件，用“我的某份文档是谁建的”代替；一份都没有时用固定值。 */
export async function accountOf($: EngineInterface, list: Found[]) {
  const mine = list.find(a => a.isOwner)
  if (!mine) return { anchor: '', me: 'guest' }
  const body = await callDocs($, 'read', { ref: { object: 'project', id: mine.slug } })
  return { anchor: mine.slug, me: body.value?.artifact?.creator?.account ?? 'guest' }
}

async function firstTab($: EngineInterface, slug: string) {
  const { files = [], value, frame } = await callDocs($, 'read', { ref: { object: 'project', id: slug } })
  const order = (id: string) => value?.tabs?.[id]?.order ?? '~'
  const node = [...files].sort((a, b) => (order(a.id) < order(b.id) ? -1 : 1))[0]?.content.id
  if (!node || !frame) throw new Error('no tab')
  return { node, uuid: frame.slug, title: quoted(value?.name ?? '', 80), creator: value?.artifact?.creator?.account }
}

async function view($: EngineInterface, slug: string, node: string, sinceRev?: number): Promise<Page> {
  const read = (payload: Record<string, unknown>) => callDocs($, 'read', { ref: { object: 'node', id: node }, engine: 'prose', container: inDoc(slug), payload })
  try {
    const { data } = await read({ kind: 'view', ...(sinceRev === undefined ? {} : { sinceRev }) })
    const page = readPage(data?.xml ?? '', sinceRev)
    if (sinceRev !== undefined || data?.complete !== false) return page
  } catch (err) {
    if (!/exceeds maximum allowed/i.test(String(err))) throw err
  }
  // 文档太长，一次读不完（实测 13 万字符会被拒）：按表头找到事项表和约定表，只读那几张表。建议只知道有、不知道在哪。
  const suggested = read({ kind: 'suggestions' }).then(b => b.data?.suggestions ?? [], () => [])
  const hits = await Promise.all(LANDMARKS.map(async text => tablesIn((await read({ kind: 'search', text })).data?.xml ?? '')))
  const found = { rev: Math.min(...hits.map(h => h.rev)), ids: [...new Set(hits.flatMap(h => h.ids))] }
  const pages = await Promise.all(found.ids.map(async parentId => {
    const { data } = await read({ kind: 'view', parentId })
    return { ...readPage(data?.xml ?? ''), isPartial: data?.complete === false }
  }))
  return { rev: found.rev, hasChanges: true, hasTable: pages.some(p => p.hasTable), tables: pages.flatMap(p => p.tables), pactTables: pages.flatMap(p => p.pactTables), kindTables: pages.flatMap(p => p.kindTables), hasOldPact: pages.some(p => p.hasOldPact), rules: [], isPartial: pages.some(p => p.isPartial), rows: pages.flatMap(p => p.rows), pacts: withKinds(pages.flatMap(p => p.pacts), pages.flatMap(p => p.kinds)), kinds: pages.flatMap(p => p.kinds), proposals: (await suggested).map(s => ({ id: s.id, by: s.by, isSelf: s.mine === true, at: Date.parse(s.at) || 0, change: '文档太长，去文档里看改了什么', place: '', title: '' })) }
}

/** 按链接直接打开一份文档：刚分享过来的，定时那一轮还没扫到。me 是我的账号，还没认出来就给空的。 */
export async function openDoc($: EngineInterface, slug: string, me: string, now: number): Promise<{ doc: Doc; page: Page }> {
  const { node, uuid, title, creator } = await firstTab($, slug)
  const page = await view($, slug, node)
  const isOwner = page.owner?.isSelf === true || (me !== '' && creator === me)
  return { doc: applyPage({ ...newDoc(slug), title, url: `https://claude.ai/artifact/${slug}`, isOwner, node, uuid }, page, now), page }
}

async function scan($: EngineInterface, d: Doc, now: number): Promise<Doc> {
  const { node, uuid } = d.node && d.uuid ? { node: d.node, uuid: d.uuid } : await firstTab($, d.slug)
  const last: Doc = { ...d, node, uuid, scannedAt: now }
  const isChanged = d.rev === undefined || (await view($, d.slug, node, d.rev)).hasChanges
  // 先比较再算“删了没有”：断网期间剪切又贴回来的，不能算删了。
  const next = settle(isChanged ? applyPage(last, await view($, d.slug, node), now) : last, now)
  if (!isListening(next)) return next
  const { rows: news = [] } = await callDocs($, 'query', { object: 'utterance', container: inDoc(d.slug), payload: { under: { object: 'project', id: uuid }, ...(last.seq ? { afterSeq: last.seq } : {}) } })
  if (news.length === 0) return { ...next, hasReadComments: true }
  // 评论不改文档版本，要重读一次才知道新评论挂在哪一行；再从上次的样子重新比较，“不行”和它的原因才合得到一起。
  const page = await view($, d.slug, node)
  return settle(applyPage({ ...applyComments({ ...last, rows: page.rows, pacts: page.pacts }, news, now), rows: last.rows }, page, now), now)
}

export const troubled = (old: Trouble | undefined, err: unknown, now: number): Trouble => ({ count: (old?.count ?? 0) + 1, reason: String(err), at: now })

export async function refresh($: EngineInterface, { list, isWhole }: Awaited<ReturnType<typeof listDocs>>, old: Record<string, Doc>, now: number, ignored: string[] = []) {
  // 列表偶尔会少几份，也只列最近的几百份：有事没完的文档不在列表里也接着看，一直读不了才放下。
  const kept = Object.entries(old).filter(([slug, d]) => !isWhole || ((isActive(d) || d.gone.length > 0 || ignored.includes(slug)) && (d.readTrouble?.count ?? 0) < GIVE_UP))
  const docs: Record<string, Doc> = Object.fromEntries(kept)
  for (const a of list) docs[a.slug] = { ...(old[a.slug] ?? newDoc(a.slug)), ...a }
  // 我说过不用看的留着上次的样子，恢复时从那里接着看。不去读它，就靠列表认出删掉了没有。
  if (isWhole) for (const slug of ignored) {
    const d = docs[slug]
    if (d) docs[slug] = { ...d, readTrouble: list.some(a => a.slug === slug) ? undefined : troubled(d.readTrouble, 'not listed', now) }
  }
  const everything = Object.values(docs).filter(d => !ignored.includes(d.slug))
  const active = everything.filter(isActive)
  const rest = everything.filter(d => !isActive(d)).sort((a, b) => a.scannedAt - b.scannedAt)
  const turn = Math.ceil(rest.length / ROUNDS)
  // 我自己的、还没看过的每轮多看几份：有没有自己的协作文档，要尽快说得准，又不能挤掉同事的。
  const mine = rest.slice(turn).filter(d => d.isOwner && d.scannedAt === 0).slice(0, PARALLEL)
  const jobs = [...active, ...rest.slice(0, turn), ...mine]
  const errors: unknown[] = []
  await pool(jobs, async d => {
    try {
      docs[d.slug] = { ...(await scan($, d, now)), readTrouble: undefined }
    } catch (err) {
      errors.push(err)
      // 换过标签页或刚被收回权限：下次从头认，不影响别的文档。
      docs[d.slug] = { ...d, node: undefined, rev: undefined, scannedAt: now, readTrouble: troubled(d.readTrouble, err, now) }
    }
  })
  if (errors.length > 0 && errors.length === jobs.length) throw errors[0]
  return docs
}

const enums = new Map<string, string[]>()

const pad = (n: number) => String(n).padStart(2, '0')
export const clockText = (ms: number) => {
  const t = new Date(ms)
  return `${pad(t.getHours())}:${pad(t.getMinutes())}`
}
export const dateText = (ms: number) => {
  const t = new Date(ms)
  return `${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${clockText(ms)}`
}

/** 整份文档的文字，给分支看。太长读不全时报错，由调用的地方当作没看成。 */
export async function textOfDoc($: EngineInterface, d: Doc): Promise<string> {
  const { data } = await callDocs($, 'read', { ref: { object: 'node', id: d.node ?? '' }, engine: 'prose', container: inDoc(d.slug), payload: { kind: 'view' } })
  if (!data || !data.complete) throw new Error('doc too long')
  return plainText(data.xml)
}

export type Op = Record<string, unknown>
const inline = (content: string) => ({ from: { kind: 'inline', content } })

async function optionsOf($: EngineInterface, slug: string, enumId: string) {
  if (!enums.has(enumId)) {
    const { value } = await callDocs($, 'read', { ref: { object: 'enum', id: enumId }, container: inDoc(slug) })
    enums.set(enumId, value?.options?.map(o => o.name) ?? [])
  }
  return enums.get(enumId) ?? []
}

/** 把一格改成某个选项；这格不是下拉框，或选项里没有这个词，就写成文字。 */
async function pickOp($: EngineInterface, slug: string, cell: Row['state'], to: string, rev: number): Promise<Op> {
  const { enumId, blocks } = cell
  const index = enumId ? (await optionsOf($, slug, enumId)).indexOf(to) : -1
  const guard = blocks.length === 1 ? { ifHash: blocks[0]?.h, ifRev: rev } : { ifRev: rev }
  return { op: 'replace', target: { kind: 'blocks', ids: blocks.map(b => b.id) }, ...guard, with: { as: 'markdown', ...(index >= 0 ? { blocks: { st: { type: 'dropdown', enum: enumId, index } }, ...inline('<?claude block st?>') } : inline(to)) } }
}

const textOps = (cell: Row['time'], text: string, rev: number): Op[] => cell.blocks.slice(0, 1).map(b => ({ op: 'replace', target: { kind: 'blocks', ids: [b.id] }, ifHash: b.h, ifRev: rev, with: { as: 'text', ...inline(text) } }))

/** 重读，仍然是要改的样子才写；写的那一刻被别人抢先，就重读再判断一次。plan 返回空就是不用写了。
 * 没收到回音不等于没写成：重读时已经是要的样子，就算写成了。
 * 加一行、去掉一行没有“这一格没变过”可以核对，所以带上读到的版本：文档动过就整次不写，免得撞编号，或迟到的那次又加一行。isStrict 是只改格子也要这样。 */
async function rewrite($: EngineInterface, d: Doc, plan: (page: Page) => Promise<Op[] | undefined>, isWritten: (page: Page) => boolean, isStrict = false): Promise<boolean> {
  const node = d.node ?? (await firstTab($, d.slug)).node
  for (let attempt = 0; ; attempt++) {
    const page = await view($, d.slug, node)
    if (attempt > 0 && isWritten(page)) return true
    const ops = await plan(page)
    if (!ops) return false
    try {
      await callDocs($, 'update', { ref: { object: 'node', id: node }, engine: 'prose', container: inDoc(d.slug), payload: { ops, ...(isStrict || ops.some(o => o.op !== 'replace') ? { ifRev: page.rev } : {}) } })
      return true
    } catch (err) {
      if (attempt > 0) throw err
    }
  }
}

/** 改一行的状态，免得写到已经换了人、换了内容的行上，要 isStill 才写。reply 是同时写进回复格的话。 */
export async function changeState($: EngineInterface, d: Doc, at: { row: string; no: string }, isStill: (r: Row) => boolean, to: State, now: number, reply?: string): Promise<{ isDone: boolean; row?: Row }> {
  let row: Row | undefined
  const isDone = await rewrite($, d, async ({ rows, rev }) => {
    row = findRow(rows, at.row, at.no)
    if (!row || !isStill(row)) return undefined
    return [await pickOp($, d.slug, row.state, to, rev), ...textOps(row.time, dateText(now), rev), ...(reply === undefined ? [] : textOps(row.reply, reply, rev))]
  }, ({ rows }) => {
    // 写成之后对方可能马上又改了状态，所以有回复的只看回复。
    const now = findRow(rows, at.row, at.no)
    return now !== undefined && !isStill(now) && (reply === undefined ? now.state.text === to : now.reply.text === reply.replace(/\s+/g, ' ').trim())
  })
  return { isDone, row }
}

export const text = (s: string): Op => ({ type: 'text', text: s })
const rowsOf = ({ heads }: Table, rows: Record<string, Op>[]) => ({ as: 'blocks', from: { kind: 'inline', content: rows.map(cells => ({ type: 'row', content: heads.map(h => ({ type: 'cell', content: [{ type: 'paragraph', ...(cells[h] ? { content: [cells[h]] } : {}) }] })) })) } })
/** 新加的一行里下拉框那一格：表里别的行没有下拉框，或选项里没有这个词，就写成文字。 */
async function pickedIn($: EngineInterface, slug: string, { options }: Table, to: string): Promise<Op> {
  const index = options ? (await optionsOf($, slug, options)).indexOf(to) : -1
  return index >= 0 ? { type: 'dropdown', enum: options, index } : text(to)
}

/** 两张约定表现在写了什么。给我看过之后变了，就不能照旧写。 */
const cardsIn = ({ pacts, kinds }: Page) => JSON.stringify([...pacts.map(p => [p.id, p.who.text, p.duty.text, p.not.text, p.confirm.text]), ...kinds.map(k => [k.id, k.who.text, k.name.text, k.bring.text])])

/** 约定里我那张卡现在写了什么。写不了就说为什么。seen 交给 writeMyPact：给我看过之后两张表变了，就不写。 */
export async function lookAtMyPact($: EngineInterface, d: Doc): Promise<{ why: string } | { page: Page; seen: string; mine?: Pact }> {
  const page = await view($, d.slug, d.node ?? (await firstTab($, d.slug)).node)
  const [mine, another] = page.pacts.filter(isMyPact)
  if (another) return { why: '职责表里他有不止一行，请他先在文档里留一行' }
  if (page.pactTables.length === 0 || page.kindTables.length === 0) return { why: page.hasOldPact ? `这份文档的约定还是以前的一张表，要${d.isOwner ? '先' : '请文档主人'}换成新的两张` : '这份文档没有认得出的两张约定表' }
  if (page.isPartial) return { why: '约定表太长，读不全' }
  return { page, seen: cardsIn(page), mine }
}

/** 把现在这张卡改成 card，哪几格动不了；都动得了就返回空。 */
export const whyNoEdit = (mine: Pact, card: Draft): string | undefined => {
  const kept = card.kinds.map(k => [k, mine.kinds.find(x => x.name.text === (k.was || k.name))] as const)
  const changed = [...(['duty', 'not'] as const).filter(t => mine[t].text !== card[t]).map(t => mine[t]), ...kept.flatMap(([k, x]) => (x ? [...(x.name.text === k.name ? [] : [x.name]), ...(x.bring.text === k.bring ? [] : [x.bring])] : []))]
  if (changed.some(c => c.isCommented)) return '要改的那一格上挂着评论，改了评论就没地方挂了；请他直接在文档里改，或先把那条评论处理掉'
  if (changed.some(c => !isOneLine(c))) return '要改的那一格里有图片或好几段话，请他直接在文档里改'
  const lost = mine.kinds.filter(x => !kept.some(([, y]) => y === x))
  return lost.some(x => x.threads.length > 0) ? '要去掉的那类事上挂着评论，去掉了评论就没地方挂了；先把那条评论处理掉' : undefined
}

/** 把我那张卡写成 card，直接是已确认：职责一行、事情几行放在同一次写入里，要么都写上，要么都不写。 */
export async function writeMyPact($: EngineInterface, d: Doc, card: Draft, seen: string): Promise<boolean> {
  const isWritten = ({ pacts }: Page) => pacts.some(p => isMyPact(p) && isConfirmed(p) && isSameCard(termsOf(p), card))
  let isAlready = false
  const isDone = await rewrite($, d, async page => {
    isAlready = isWritten(page)
    const [table, kindTable] = [page.pactTables[0], page.kindTables[0]]
    if (isAlready || !table || !kindTable || page.isPartial || cardsIn(page) !== seen) return undefined
    const mine = page.pacts.find(isMyPact)
    const me = { type: 'mention', user: 'me' }
    const [last, added] = [mine?.kinds.at(-1), card.kinds.filter(k => !mine?.kinds.some(x => x.name.text === (k.was || k.name)))]
    const kindTableOf = page.kindTables.find(t => t.id === last?.table) ?? kindTable
    const inserts = added.length === 0 ? [] : [{ op: 'insert', target: { kind: 'blocks', ids: [last?.id ?? kindTable.id] }, side: last ? 'after' : 'end', source: rowsOf(kindTableOf, added.map(k => ({ 找谁: me, 哪类事: text(k.name), 要带什么: text(k.bring) }))) }]
    if (!mine) return [{ op: 'insert', target: { kind: 'blocks', ids: [table.id] }, side: 'end', source: rowsOf(table, [{ 谁: me, 负责: text(card.duty), 不负责: text(card.not), 确认: await pickedIn($, d.slug, table, CONFIRMED) }]) }, ...inserts]
    const turned = (cell: Row['time'], to: string) => (cell.text === to ? [] : textOps(cell, to, page.rev))
    return [
      await pickOp($, d.slug, mine.confirm, CONFIRMED, page.rev),
      ...turned(mine.duty, card.duty), ...turned(mine.not, card.not),
      ...inserts,
      ...mine.kinds.flatMap((x): Op[] => {
        const k = card.kinds.find(y => (y.was || y.name) === x.name.text)
        return k ? [...turned(x.name, k.name), ...turned(x.bring, k.bring)] : [{ op: 'delete', target: { kind: 'blocks', ids: [x.id] }, ifHash: x.h, ifRev: page.rev }]
      }),
    ]
  }, isWritten)
  return isDone || isAlready
}

type Person = { id: string; name: string }
/** 加任务之前看一眼：能派给谁、对方的约定卡。加不了就说为什么。同事的文档里只能派给文档主人；自己的文档里派给 who，要在文档里 @ 过。 */
export async function lookForTask($: EngineInterface, d: Doc, who: string): Promise<{ why: string } | { doer: Person; pact?: Pact }> {
  const { tables, rows, pacts, owner = d.owner, isPartial } = await view($, d.slug, d.node ?? (await firstTab($, d.slug)).node)
  if (isPartial) return { why: '事项表太长，读不全，加了会排错编号；先请文档主人把办完的挪走' }
  if (tables.length === 0) return { why: '这份文档没有认得出的事项表' }
  if (d.isOwner) {
    if (!who) return { why: '在用户自己的文档里派，要写 who：派给谁' }
    const people = new Map([...pacts.map(p => p.who), ...rows.flatMap(r => [r.who, r.by])].flatMap(c => c.mentions).filter(m => m.id && m.name === who).map(m => [m.id ?? '', m.name]))
    const [one, another] = [...people]
    if (!one || another) return { why: one ? `文档里有两个人都叫“${who}”，没法认；请用户说清是哪一个，你直接写进表里` : `文档里还没有 @ 过“${who}”，认不出是谁；照 skill 的“派出去”直接写进表里` }
    return { doer: { id: one[0], name: one[1] }, pact: pacts.find(p => p.who.mentions[0]?.id === one[0]) }
  }
  if (!owner?.id || owner.isSelf) return { why: '认不出文档主人：标题下面第一个 @ 要是他；文档太长时也会这样' }
  if (!tables.some(t => t.heads.includes(BY_HEADER))) return { why: `事项表没有“${BY_HEADER}”这一列，加了会算成文档主人自己派的；先请他补上这一列` }
  const { id, name = '同事' } = owner
  return { doer: { id, name }, pact: pacts.find(p => p.who.mentions[0]?.id === id) }
}

/** 去掉多出来的空行，表尾留一行给人手填。空行不写编号，状态那格带着下拉框。 */
const spareOps = (page: Page, { table: id, extra, needsOne }: Tidy['spares'][number]): Op[] => {
  const table = page.tables.find(t => t.id === id)
  const state: Op | undefined = table?.options ? { type: 'dropdown', enum: table.options } : undefined
  return [
    ...(needsOne && table ? [{ op: 'insert', target: { kind: 'blocks', ids: [id] }, side: 'end', source: rowsOf(table, [state ? { 状态: state } : {}]) }] : []),
    ...extra.map(r => ({ op: 'delete', target: { kind: 'blocks', ids: [r.id] }, ifHash: r.h, ifRev: page.rev })),
  ]
}

/** 把我这份文档的事项表整理好：编号和空行。和我看到的不是同一版就先不动，等人停下来。 */
export async function tidyUp($: EngineInterface, d: Doc): Promise<boolean> {
  const planIn = (page: Page) => tidyOf(page.rows, d.top ?? 0, d.holders ?? {})
  return rewrite($, d, async page => {
    if (page.isPartial || page.rev !== d.rev) return undefined
    const plan = planIn(page)
    return isTidy(plan) ? undefined : [...plan.numbers.flatMap(({ row, no }) => textOps(row.mark, no, page.rev)), ...plan.spares.flatMap(x => spareOps(page, x))]
  }, page => isTidy(planIn(page)), true)
}

/** 加一件事，写在没完成的后面、办完的前面。同事的文档换了主人就不写。同一件已经在表里、还没办完的，不另加一行：还停在“待补充”的改成这次要的样子；对方已经收到了、这次却要先留着，返回 'out'；用的是原来那一行，返回 'same'；reply 没能写进那一行，返回 'unsaid'。 */
export async function addTask($: EngineInterface, d: Doc, { doer, topic, state, reply }: { doer: Person; topic: string; state: State; reply?: string }, now: number): Promise<boolean | 'same' | 'out' | 'unsaid'> {
  const isOver = (r: Row) => r.state.text === '已完成' || r.state.text === '已撤回'
  const isByMe = (r: Row) => r.by.mentions[0]?.isSelf ?? (d.isOwner && !r.by.text)
  const same = ({ rows }: Page) => rows.find(r => r.topic.text === topic && !isOver(r) && isByMe(r) && r.who.mentions[0]?.id === doer.id)
  // 只换掉插件自己写的“缺什么”：每一样都是约定里的原话。后面多了别的话，就是有人写过，留着。
  const isLack = (page: Page, r: Row) => {
    const needs = page.pacts.find(p => p.who.mentions[0]?.id === doer.id)?.kinds.map(k => k.bring.text).join('\n') ?? ''
    const start = [KEPT, `${BY_AGENT}缺`].find(x => r.reply.text.startsWith(x))
    return r.reply.isBlank || (r.reply.isPlain && start !== undefined && r.reply.text.slice(start.length).split('、').every(w => needs.includes(w.trim())))
  }
  // 有人写过话的，去掉“先留着”的开头再派：事情已经派出去了，话一个字不少。
  // 带链接、图片，或分了几段的，改一处会乱：不碰。
  const isFixed = (r: Row) => !r.reply.isPlain || r.reply.blocks.length > 1
  // 这次要写的缺什么放在最前，原来的话接在后面。
  const wordsFor = (page: Page, r: Row) => {
    if (isLack(page, r)) return reply ?? AGAIN
    if (isFixed(r) || isSaid(r)) return undefined
    const isKept = r.reply.text.startsWith(KEPT)
    const old = isKept ? `缺${r.reply.text.slice(KEPT.length)}` : r.reply.text
    return reply !== undefined ? `${reply}；之前写着：${old}` : isKept && state !== '待补充' ? `之前${old}` : undefined
  }
  // 只是开头一样不算：“缺甲、乙”不等于“缺甲”。
  const isSaid = (r: Row) => reply !== undefined && r.reply.text.startsWith(reply) && /^($|[；，。])/.test(r.reply.text.slice(reply.length))
  const isAsAsked = (page: Page, r: Row) => (state === '待补充' ? r.state.text === state && (isSaid(r) || isFixed(r)) : r.state.text !== '待补充')
  let already: Row | undefined
  let isRight = false
  let isUnsaid = false
  const isDone = await rewrite($, d, async page => {
    already = same(page)
    isRight = already !== undefined && isAsAsked(page, already)
    isUnsaid = isRight && reply !== undefined && already !== undefined && !isSaid(already)
    const table = page.tables.find(t => t.heads.includes(BY_HEADER)) ?? (d.isOwner ? page.tables[0] : undefined)
    if (already) {
      if (isRight || already.state.text !== '待补充') return undefined
      const words = wordsFor(page, already)
      isUnsaid = reply !== undefined && words === undefined && !isSaid(already)
      return [await pickOp($, d.slug, already.state, state, page.rev), ...textOps(already.time, dateText(now), page.rev), ...(words === undefined ? [] : textOps(already.reply, words, page.rev))]
    }
    if (!table || page.isPartial || (!d.isOwner && (page.owner ?? d.owner)?.id !== doer.id)) return undefined
    const rows = page.rows.filter(r => r.table === table.id)
    const cells: Record<string, Op> = { 编号: text(nextNo(page.rows, d.top)), 事项: text(topic), [BY_HEADER]: { type: 'mention', user: 'me' }, 谁办: { type: 'mention', user: doer.id }, 状态: await pickedIn($, d.slug, table, state), ...(reply ? { 回复: text(reply) } : {}), 最近更新: text(dateText(now)) }
    const last = rows.filter(r => r.state.text && !isSpare(r) && !isOver(r)).at(-1)
    const near = last ?? rows.find(r => isOver(r) || isSpare(r))
    return [{ op: 'insert', target: { kind: 'blocks', ids: [near?.id ?? table.id] }, side: last ? 'after' : near ? 'before' : 'end', source: rowsOf(table, [cells]) }, ...(d.isOwner ? spareOps(page, { table: table.id, ...sparesIn(page.rows, table.id) }) : [])]
  }, page => {
    const row = same(page)
    return row !== undefined && isAsAsked(page, row)
  })
  if (already) return !isDone && !isRight ? 'out' : isUnsaid ? 'unsaid' : 'same'
  return isDone
}

/** 把约定里我那行标成已确认；内容和我看到的不一样了就不标。 */
export async function confirmPact($: EngineInterface, d: Doc, id: string, isStill: (p: Pact) => boolean): Promise<boolean> {
  return rewrite($, d, async ({ pacts, rev }) => {
    const pact = pacts.find(p => p.id === id)
    return pact && isStill(pact) ? [await pickOp($, d.slug, pact.confirm, CONFIRMED, rev)] : undefined
  }, ({ pacts }) => pacts.some(p => p.id === id && isConfirmed(p)))
}

/** 我点头了：只把我那张约定卡的一格从 from 改成 to，别的格和确认都不动。原文已经变了就不改；已经是 to 就算改好了。 */
export async function reviseMyPact($: EngineInterface, d: Doc, id: string, spot: Spot, from: string, to: string): Promise<boolean> {
  const cellIn = ({ pacts }: Page) => {
    const p = pacts.find(x => x.id === id && isMyPact(x))
    return p && cellAt(p, spot)
  }
  let isAlready = false
  const isDone = await rewrite($, d, async page => {
    const cell = cellIn(page)
    isAlready = cell?.text === to
    return cell && cell.text === from && !cell.isCommented && isOneLine(cell) ? textOps(cell, to, page.rev) : undefined
  }, page => cellIn(page)?.text === to)
  return isDone || isAlready
}

async function comment($: EngineInterface, d: Doc, parent: Record<string, unknown>, body: string): Promise<void> {
  await callDocs($, 'create', { object: 'utterance', container: inDoc(d.slug), payload: { value: { parent, body } } })
}

export async function replyTo($: EngineInterface, d: Doc, thread: string, body: string): Promise<void> {
  await comment($, d, { object: 'utterance', id: thread }, body)
}

/** 某个人的约定，不写名字就是文档主人的。写了不止一行的认不准，不算。 */
export const cardOf = (d: Doc, { pacts, owner = d.owner }: Page, name?: string): Pact | undefined => {
  const rows = pacts.filter(p => p.who.mentions.length === 1 && (name ? p.who.mentions[0]?.name === name : owner?.id !== undefined && p.who.mentions[0]?.id === owner.id))
  return rows.length === 1 ? rows[0] : undefined
}

/** 在某个人的约定上写一条评论，不写名字就是文档主人的。同一条已经在了、还没人回，就不再写：上次可能写成了却没收到回音。 */
export async function commentOnCard($: EngineInterface, d: Doc, name: string | undefined, body: string): Promise<void> {
  const { node, uuid } = d.node && d.uuid ? { node: d.node, uuid: d.uuid } : await firstTab($, d.slug)
  const { rows = [] } = await callDocs($, 'query', { object: 'utterance', container: inDoc(d.slug), payload: { under: { object: 'project', id: uuid } } })
  const isOver = (id: string) => rows.some(u => (u.verb === 'delete' && u.id === id) || (u.payload?.value?.parent?.id === id && (!u.actor?.self || u.payload.value.kind === 'resolve')))
  if (rows.some(u => u.verb === 'create' && u.actor?.self && u.payload?.value?.body === body && !isOver(u.id))) return
  const at = cardOf(d, await view($, d.slug, node), name)?.who.mentions[0]?.at
  if (!at) throw new Error(`约定里找不到${name ?? '文档主人'}那一行`)
  await comment($, d, { object: 'node', id: node, anchor: { kind: 'chars', range: [at, at] } }, body)
}
