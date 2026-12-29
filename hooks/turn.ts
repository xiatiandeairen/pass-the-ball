// 从事项表和评论算出“现在轮到我的事”。只有计算，不联网。

import type { Item } from '../types'
import { cardText, cellAt, spotText, termsOf, type Spot, type Terms } from './card'
import { AGAIN, BY_AGENT, CONFIRMED, IN_PERSON, KEPT, STATES, isSpare, type Cell, type Pact, type Page, type Row, type State } from './table'
import { type Holder, holdersIn, tidyOf, topOf } from './tidy'
import { cut, faultIn, quoted } from './words'

type Said = { id: string; seq: number; at: number; by?: string; name: string; text: string; isSelf: boolean }
/** before 是最新一条之前的几条：最新的被删掉时，前面没回的那条还得回。 */
export type Thread = { id: string; isResolved: boolean; last: Said; before: Said[] }
/** 上次看到这一行时的样子，用来发现“说不行”“撤回”“换人”。按行 id 存。 */
type Seen = {
  /** 剪切粘贴会换行 id，这个不换，用来认出还是同一件事。 */
  uid: string
  no: string
  topic: string
  state: string
  isMine: boolean
  /** 谁派的，撤回之后还要说得出名字。 */
  by: string
  /** 是我自己派的：自己撤回的不用告诉自己。 */
  isByMe: boolean
  isSentBack: boolean
  /** 主人在网页里只换了人、没改状态：告诉新办事人，但不替主人改状态。 */
  isHandedOver: boolean
  /** 插件看出缺信息、替我退回去的：我没被打扰过，后来撤回了也不用告诉我。 */
  isHeldBack: boolean
  /** 派的人自己先留着的：补齐再派之前，我不该知道有这件事。 */
  isKept?: boolean
  /** 退回过，不管谁退的：再派来就直接告诉我，免得两边来回踢。 */
  wasReturned: boolean
  /** “不行”的原因：退回那一刻最新的那条评论。用过的（串 id/序号）不再单独提醒。 */
  reason?: string
  reasons: string[]
  /** 从哪一刻起在表里找不到了。 */
  missingAt?: number
  at: number
}
type Gone = { uid: string; label: string; by: string; why: 'withdrawn' | 'dropped'; at: number; /** 刚派来就没了：这件事的提醒编号都以它开头，一条都没告诉过我就不用说。 */ after?: string }
/** 同一个人在同一个标题下提的几条建议合成一件事。at 是见过的最晚一条：接受掉一条不会变，又提了新的才再提醒。 */
type Batch = { key: string; place: string; title: string; by: string; name?: string; at: number; changes: string[] }
/** 别人那一行约定，文档主人上次知道的样子。isDraft 是还没确认；isTouched 是没确认的时候改过，不只是主人起草的那样；next 是刚看到的新内容，停下来不改了才说；newsAt 是从什么时候起该说；heard 是主人评论过的那一版，那一版就算看过了。 */
type Deal = { text: string; heard?: string; isDraft?: boolean; isTouched?: boolean; next?: { text: string; at: number }; newsAt?: number }
export type Trouble = { count: number; reason: string; at: number }
// 从文档里多读出一样东西时加 1：升级前存下的缓存缺这一样，要重读一遍才有。
export const SHAPE = 6
export type Doc = {
  shape: number
  slug: string
  title: string
  url: string
  /** 我是不是这份文档的主人，也就是发起人。 */
  isOwner: boolean
  node?: string
  /** 查评论的接口只认这个，不认链接末尾那段。 */
  uuid?: string
  rev?: number
  owner?: { name?: string; id?: string; isSelf?: boolean }
  rows: Row[]
  pacts: Pact[]
  /** 约定还是以前的一张表，新的两张还没有。 */
  hasOldPact?: boolean
  /** 等我确认的约定，第一次看到是什么时候。 */
  pactSeen: Record<string, number>
  /** 只有文档主人记：别人的约定写了什么，按人存，剪切粘贴换了行也认得。没有就是第一次看，不翻旧账。 */
  deals?: Record<string, Deal>
  /** 别人提的、还没处理的建议。 */
  proposals: Batch[]
  /** 原来有事项表，现在一张都认不出。 */
  isTableLost: boolean
  seen: Record<string, Seen>
  /** 事项表用过的最大编号，行删了也记着。 */
  top?: number
  /** 每个编号是哪件事，撞了号看是谁的。 */
  holders?: Record<string, Holder>
  /** 哪一刻起没再变过，停下来才整理。 */
  stillAt?: number
  /** 整理过、没整理成的那一版，变了再试。 */
  triedRev?: number
  /** 哪一版整理时写不进去。 */
  deniedRev?: number
  gone: Gone[]
  threads: Thread[]
  seq: number
  hasReadComments: boolean
  scannedAt: number
  readTrouble?: Trouble
  writeTrouble?: Trouble
}
export const newDoc = (slug: string): Doc => ({ shape: SHAPE, slug, title: '', url: '', isOwner: false, rows: [], pacts: [], pactSeen: {}, proposals: [], isTableLost: false, seen: {}, gone: [], threads: [], seq: 0, hasReadComments: false, scannedAt: 0 })

// 剪切和粘贴是两次编辑，中间会被看到一眼：等这么久还没贴回来才算删了。假设值，够一次粘贴。
const MISSING_MS = 30_000
// 在网页里是边打字边存的，约定和事项表这么久没再变才算写完。假设值。
export const TYPING_MS = 30_000

// 派给我的事退回后，这么久还没人补就告诉我：没装插件的人收不到退回。假设值。
const STALE_MS = 24 * 3_600_000

const OPEN: string[] = ['未送达', '待补充', '待处理', '在办', '待确认']
const isState = (s: string): s is State => (STATES as readonly string[]).includes(s)

/** 先按行 id 找；剪切粘贴过的行换了 id，再按编号找，编号重复就不猜。 */
export const findRow = (rows: Row[], id: string, no: string) => {
  const same = rows.filter(r => r.no === no)
  return rows.find(r => r.id === id) ?? (no && same.length === 1 ? same[0] : undefined)
}

/** 空行，和谁办、状态都空着的草稿，不算写错。 */
const faultOf = (r: Row): string | undefined => {
  if (isSpare(r) || (!r.who.text && r.who.mentions.length === 0 && !r.state.text)) return undefined
  if (r.state.text === '已完成' || r.state.text === '已撤回') return undefined
  if (r.who.mentions.length > 1) return '谁办写了不止一个人，一行只能一个'
  const others = r.who.text.replace(/^@/, '').trim()
  if (r.who.mentions.length === 0 || (others && others !== r.who.mentions[0]?.name)) return '谁办不是 @某人'
  if (!r.state.text) return '状态空着'
  if (!isState(r.state.text)) return `状态写的是“${cut(r.state.text, 10)}”，不是七个词之一`
  return undefined
}

const threadKey = (t: Thread) => `${t.id}/${t.last.seq}`
export const label = (no: string, topic: string) => no || cut(topic, 16)
const isDispatched = (r: Row) => Boolean(r.state.text) && !isSpare(r) && !faultOf(r)
export const isMineRow = (r: Row) => isDispatched(r) && r.who.mentions[0]?.isSelf === true
/** 这件事是谁派的，补充、确认、撤回都归他。没写的算文档主人派的。手打的名字找不到人：派给文档主人的不能算他自己派的，其余的由文档主人代管。 */
export const askerOf = (d: Doc, r: Row): { name: string; id?: string; isSelf: boolean; isTyped?: boolean } => {
  const by = r.by.mentions[0]
  if (by) return by
  const typed = r.by.text.replace(/^@/, '').trim()
  if (typed) return { name: typed, isSelf: d.isOwner && !isMineRow(r), isTyped: true }
  return { name: d.isOwner && isMineRow(r) ? '有人' : (d.owner?.name ?? '发起人'), id: d.owner?.id, isSelf: d.isOwner }
}

/** 只有一段文字的格子，插件才敢替人改。 */
export const isOneLine = (c: Cell) => c.isPlain && c.blocks.length === 1
/** 对别人约定里的一格有意见，写成评论的样子：对方的插件照它认出要改哪一格、改成什么。 */
export const TALK_END = '”。原因：'
export const talkText = (spot: Spot, from: string, to: string, why: string) => `想商量：“${spotText(spot)}”从“${from}”改成“${to}${TALK_END}${why}`
const talkIn = (p: Pact, said: string): (Spot & { from: string; to: string; why: string }) | undefined => {
  const spots: Spot[] = [{ term: 'duty' }, { term: 'not' }, ...p.kinds.map(k => ({ term: 'bring' as const, kind: k.name.text }))]
  for (const spot of spots) {
    const cell = cellAt(p, spot)
    if (!cell) continue
    const from = cell.text
    // 原文对不上，说明已经改过了：当普通评论，由主人自己看。
    const [head, end] = [`想商量：“${spotText(spot)}”从“${from}”改成“`, TALK_END]
    const at = said.indexOf(end, head.length)
    if (!said.startsWith(head) || at < 0) continue
    const to = said.slice(head.length, at).trim()
    if (to && to !== from && !faultIn(to) && isOneLine(cell) && !cell.isCommented) return { ...spot, from, to, why: said.slice(at + end.length) }
  }
  return undefined
}

export const isConfirmed = (p: Pact) => p.confirm.text === CONFIRMED
export const isMyPact = (p: Pact) => p.who.mentions.length === 1 && p.who.mentions[0]?.isSelf === true
/** 同一个人写了几行的，按先后分开。 */
const dealKey = (pacts: Pact[], p: Pact) => {
  const whoOf = (x: Pact) => x.who.mentions[0]?.id ?? x.who.mentions[0]?.name
  return `${whoOf(p)}#${pacts.filter(x => whoOf(x) === whoOf(p)).indexOf(p)}`
}
/** 约定改了一个字就算另一条提醒，要重新看过才能点头。 */
const dealText = (p: Pact) => [p.duty, p.not, ...p.kinds.flatMap(k => [k.name, k.bring])].map(c => c.text).join('/')
const pactId = (p: Pact) => `${p.id}/${dealText(p)}`
export const pactKey = (slug: string, p: Pact) => `${slug}/${pactId(p)}/pact`
/** 要攒到固定时间的，先在回复格里告诉对方大概什么时候看。 */
export const waitNote = (when: string) => `${BY_AGENT}已收到，预计 ${when}看`
const isWaitNote = (text: string) => /^agent：已收到，预计 (\d\d-\d\d )?\d\d:\d\d 看$/.test(text)
/** 回复格里别人写的话，插件自己写的预计时间、“重新派出”不算。 */
export const wordsIn = (reply = '') => (isWaitNote(reply) || reply === AGAIN ? '' : reply)
/** 回复格里还没人说过话：空着，或只有插件写的“重新派出”。 */
export const isUntouched = (r: Row) => r.reply.isBlank || (r.reply.isPlain && r.reply.text === AGAIN)
/** 回复格能不能写：空着的、插件写的那句预计时间，或还是我看到时的样子。多一个字、多一张图都是别人刚加的，不盖掉。 */
export const isReplyFree = (r: Row, seen: string) => r.reply.isBlank || (r.reply.isPlain && (r.reply.text === seen || wordsIn(r.reply.text) === ''))
/** 某个人的约定。 */
export const pactOf = (d: Pick<Doc, 'pacts'>, name?: string) => d.pacts.find(p => name !== undefined && p.who.mentions[0]?.name === name)
/** 回复格里除了插件写的“缺……”没有别的：缺的每一样都是那个人约定里的原话。认不准就当有人写过。 */
export const isOnlyLack = (d: Doc, r: Row) => {
  if (r.reply.isPlain && r.reply.text.startsWith(KEPT)) return true
  const needs = pactOf(d, r.who.mentions[0]?.name)?.kinds.map(k => k.bring.text).join('\n') ?? ''
  const lack = `${BY_AGENT}缺`
  return r.reply.isBlank || (r.reply.isPlain && r.reply.text.startsWith(lack) && r.reply.text.slice(lack.length).split('、').every(w => needs.includes(w)))
}
/** 我写了不止一行时，先看没确认的。 */
export const myPact = (d: Doc) => d.pacts.find(p => isMyPact(p) && !isConfirmed(p)) ?? d.pacts.find(isMyPact)

/** 事情还没完，而且和我有关：有没办完的事，或有人对我的正文提了建议；改到一半、等着看有没有贴回来的也算。这样的文档要查评论。 */
export const isOpen = (d: Doc) =>
  Object.values(d.seen).some(s => s.missingAt) ||
  (d.isOwner && d.rows.some(r => faultOf(r))) ||
  (d.isOwner && d.proposals.length > 0) ||
  (d.rows.some(r => isDispatched(r) && OPEN.includes(r.state.text)) && (d.isOwner || d.rows.some(r => isMineRow(r) || (isDispatched(r) && askerOf(d, r).isSelf))))
/** 要不要查评论。有协作约定的文档一直开着：事都办完了，大家还会来谈约定、问说明。只是不用每轮都查。 */
export const isListening = (d: Doc) => isOpen(d) || (d.pacts.length > 0 && (d.isOwner || d.pacts.some(isMyPact)))
/** 这串评论是不是在商量我那行约定，还没答。 */
const askedOf = (d: Doc, t: Doc['threads'][number]) => {
  const p = t.isResolved || t.last.isSelf ? undefined : d.pacts.find(x => isMyPact(x) && x.threads.includes(t.id))
  return p && talkIn(p, t.last.text)
}
/** 每轮都要看的文档：事情还没完，约定等我确认，或有人在等我答商量。 */
export const isActive = (d: Doc) => isOpen(d) || d.pacts.some(p => isMyPact(p) && !isConfirmed(p)) || d.threads.some(t => askedOf(d, t))

/** 我还不知道的事：派的人自己先留着的，或插件替我退回、还没跟我提过的。后来没了也不用说。退回满一天就提醒过我了。 */
const isUntold = (s: Seen, now: number) => s.isKept === true || (s.isHeldBack && now - s.at < STALE_MS)

/** 编号相同就是同一件事；没写编号时看事项。 */
const isSameItem = (a: { no: string; topic: string }, r: Row) => a.no === r.no && (r.no !== '' || a.topic === r.topic.text)

const goneOf = (slug: string, s: Seen, why: Gone['why'], now: number): Gone => ({ uid: s.uid, label: `${s.no} ${cut(s.topic)}`.trim(), by: s.by, why, at: now, after: !s.isSentBack && !s.isHandedOver && (s.state === '未送达' || s.state === '待处理') ? `${slug}/${s.uid}/` : undefined })

const batchOf = (d: Doc, page: Page): Batch[] => {
  const batches = new Map<string, Batch>()
  for (const p of page.proposals) {
    if (p.isSelf) continue
    const key = `${p.place}/${p.by}`
    const one = batches.get(key) ?? { key, place: p.place, title: p.title, by: p.by, name: p.name, at: d.proposals.find(o => o.key === key)?.at ?? 0, changes: [] }
    batches.set(key, { ...one, at: Math.max(one.at, p.at), changes: [...one.changes, p.change] })
  }
  return [...batches.values()]
}

/** 别人写了或改了自己的约定。还没确认、又没再动过的，是文档主人起草的：之后本人点头，内容没变就不用说。这一轮读不到的留着，别当成没写过。 */
const dealsOf = (d: Doc, page: Page, now: number): Doc['deals'] => {
  if (!d.isOwner) return undefined
  const old = d.deals
  const news = page.pacts.filter(p => p.who.mentions[0] && !isMyPact(p)).map((p): [string, Deal] => {
    const key = dealKey(page.pacts, p)
    const [was, text] = [old?.[key], dealText(p)]
    if (!isConfirmed(p)) return [key, { text, isDraft: true, isTouched: Boolean(was?.isTouched || was?.next || (was?.isDraft && was.text !== text)) }]
    if (!old) return [key, { text }]
    if (was?.text === text && !was.isTouched) return [key, { text, newsAt: was.newsAt, heard: was.heard }]
    return [key, { text: was?.text ?? '', isTouched: was?.isTouched, newsAt: was?.newsAt, heard: was?.heard, next: was?.next?.text === text ? was.next : { text, at: now } }]
  })
  return { ...old, ...Object.fromEntries(news) }
}

export const applyPage = (d: Doc, page: Page, now: number): Doc => {
  const pactSeen = Object.fromEntries(page.pacts.filter(p => isMyPact(p) && !isConfirmed(p)).map(p => [pactId(p), d.pactSeen[pactId(p)] ?? now]))
  const base = { ...d, pactSeen, deals: dealsOf(d, page, now), proposals: batchOf(d, page), rev: page.rev, stillAt: page.rev === d.rev ? (d.stillAt ?? now) : now, owner: page.owner ?? d.owner, pacts: page.pacts, hasOldPact: page.hasOldPact && page.pactTables.length === 0 }
  // 表头被改坏时一行都读不到。这不等于事情没了：记忆留着，等认得出再比较。
  if (!page.hasTable) return { ...base, rows: [], isTableLost: page.isMisnamed || d.isTableLost || d.rows.length > 0 }

  const { rows } = page
  const seen: Doc['seen'] = {}
  const matched = new Set<string>()
  const moved = new Set<string>()
  let gone = d.gone
  // 先按行 id 认。这一行已经改成别的事（换了编号、事项，或不再派给我）、原来那件事在另一个新行上，说明是复制后改了原来那行：跟着事走，不跟着行走。
  const isStill = (s: Seen, x: Row) => isSameItem(s, x) && x.topic.text === s.topic && isMineRow(x) === s.isMine
  const isReused = (id: string, s: Seen) => rows.some(x => x.id === id && !isStill(s, x)) && rows.some(x => !d.seen[x.id] && isStill(s, x))
  const recall = (r: Row): [string, Seen] | [] => {
    const own = d.seen[r.id]
    if (own && !isReused(r.id, own)) return [r.id, own]
    return Object.entries(d.seen).find(([id, s]) => isSameItem(s, r) && !matched.has(id) && (isReused(id, s) ? isStill(s, r) : !rows.some(x => x.id === id))) ?? []
  }
  for (const [i, r] of rows.entries()) {
    const [oldId, old] = recall(r)
    if (oldId) matched.add(oldId)
    if (oldId && oldId !== r.id) moved.add(r.id)
    // 有人正改到一半（@ 刚删掉、状态刚清空）：不更新记忆，改完再比较。
    if (!isDispatched(r)) {
      if (old) seen[r.id] = { ...old, missingAt: undefined }
      continue
    }
    // 和同一张表里别的行编号一样（多半是复制来当模板、还没改）：只认见过的那行，都没见过就认上面那行。
    // 派的人不同、事项也不同，是两个人同时加的撞了编号，算两件。
    const isClash = (x: Row) => x.topic.text !== r.topic.text && askerOf(base, x).name !== askerOf(base, r).name
    // 早就见过的行不是新复制来的：原来那件搬走了，这是新的一件。
    if (!old && !d.seen[r.id] && rows.some((x, n) => x !== r && x.table === r.table && (d.seen[x.id] || n < i) && isSameItem({ no: x.no, topic: x.topic.text }, r) && !isClash(x))) continue
    const state = r.state.text
    const isMine = isMineRow(r)
    const asker = askerOf(base, r)
    const isSame = old?.state === state && old.isMine === isMine
    const isSentBack = state === '待处理' && Boolean(old?.isMine && (old.state === '待确认' || old.state === '已完成' || old.isSentBack))
    // 插件自己把“未送达”改成“待处理”，不算有新动静。
    const isReceived = isMine && old?.isMine && old.state === '未送达' && state === '待处理'
    const isHandedOver = isMine && (state === '在办' || state === '待确认') && Boolean(old && (!old.isMine || (isSame && old.isHandedOver)))
    const used = old?.reasons ?? []
    const fresh = isSentBack && !isSame ? d.threads.filter(t => r.threads.includes(t.id) && !t.isResolved && !t.last.isSelf && !used.includes(threadKey(t)) && (asker.isTyped || (t.last.by !== undefined && t.last.by === asker.id))).sort((a, b) => b.last.seq - a.last.seq)[0] : undefined
    // 原来那件事换到别的行上去了：这一行是新的一件，不能还用那件的 uid。
    const isTaken = [...Object.values(d.seen), ...Object.values(seen)].some(s => s.uid === r.id)
    const uid = old?.uid ?? (isTaken ? `${r.id}+${now}` : r.id)
    // 派的人自己先留着的，没退回过：派过来时照样查缺。
    const isKept = isMine && state === '待补充' && (isSame ? old.isKept === true : r.reply.text.startsWith(KEPT))
    seen[r.id] = {
      uid, no: r.no, topic: r.topic.text, state, isMine, by: asker.name, isByMe: asker.isSelf, isSentBack, isHandedOver,
      wasReturned: isMine && ((state === '待补充' && !isKept) || old?.wasReturned === true),
      isHeldBack: isMine && state === '待补充' && (isSame ? old.isHeldBack : r.reply.text.startsWith(BY_AGENT)),
      isKept,
      reason: isSame ? old.reason : fresh?.last.text,
      reasons: fresh ? [...used, threadKey(fresh)] : used,
      at: isSame || isReceived ? (old?.at ?? now) : now,
    }
    if (isMine && OPEN.includes(state)) gone = gone.filter(g => g.uid !== uid)
    // 自己派给自己的，不用提醒自己。
    if (old && !old.isByMe && old.isMine && !isUntold(old, now) && OPEN.includes(old.state) && (!isMine || state === '已撤回')) gone = [...gone.filter(g => g.uid !== uid), goneOf(d.slug, old, state === '已撤回' ? 'withdrawn' : 'dropped', now)]
  }
  for (const [id, old] of Object.entries(d.seen)) {
    // 表没读全时，读不到不代表被删了。已经办完的删了就删了，不用等。
    if (matched.has(id)) continue
    if (page.isPartial) seen[id] = old
    else if (OPEN.includes(old.state)) seen[id] = { ...old, missingAt: old.missingAt ?? now }
  }
  return { ...base, rows, isTableLost: false, seen, gone, holders: holdersIn(rows, d.holders ?? {}, r => moved.has(r.id)), top: topOf(rows, d.top) }
}

/** 找不到的行等够了时间还没回来，才算删了。文档没变化时也要看，所以单独一步。 */
export const settle = (doc: Doc, now: number): Doc => {
  const isStable = ({ next }: Deal) => next !== undefined && now - next.at >= TYPING_MS
  const d = !Object.values(doc.deals ?? {}).some(isStable) ? doc : { ...doc, deals: Object.fromEntries(Object.entries(doc.deals ?? {}).map(([id, x]) => [id, x.next && isStable(x) ? { text: x.next.text, newsAt: x.next.at, heard: x.heard } : x])) }
  const lost = Object.entries(d.seen).filter(([, s]) => s.missingAt && now - s.missingAt >= MISSING_MS)
  if (lost.length === 0) return d
  const told = lost.filter(([, s]) => !s.isByMe && s.isMine && !isUntold(s, now) && OPEN.includes(s.state)).map(([, s]) => goneOf(d.slug, s, 'dropped', now))
  return { ...d, seen: Object.fromEntries(Object.entries(d.seen).filter(([id]) => !lost.some(([x]) => x === id))), gone: [...d.gone, ...told] }
}

export type Utterance = {
  seq: number
  at: string
  verb: string
  id: string
  actor?: { principal?: string; self?: boolean; name?: string }
  payload?: { value?: { kind?: string; body?: string; parent?: { object: string; id: string } } }
}

// 评论里没写当时文档是哪一版。刚评论不久的，看的就是现在这一版；再早的可能评论完又改了，分不清，照常告诉我。
const JUST_MS = 2 * 60_000

export const applyComments = (d: Doc, news: Utterance[], now: number): Doc => {
  const threads = new Map(d.threads.map(t => [t.id, t]))
  // 第一次看这份文档：正文里的旧评论早就在那了，只有挂在没办完的事、约定上的才算没看过。
  const isFirst = !d.hasReadComments
  // 我在别人那张约定上评论过，就算看过那一版了。以这次读之前知道的那一版为准：评论前后刚好又改了的，还是要告诉我。
  const deals = { ...d.deals }
  const hear = (thread: string, at: number) => {
    const p = d.pacts.find(x => !isMyPact(x) && x.threads.includes(thread))
    if (!p) return
    const [key, deal] = [dealKey(d.pacts, p), deals[dealKey(d.pacts, p)]]
    // 还没记过的是插件没扫到过的新约定。
    if (deal) deals[key] = { ...deal, heard: deal.next?.text ?? deal.text }
    else if (now - at <= JUST_MS) deals[key] = { text: '', heard: dealText(p) }
  }
  const live = [...d.rows.filter(r => r.state.text !== '已完成' && r.state.text !== '已撤回'), ...d.pacts]
  for (const u of news) {
    // 删掉的评论不用再回；删的是开头那条，整串都没了。
    if (u.verb === 'delete') for (const t of threads.values()) {
      const said = [...t.before, t.last].filter(x => x.id !== u.id)
      const last = said.at(-1)
      threads.set(t.id, last && t.id !== u.id ? { ...t, last, before: said.slice(0, -1) } : { ...t, isResolved: true })
    }
    const v = u.payload?.value
    if (!v || u.verb !== 'create' || v.kind === 'reaction') continue
    const parent = v.parent?.object === 'utterance' ? v.parent.id : undefined
    const root = parent ?? u.id
    const old = threads.get(root)
    if (v.kind === 'resolve') {
      if (old) threads.set(root, { ...old, isResolved: true })
      continue
    }
    if (!v.body) continue
    if (u.actor?.self) hear(root, Date.parse(u.at) || 0)
    const last = { id: u.id, seq: u.seq, by: u.actor?.principal, at: Date.parse(u.at) || 0, name: quoted(u.actor?.name ?? '同事', 40), text: v.body.replace(/\s+/g, ' ').trim(), isSelf: u.actor?.self === true }
    threads.set(root, { id: root, before: old ? [...old.before, old.last].slice(-5) : [], isResolved: isFirst && !live.some(r => r.threads.includes(root)), last })
  }
  return { ...d, deals: d.deals && deals, threads: [...threads.values()], seq: Math.max(d.seq, ...news.map(u => u.seq)), hasReadComments: true }
}

/** 我约定里的几类事，各在哪一行。 */
export const kindRows = (d: Doc) => (myPact(d)?.kinds ?? []).map(k => ({ id: k.id, name: k.name.text }))

const whole = (s: string) => quoted(s, Infinity)
const noAgent = (s: string) => whole(s.replace(BY_AGENT, ''))

export const itemsOf = (d: Doc): Item[] => {
  const place = `《${d.title}》`
  const items: Item[] = []
  const item = (kind: Item['kind'], uid: string, row: string, who: string | undefined, where: string, text: string, at: number, more: Partial<Item> = {}) =>
    items.push({ key: `${d.slug}/${uid}/${kind}`, kind, slug: d.slug, row, who: quoted(who ?? '', 30), where, text, at, ...more })

  if (d.isOwner && d.isTableLost) item('bad', 'table', '', '', place, '认不出事项表：表头要有编号、事项、谁办、状态、回复、最近更新，一字不差', 0)
  if (d.isOwner && d.hasOldPact) item('old', 'pact', '', '', place, '约定还是以前的一张表，已经不起作用。要换成两张：一张写谁负责、不负责什么，一张写什么事来找、要带什么', 0)
  // 整理得好的不用说，过一会儿就好了。
  // 上一版存下的行没有编号那一格，等重读。
  const tidy = d.isOwner && d.rows.every(r => r.mark) ? tidyOf(d.rows, d.top ?? 0, d.holders ?? {}) : undefined
  for (const { row: r, why } of tidy?.stuck ?? []) {
    if (d.seen[r.id]) item('bad', `${r.id}/${why}`, r.id, '', `${place}第 ${r.line} 行`, why === 'same' ? `编号 ${r.no} 和别的行一样，分不清是哪件的，改一个就好` : why === 'twin' ? '和别的行是同一件事、同一个人，没给编号；是两件就把事项写清楚，多余的删掉' : `编号${r.no ? ` ${r.no} 要换一个` : '还空着'}，这一行挂着评论，插件不敢动，直接在文档里改就好`, 0)
  }
  // 撞了号、换号又写不进去的要说，不然这件就悄悄漏了。
  const denied = d.deniedRev === d.rev ? (tidy?.numbers ?? []).filter(x => /^T\d+$/i.test(x.row.no) || (isDispatched(x.row) && !d.seen[x.row.id])).map(x => x.row) : []
  for (const r of denied) item('bad', `${r.id}/denied`, r.id, '', `${place}第 ${r.line} 行`, `编号${r.no ? ` ${r.no} 和别的事一样，要换一个` : '还空着'}，插件没改成，直接在文档里改就好`, 0)
  for (const r of d.rows) {
    const fault = faultOf(r)
    if (fault) {
      if (d.isOwner) item('bad', `${r.id}/${fault}`, r.id, '', `${place}第 ${r.line} 行`, `认不出：${fault}`, 0)
      continue
    }
    if (!isDispatched(r)) continue
    const seen = d.seen[r.id]
    if (!seen) {
      if (d.isOwner && !tidy?.numbers.some(x => x.row === r)) item('bad', `${r.id}/copy`, r.id, '', `${place}第 ${r.line} 行`, `认不出：${r.no ? '编号' : '没写编号，事项'}和别的行一样`, 0)
      continue
    }
    const state = r.state.text
    const isMine = isMineRow(r)
    const where = `${place}${label(r.no, r.topic.text)}`
    const asker = askerOf(d, r)
    const doer = r.who.mentions[0]?.name ?? '同事'
    const topic = whole(r.topic.text) || '（没写内容）'
    const reply = noAgent(r.reply.text)
    // 带上这次状态从什么时候开始：撤回后又派一次算新的事，改坏了又改回来不算。
    const turn = (kind: Item['kind'], who: string, text: string, more?: Partial<Item>) => item(kind, `${seen.uid}/${seen.at}`, r.id, who, where, text, seen.at, { said: kind === 'answer' || kind === 'lack' || kind === 'kept' ? r.reply.text : r.topic.text, ...more })
    const words = r.reply.text === IN_PERSON ? '' : noAgent(wordsIn(r.reply.text))
    if (isMine && seen.isSentBack) turn('sentback', asker.name, `不行${seen.reason ? `：${whole(seen.reason)}` : '（没写原因）'}\n事项：${topic}`, { full: seen.reason })
    else if (isMine && (state === '未送达' || state === '待处理')) turn('ask', asker.name, [`${topic}${r.reply.text === IN_PERSON ? `（${asker.name}要本人看）` : ''}${asker.isTyped ? '（谁派的没有 @，对方收不到回复）' : asker.name === '有人' ? '（没写谁派的）' : ''}`, ...(words ? [`回复格里写着：${words}`] : [])].join('\n'), { reply: r.reply.text, full: r.topic.text, isLocked: !isReplyFree(r, r.reply.text) })
    else if (isMine && state === '在办') turn('doing', asker.name, topic)
    if (seen.isHandedOver) turn('handed', asker.name, `转过来的：${topic}`)
    if (isMine && !asker.isSelf && !seen.isKept && state === '待补充') turn('stale', asker.name, `退回一天了还没补：${reply || '（没写缺什么）'}\n事项：${topic}`, { at: seen.at + STALE_MS, from: seen.at + STALE_MS })
    if (asker.isSelf && state === '待补充') {
      if (r.reply.text.startsWith(KEPT)) turn('kept', doer, `先留着，${doer}还不知道。还缺：${whole(r.reply.text.slice(KEPT.length)) || '（没写缺什么）'}\n事项：${topic}`, { reply: r.reply.text })
      else turn('lack', doer, `${reply || '（没写缺什么）'}\n事项：${topic}`, { reply: r.reply.text })
    }
    if (asker.isSelf && state === '待确认') turn('answer', doer, `${r.reply.text.startsWith(BY_AGENT) ? 'agent 代答' : '回复'}：${reply || '（没写内容）'}\n事项：${topic}`, { reply: r.reply.text, full: r.reply.text })
  }
  for (const g of d.gone) item('gone', `${g.uid}/${g.at}`, '', g.by, `${place}${g.label}`, g.why === 'withdrawn' ? '撤回了' : '不用办了', g.at, { after: g.after })

  const pact = myPact(d)
  if (pact && !isConfirmed(pact)) item('pact', pactId(pact), pact.id, d.owner?.isSelf ? '' : d.owner?.name, place, `等${pact.who.mentions[0]?.name ?? '本人'}确认：\n${cardText(termsOf(pact))}`, d.pactSeen[pactId(pact)] ?? 0)

  for (const p of d.pacts) {
    const key = dealKey(d.pacts, p)
    const deal = isMyPact(p) || !isConfirmed(p) ? undefined : d.deals?.[key]
    if (!deal?.newsAt || deal.next || deal.heard === deal.text) continue
    item('agreed', `${key}/${dealText(p)}`, p.id, p.who.mentions[0]?.name ?? '同事', place, cardText(termsOf(p)), deal.newsAt)
  }

  // 不再查评论的文档，也就不能再显示：回没回过已经不知道了。
  if (!isListening(d)) return items
  // 正文由文档主人定。
  for (const p of d.isOwner ? d.proposals : []) {
    const name = p.name ?? d.threads.flatMap(t => [...t.before, t.last]).find(s => s.by === p.by)?.name ?? '同事'
    item('suggest', `${p.key}/${p.at}`, '', name, `${place}${p.title === d.title ? '' : p.title}`, `建议改：${p.changes.join('；')}`, p.at, { url: d.url })
  }
  const reasons = Object.values(d.seen).flatMap(s => s.reasons)
  for (const t of d.threads) {
    if (t.isResolved || t.last.isSelf || reasons.includes(threadKey(t))) continue
    const r = d.rows.find(x => x.threads.includes(t.id))
    const deal = d.pacts.find(p => p.threads.includes(t.id))
    // 事项上的找派的人和办的人，还没派出去的不找办的人；约定上的找本人、文档主人和在这串里说过话的人；正文上的找文档主人。
    const isForMe = r ? (isMineRow(r) && !d.seen[r.id]?.isKept) || askerOf(d, r).isSelf : deal ? isMyPact(deal) || d.isOwner || t.before.some(x => x.isSelf) : d.isOwner
    if (!isForMe) continue
    const talk = askedOf(d, t)
    if (deal && talk) {
      const { why, ...change } = talk
      item('talk', threadKey(t), deal.id, t.last.name, place, `想改“${spotText(talk)}”\n原来：${whole(talk.from) || '（没写）'}\n改成：${talk.to}${why ? `\n原因：${whole(why)}` : ''}`, t.last.at, { thread: t.id, talk: change })
      continue
    }
    const where = `${place}${r ? label(r.no, r.topic.text) : deal ? `${deal.who.mentions[0]?.name ?? '同事'}的约定` : ''}`
    item('comment', threadKey(t), r?.id ?? '', t.last.name, where, whole(t.last.text), t.last.at, { thread: t.id, full: t.last.text })
  }
  return items
}

/** 别人刚派来、还没告诉我的事，要先看一眼。对方说了要找本人的不看，直接告诉我。kinds 是我约定里的几类事，没确认约定就是空的；canReturn 是缺信息时能不能退：已经退回过，或回复格里有话（退回会盖掉它）的不退。 */
export type Fresh = { key: string; slug: string; uid: string; row: string; no: string; label: string; topic: string; kinds: Terms['kinds']; canReturn: boolean; isReplyBlank: boolean }
export const freshOf = (d: Doc): Fresh[] => {
  const pact = myPact(d)
  const kinds = pact && isConfirmed(pact) ? termsOf(pact).kinds : []
  return d.rows.flatMap(r => {
    const seen = d.seen[r.id]
    if (!seen || !isMineRow(r) || askerOf(d, r).isSelf || r.state.text !== '未送达' || r.reply.text === IN_PERSON) return []
    // 手打的名字退回去没人收得到，直接给我。
    const canReturn = kinds.some(k => k.bring) && !askerOf(d, r).isTyped && isUntouched(r) && !seen.wasReturned
    return [{ key: `${d.slug}/${seen.uid}/${seen.at}`, slug: d.slug, uid: `${d.slug}/${seen.uid}`, row: r.id, no: r.no, label: `《${d.title}》${label(r.no, r.topic.text)}`, topic: r.topic.text, kinds, canReturn, isReplyBlank: isUntouched(r) }]
  })
}
