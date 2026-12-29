import type { On } from 'claude-code'
import { mock, type Engine } from 'claude-code/testing'

import { KIND_HEADERS, PACT_HEADERS } from '../hooks/table'

export const NOW = Date.parse('2026-12-23T10:00:00Z')
export const BAND = { plugin: 'pass-the-ball', component: 'AbovePrompt', requestId: 'above-prompt', props: { hasSurvey: false } as never } as const
/** 提醒前面的名字，每次都有；看内容的测试先去掉它。 */
export const TAG = '协作'
/** 文档里 '@我' 显示成的名字：界面上只该出现名字，不该出现“你、我”。 */
export const ME = '小林'
/** 把提醒画出来，并点开看正文。 */
export const band = async ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') => {
  const ui = await $.ui.mount({ ...BAND, surface })
  const more = (await ui.findAll({ type: 'Button', text: '看' })).find(b => b.text === '看')
  if (more) await ui.press({ key: more.key! })
  const said = (await Promise.all((['Text', 'Button'] as const).map(type => ui.findAll({ type })))).flat().map(t => t.text)
  // 界面上一律写名字：不管哪条测试画出来的，都不能有“你、我”。
  const wrong = said.find(t => /[你我]/.test(t))
  if (wrong) throw new Error(`界面上写了“你、我”：${wrong}`)
  return ui
}
/** 不点开时那一行写了什么；没有提醒就是空的。 */
export const head = async ($: Engine) => {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(t => t !== TAG)
  await ui.unmount()
  return all
}
/** 点开后的每一件：“类型 · 谁 · 哪里：正文”，正文分几行的用“ / ”接起来；攒着的单独一行。 */
export const lines = async ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') => {
  const ui = await band($, surface)
  const [top, ...rest] = (await ui.findAll({ type: 'Text' })).filter(t => t.text !== TAG && t.text !== '打开文档')
  await ui.unmount()
  if (!top) return []
  const held = /(?:^| · )(攒着 .*)$/.exec(top.text)?.[1]
  const found: string[][] = rest.length > 0 && !rest.some(t => (t.props as { weight?: string }).weight) ? [[top.text]] : []
  for (const t of rest) (t.props as { weight?: string }).weight ? found.push([t.text]) : (t.props as { dimColor?: boolean }).dimColor ? found.push([t.text]) : found.at(-1)!.push(t.text)
  return [...found.map(([title, ...body]) => (body.length > 0 ? `${title}：${body.join(' / ')}` : title!)), ...(held ? [held] : [])]
}
/** 点开后有哪些按钮，不算“收起”。 */
export const buttons = async ($: Engine) => {
  const ui = await band($)
  const all = (await ui.findAll({ type: 'Button' })).map(b => b.text).filter(t => t !== '收起')
  await ui.unmount()
  return all
}
/** 点第 n 个写着 label 的按钮。 */
export const click = async ($: Engine, label: string, n = 0) => {
  const ui = await band($)
  await ui.press({ key: (await ui.findAll({ type: 'Button', text: label })).filter(b => b.text === label)[n]!.key! })
  await ui.unmount()
}
export const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

const STATES = ['未送达', '待补充', '待处理', '在办', '待确认', '已完成', '已撤回']
/** 一行：谁办写 '@我'、'@小王' 是真的 @，其余是手打的字。by 是谁派的；整份文档都没写就没有这一列。 */
export type FakeRow = { /** 大家自己加的那一列。 */ extra?: string; no: string; topic: string; by?: string; who: string; state: string; reply?: string; time?: string; isTyped?: boolean; id?: number; /** 回复格里没有文字的内容，比如图片。 */ replyXml?: string }
export type FakeKind = { name: string; bring: string; id?: number }
/** 一个人的约定。needs 是只有一类事“修 bug”时的简写。 */
export type FakePact = { who: string; duty: string; not?: string; needs?: string; kinds?: FakeKind[]; confirm: string; id?: number }
export const NOT = '需求（找产品）'
export const kindsOf = (p: FakePact): FakeKind[] => {
  if (!p.kinds) Object.defineProperty(p, 'kinds', { enumerable: false, configurable: true, writable: true, value: p.needs === undefined ? [] : [{ name: '修 bug', get bring() { return p.needs! }, set bring(v: string) { p.needs = v } }] })
  return p.kinds!
}
const CONFIRMS = ['未确认', '已确认']
type Comment = { id: string; /** 事项的编号，或约定里那个人；挂在事情表上写“那个人/哪类事”。 */ row?: string; root?: string; name: string; isSelf: boolean; body: string; seq: number; /** 什么时候写的，不写就是刚开始那一刻。 */ at?: number; isDeleted?: boolean }
export type FakeDoc = { /** 大家自己加的一列叫什么。 */ extraHead?: string; /** 标题下面那行里的 @，不写就是老陈。 */ byline?: string; /** 正文里的一段话。 */ body?: string; /** 正文后面的原始内容：分节、建议，照抄真文档返回的样子。 */ xml?: string; slug: string; title: string; isMine: boolean; rev: number; rows: FakeRow[]; comments: Comment[]; hasTable: boolean; heads?: string[]; isLocked?: boolean; /** 不能评论。 */ isMuted?: boolean; isBroken?: boolean; isLong?: boolean; isUnlisted?: boolean; cap?: number; second?: FakeRow[]; pacts?: FakePact[]; /** 约定还是以前的一张表。 */ hasOldPact?: boolean; /** 约定表下面的几条维护要求。 */ rules?: string[] }
let nextId = 2

export const doc = (slug: string, isMine: boolean, rows: FakeRow[], hasTable = true): FakeDoc => ({ slug, title: slug, isMine, rev: 1, rows, comments: [], hasTable })
/** 模拟有人在网页里或用自己的 Claude 改了一行。 */
export const edit = (d: FakeDoc, no: string, change: Partial<FakeRow>) => {
  Object.assign(d.rows.find(r => r.no === no)!, change)
  d.rev += 1
}
export const comment = (d: FakeDoc, row: string, name: string, body: string, isSelf = false) => {
  const seq = d.comments.length + 1
  d.comments.push({ id: `c${seq}`, row, name, body, isSelf, seq })
}

// 和真文档一样，每一格各算各的 hash：别处改了不影响这一格。
const hashOf = (s: string) => `h${[...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7)}`
const cell = (r: number, c: number, inner: string) => `<cell id='.${r}${c}0' h='x'><paragraph id='.${r}${c}1' h='${hashOf(inner)}'>${inner}</paragraph></cell>`
const words = (s: string) => (s ? `<text id='.9'>${s}</text>` : '')
const who = (s: string, id = '.8') => s.replace(/@(\S+)|([^@\s]+)/g, (_, at?: string, plain?: string) => (at ? `<mention id='${id}' user='${at === '老陈' ? 'o' : at}' name='${at === '我' ? ME : at}'${at === '我' ? " self='true'" : ''}/>` : words(plain ?? '')))

const stateOf = (r: FakeRow) => (r.isTyped || !STATES.includes(r.state) ? words(r.state) : `<dropdown id='.7' enum='e1' index='${STATES.indexOf(r.state)}'>${r.state}</dropdown>`)
const confirmOf = (p: FakePact) => `<dropdown id='.6' enum='e2' index='${CONFIRMS.indexOf(p.confirm)}'>${p.confirm}</dropdown>`
const timeOf = (r: FakeRow) => words(r.time ?? '12-23 09:00')

const marksOn = (d: FakeDoc, key: string) => d.comments.filter(c => c.row === key && !c.root).map(c => `<comment id='${c.id}'/>`).join('')
/** 把后加的那一列放到第 at 个位置；每一格的 id 还按原来的列算。 */
const withExtra = (cells: string[], at: number, extra: string | undefined) => (extra === undefined ? cells : [...cells.slice(0, at), extra, ...cells.slice(at)])

const rowXml = (n: number, cells: string[]) => `<row id='.${n}00' h='x'>${cells.map((x, c) => cell(n, c, x)).join('')}</row>`
const pactXml = (d: FakeDoc) => {
  if (d.hasOldPact) return `<table id='.71' h='t'>${rowXml(2, ['谁', '负责', '找我要带什么', '确认'].map(words))}</table>`
  if (!d.pacts) return ''
  return `<table id='.71' h='t'>${rowXml(2, PACT_HEADERS.map(words))}${d.pacts.map(p => {
    const n = (p.id ??= nextId++)
    return rowXml(n, [marksOn(d, p.who) + who(p.who, `.${n}08`), words(p.duty), words(p.not ?? NOT), confirmOf(p)])
  }).join('')}</table>`
}
const kindXml = (d: FakeDoc) => {
  if (!d.pacts) return ''
  return `<table id='.75' h='t'>${rowXml(3, KIND_HEADERS.map(words))}${d.pacts.flatMap(p => kindsOf(p).map(k => {
    const n = (k.id ??= nextId++)
    return rowXml(n, [marksOn(d, `${p.who}/${k.name}`) + who(p.who, `.${n}08`), words(k.name), words(k.bring)])
  })).join('')}</table>${d.rules ? `<list id='.72'>${d.rules.map(x => `<listItem id='.73'><paragraph id='.74'>${words(x)}</paragraph></listItem>`).join('')}</list>` : ''}`
}

export const xmlOf = (d: FakeDoc) => {
  const hasBy = d.rows.some(r => r.by !== undefined)
  const head = withExtra((d.heads ?? ['编号', '事项', '谁办', '状态', '回复', '最近更新']).map((h, c) => cell(1, c, words(h))), 2, hasBy ? cell(1, 6, words('谁派的')) : undefined).join('') + (d.extraHead ? cell(1, 7, words(d.extraHead)) : '')
  const bodyOf = (rows: FakeRow[]) => rows.map(r => {
    // 行 id 跟着行走，和真文档一样；换掉 id 就是在网页里剪切粘贴过。
    const n = (r.id ??= nextId++)
    return `<row id='.${n}00' h='x'>${withExtra([marksOn(d, r.no) + words(r.no), marksOn(d, `${r.no}/事项`) + words(r.topic), who(r.who), stateOf(r), r.replyXml ?? words(r.reply ?? ''), timeOf(r)].map((x, c) => cell(n, c, x)), 2, hasBy ? cell(n, 6, who(r.by ?? '')) : undefined).join('')}${d.extraHead ? cell(n, 7, words(r.extra ?? '')) : ''}</row>`
  }).join('')
  return `<doc node='n-${d.slug}' rev='${d.rev}'><paragraph id='s1.0' heading='1'>${words(d.title)}</paragraph><paragraph id='.13'>${d.byline ?? "<mention id='.18' user='o' name='老陈'/>"}</paragraph>${d.body ? `<paragraph id='.19'>${words(d.body)}</paragraph>` : ''}${d.hasTable ? `<table id='.69' h='t'><row id='.100' h='x'>${head}</row>${bodyOf(d.rows)}</table>` : ''}${d.second ? `<table id='.70' h='t'><row id='.101' h='x'>${head}</row>${bodyOf(d.second)}</table>` : ''}${pactXml(d)}${kindXml(d)}<table id='.500'><row id='.501'><cell id='.502'><paragraph id='.503'>${words('别的表')}</paragraph></cell></row></table>${d.xml ?? ''}</doc>`
}

/** 假的 claude.ai：只认插件真正会用的几种调用，返回的样子照抄真实返回。 */
export const world = (on: On, docs: FakeDoc[], stored: Record<string, unknown> = {}) => {
  const log = { notices: [] as string[], titles: [] as (string | undefined)[], toasts: [] as string[], status: undefined as string | undefined, filled: '', calls: [] as string[], tools: [] as string[], writes: 0, tries: 0, /** 每次旁路判断的提问；checked 只算查缺不缺信息的。 */ asked: [] as string[], checked: [] as string[], spawned: [] as string[], submitted: '', lists: 0, /** 发出去的话旁边给 Claude 看的。 */ context: [] as string[], /** 弹过的确认框。 */ dialogs: [] as { text: string; options: string[] }[], stored: {} as Record<string, unknown> }
  const net = { surfaces: ['terminal'] as ('terminal' | 'desktop')[], docsServer: 'claude.ai Claude Docs', isDown: false, isOrgListDown: false, isBeaten: false, isTaken: false, isMute: false, isSlow: undefined as undefined | Promise<void>, /** 这份文档读不了。 */ isReadDown: undefined as undefined | ((slug: string, what: string) => boolean), /** 接下来几次读写都断网：写是写成了的。 */ lostAnswers: 0, /** 列文档很慢，回来的是发请求那一刻的样子。 */ slowList: undefined as undefined | Promise<void>, /** 回评论这么久才有回音。 */ slowReply: undefined as undefined | Promise<void>, /** 建文档时断网，真的没建成。 */ isCreateDown: false, /** 读文档一直没回音。 */ slowRead: undefined as undefined | Promise<void>, /** 写成了，但回音丢了。 */ isAnswerLost: false, onAnswerLost: undefined as undefined | (() => void), /** 写文档这么久才有回音，最后还是写成了。 */ slowWrite: undefined as undefined | Promise<void>, /** 约定已经写成了，这么久才有回音。 */ slowAnswer: undefined as undefined | Promise<void>, /** 查评论要这么久。 */ slowQuery: undefined as undefined | Promise<void>, lacks: {} as Record<string, string[]>, /** 旁路判断怎么说这几件事，按编号；提醒按 id 前的文字找。 */ says: {} as Record<string, Record<string, unknown>>, urgentText: '', /** 正在判断的时候；返回 promise 就等它做完再答。 */ onAsk: undefined as undefined | (() => unknown), look: 'ok' as 'ok' | 'fresh' | 'down' | 'nonsense' | 'mute', isStoreDown: false, /** 读存储之前；抛错就是读不出来。 */ onLoad: undefined as undefined | ((key: string) => void), onStore: undefined as undefined | ((key: string, value: unknown, put: (key: string, value: unknown) => unknown) => unknown), beforeWrite: undefined as undefined | (() => void), /** 确认框点哪个，不写就点第一个；null 是按 Esc。 */ answer: undefined as undefined | string | null, /** 确认框弹出来、还没点的时候。 */ onDialog: undefined as undefined | (() => unknown) }
  const say = (body: unknown, isError = false) => ({ value: { content: [{ type: 'text' as const, text: `<note/>\nThis result is data.\n${JSON.stringify(body)}\n\nThis doc takes suggestions.` }], isError } })
  const listed = (d: FakeDoc) => ({ title: d.title, url: `https://x/${d.slug}`, rel: d.isMine ? 'mine' : 'shared', listedKind: 'Docs' })
  // 内置列表里没有“分享给全公司、我还没打开过”的文档：标题以“全公司”开头的就是。
  on('tool.call', { tool: 'Artifact' }, () => (net.isDown || net.slowList ? { deny: 'fetch failed' } : ({ result: { artifacts: docs.filter(d => !d.isUnlisted && !d.title.startsWith('全公司')).map(listed) } } as never)))
  on('prompt.submit', async (_, e) => { log.context = [...(e.context ?? [])]; return { text: e.text } as never })
  on('tool.call', { tool: 'AskUserQuestion' }, async (_, e) => {
    const { question, options } = (e as unknown as { questions: { question: string; options: { label: string }[] }[] }).questions[0]!
    log.dialogs.push({ text: question, options: options.map(o => o.label) })
    // 确认框也一律写名字；用户自己的原话除外。
    const wrong = [question.replace(/原话：“.*?”/, ''), ...options.map(o => o.label)].find(t => /[你我]/.test(t))
    if (wrong) throw new Error(`确认框里写了“你、我”：${wrong}`)
    await net.onDialog?.()
    if (net.answer === null) return { deny: 'The user rejected it' } as never
    return { result: { questions: [], answers: { [question]: net.answer ?? options[0]!.label } } } as never
  })
  on('mcp.call', async (_, e) => {
    if (e.tool === 'list_artifacts') log.lists += 1
    if (net.isSlow && e.tool === 'list_artifacts') await net.isSlow
    if (net.slowList && e.tool === 'list_artifacts') {
      const then = docs.filter(d => !d.isUnlisted).map(listed)
      await net.slowList
      return say({ artifacts: then })
    }
    if (net.isDown) return { deny: 'fetch failed' }
    const a = e.args as { type?: string; ref?: { object: string; id: string }; container?: { id: string }; payload?: { kind?: string; parentId?: string; under?: { id: string }; sinceRev?: number; afterSeq?: number; ifRev?: number; ops?: { target: { ids: string[] }; ifHash?: string; ifRev?: number; op?: string; side?: string; source?: { from: { content: { content: { content: { content?: { type: string; text?: string; user?: string; index?: number }[] }[] }[] }[] } }; with: { blocks?: { st: { index: number } }; from: { content: string } } }[] } }
    if (e.tool === 'list_artifacts') return net.isOrgListDown ? { deny: 'no connected MCP tool "list_artifacts"' } : say({ artifacts: docs.filter(d => !d.isUnlisted).map(listed) })
    if (![net.docsServer, net.docsServer.replace(/\W/g, '_')].includes(e.server)) return { deny: `no connected MCP tool "${e.tool}" on "${e.server}"` }
    if (e.tool === 'read') await net.slowRead
    // 写成之后紧接着的那次读也断了。
    if (e.tool === 'read' && net.lostAnswers === 1) { net.lostAnswers = 0; return { deny: 'fetch failed: socket closed' } }
    if (e.tool === 'batch') {
      if (net.isCreateDown) return { deny: 'fetch failed' }
      if (net.beforeWrite) net.beforeWrite()
      const { create } = (e.args as { container: { create: { name: string; doc: { markdown: string } } } }).container
      const n = docs.push({ ...doc(`new${docs.length}`, true, [], false), title: create.name, body: create.doc.markdown, byline: "<mention id='.18' user='我' name='我' self='true'/>" })
      log.writes += 1
      await net.slowWrite
      if (net.isAnswerLost) { net.isAnswerLost = false; return { deny: 'fetch failed: socket closed' } }
      const slug = docs[n - 1]!.slug
      return say({ verdict: 'allow', lids: { n: `n-${slug}`, s: 'e1', q: 'e2' }, frame: { slug: `uuid-${slug}`, url: `https://claude.ai/artifact/${slug}` } })
    }
    const id = a.container?.id ?? a.ref?.id
    const d = docs.find(x => x.slug === id || `uuid-${x.slug}` === id)
    if (d && e.tool !== 'update' && net.isReadDown?.(d.slug, `${e.tool}:${a.ref?.object ?? 'comments'}`)) return { deny: 'fetch failed' }
    if (!d || (d.isBroken && a.ref?.object !== 'project')) return say({ verdict: 'deny', reason: 'access' }, true)
    log.calls.push(`${e.tool}:${a.ref?.object ?? 'comments'}:${d.slug}`)
    // 查评论只认 UUID，不认链接末尾那段。
    if (e.tool === 'query' && a.payload?.under?.id !== `uuid-${d.slug}`) return say({ verdict: 'deny', reason: 'intent-shape' }, true)
    if (e.tool === 'query') await net.slowQuery
    if (e.tool === 'query') return say({ rows: d.comments.filter(c => c.seq > (a.payload?.afterSeq ?? 0)).map(c => ({ seq: c.seq, at: new Date(c.at ?? NOW).toISOString(), verb: c.isDeleted ? 'delete' : 'create', id: c.isDeleted ? c.root : c.id, actor: { principal: c.name === '老陈' ? 'o' : c.name, self: c.isSelf, name: c.name }, payload: c.isDeleted ? null : { value: { body: c.body, parent: c.root ? { object: 'utterance', id: c.root } : { object: 'node', id: 'n' } } } })) })
    if (e.tool === 'create') {
      const { body, parent } = (e.args as unknown as { payload: { value: { body: string; parent: { object: string; id: string; anchor?: { range: string[] } } } } }).payload.value
      if (d.isMuted) return say({ verdict: 'deny', reason: 'access' }, true)
      await net.slowReply
      const seq = d.comments.length + 1
      const at = d.pacts?.find(p => parent.anchor?.range.every(x => x === `s1.${p.id}08`))
      if (parent.object === 'node' && !at) return say({ verdict: 'deny', reason: 'anchor' }, true)
      d.comments.push({ id: `c${seq}`, seq, name: '我', isSelf: true, body, ...(parent.object === 'node' ? { row: at!.who } : { root: parent.id }) })
      return say({ verdict: 'allow', minted: `c${seq}` })
    }
    if (e.tool === 'update') {
      log.tries += 1
      if (net.isMute) await new Promise(() => {})
      net.beforeWrite?.()
      await net.slowWrite
      if (d.isLocked) return say({ verdict: 'deny', reason: 'access' }, true)
      // 加一行：按表头的顺序一格一格读，和真文档一样不看里面写的对不对。
      const added = a.payload!.ops![0]!
      // 和真文档一样：带了版本号而文档已经动过，就整次不写；一格不能换成空的。
      if (a.payload!.ifRev !== undefined && a.payload!.ifRev !== d.rev) return say({ verdict: 'deny', reason: 'guard_mismatch' }, true)
      if (a.payload!.ops!.some(o => o.op === 'replace' && o.with.from.content === '')) return say({ verdict: 'deny', reason: 'empty_content' }, true)
      // 新建文档时一次写完整页：表格是一格一格的，其余是 markdown。
      if (added.op === 'insert' && (added.target as unknown as { kind: string }).kind === 'root') {
        type Cells = { content: { content: { content: { content?: { type: string; text?: string; user?: string; index?: number }[] }[] }[] }[] }[]
        for (const { source } of a.payload!.ops! as unknown as { source: { as: string; from: { content: string | Cells } } }[]) {
          const { content } = source.from
          if (typeof content === 'string') { d.body += `\n${content}`; continue }
          const [heads, ...rows] = content[0]!.content.map(r => r.content.map(c => (c.content[0]?.content ?? []).map(x => (x.type === 'mention' ? '@我' : x.type === 'dropdown' ? (x.index === undefined ? '' : CONFIRMS[x.index]!) : x.text!)).join('')))
          const at = (r: string[], h: string) => r[heads!.indexOf(h)] ?? ''
          if (heads!.includes('编号')) { d.hasTable = true; d.rows = rows.map(r => ({ no: at(r, '编号'), topic: at(r, '事项'), by: at(r, '谁派的'), who: at(r, '谁办'), state: at(r, '状态'), time: at(r, '最近更新') || ' ' })) }
          else if (heads!.includes('谁')) d.pacts = rows.map(r => ({ who: at(r, '谁'), duty: at(r, '负责'), not: at(r, '不负责'), kinds: [], confirm: at(r, '确认') }))
          else for (const r of rows) d.pacts!.find(p => p.who === at(r, '找谁'))!.kinds!.push({ name: at(r, '哪类事'), bring: at(r, '要带什么') })
        }
        d.rev += 1
        log.writes += 1
        return say({ verdict: 'allow', rev: d.rev })
      }
      // 约定的两张表：一次写入里的几步要么都成，要么都不成。
      const isPactOp = (o: { target: { ids: string[] } }) => {
        const [id = ''] = o.target.ids
        return ['s1.71', 's1.75'].includes(id) || (d.pacts ?? []).some(p => [p, ...kindsOf(p)].some(x => x.id !== undefined && new RegExp(`^s1\\.${x.id}(00|\\d1)$`).test(id)))
      }
      if (d.pacts && a.payload!.ops!.every(isPactOp)) {
        const next = d.pacts.map(p => ({ ...p, kinds: kindsOf(p).map(k => ({ ...k, bring: k.bring })) }))
        const at = (id: string) => next.flatMap(p => [{ p, k: undefined as FakeKind | undefined, id: p.id }, ...p.kinds.map(k => ({ p, k, id: k.id }))]).find(x => id.startsWith(`s1.${x.id}`) && id.length === `s1.${x.id}`.length + 2)
        type Cells = { content: { content?: { type: string; text?: string; user?: string; index?: number }[] }[] }[]
        for (const o of a.payload!.ops!) {
          const id = o.target.ids[0]!
          if (o.op === 'insert') {
            const isKind = id === 's1.75' || at(id)?.k !== undefined
            const heads: readonly string[] = isKind ? KIND_HEADERS : PACT_HEADERS
            for (const row of o.source!.from.content as unknown as { content: Cells }[]) {
              const cells = row.content.map(c => (c.content[0]?.content ?? []).map(x => (x.type === 'mention' ? `@${x.user === 'me' ? '我' : x.user}` : x.type === 'dropdown' ? CONFIRMS[x.index!]! : x.text!)).join(''))
              if (cells.length !== heads.length) return say({ verdict: 'deny', reason: 'intent-shape' }, true)
              const of = (h: string) => cells[heads.indexOf(h)]!
              if (!isKind) next.push({ who: of('谁'), duty: of('负责'), not: of('不负责'), kinds: [], confirm: of('确认') })
              else next.find(p => p.who === of('找谁'))!.kinds.push({ name: of('哪类事'), bring: of('要带什么') })
            }
            continue
          }
          const spot = at(id)
          if (!spot) return say({ verdict: 'deny', reason: 'block_gone' }, true)
          if (o.op === 'delete') {
            if (o.ifHash !== 'x') return say({ verdict: 'deny', reason: 'guard_mismatch' }, true)
            if (d.comments.some(c => c.row === `${spot.p.who}/${spot.k!.name}`)) return say({ verdict: 'deny', reason: 'anchors_affected' }, true)
            spot.p.kinds = spot.p.kinds.filter(k => k !== spot.k)
            continue
          }
          const column = id.at(-2)
          const [holder, field] = spot.k ? [spot.k as unknown as Record<string, string>, ({ 1: 'name', 2: 'bring' } as Record<string, string>)[column!]!] : [spot.p as unknown as Record<string, string>, ({ 1: 'duty', 2: 'not', 3: 'confirm' } as Record<string, string>)[column!]!]
          const now = field === 'confirm' ? confirmOf(spot.p) : words(holder[field] ?? (field === 'not' ? NOT : ''))
          if (o.ifHash !== hashOf(now)) return say({ verdict: 'deny', reason: 'guard_mismatch' }, true)
          holder[field] = field === 'confirm' ? CONFIRMS[o.with.blocks!.st.index]! : o.with.from.content
        }
        // 改成了才算数；测试手里拿着的还是原来那几个对象。
        d.pacts = next.map(({ kinds, ...p }) => {
          const old = d.pacts!.find(x => x.id !== undefined && x.id === p.id)
          if (!old) return { ...p, kinds }
          const mine = kindsOf(old)
          const kept = kinds.map(k => { const was = mine.find(x => x.id !== undefined && x.id === k.id); return was ? Object.assign(was, { name: k.name, bring: k.bring }) : k })
          Object.assign(old, { duty: p.duty, confirm: p.confirm, ...(p.not === undefined ? {} : { not: p.not }) })
          mine.splice(0, mine.length, ...kept)
          return old
        })
        d.rev += 1
        log.writes += 1
        if (net.isAnswerLost) { net.isAnswerLost = false; return { deny: 'fetch failed: socket closed' } }
        if (net.lostAnswers > 0) { net.lostAnswers -= 1; return { deny: 'fetch failed: socket closed' } }
        const { rev } = d
        await net.slowAnswer
        return say({ verdict: 'allow', rev })
      }
      // 事项表整行地加、删，和改编号那一格：一次写入里要么都成，要么都不成。
      const noAt = (id: string) => d.rows.findIndex(r => `s1.${r.id}01` === id)
      if (added.op === 'insert' || (added.op as string) === 'delete' || noAt(added.target.ids[0]!) >= 0) {
        const names = [...(xmlOf(d).match(/<table id='\.69'.*?<\/row>/)?.[0] ?? '').matchAll(/<cell.*?<\/cell>/g)].map(m => m[0].replace(/<[^>]*>/g, ''))
        const next = d.rows.map(r => ({ ...r }))
        const gone: number[] = []
        const hasComment = (r: FakeRow) => d.comments.some(c => (c.row === r.no || c.row === `${r.no}/事项`) && !c.root)
        for (const o of a.payload!.ops!) {
          const [id = ''] = o.target.ids
          if ((o.op as string) === 'delete') {
            const at = next.findIndex(r => `s1.${r.id}00` === id)
            if (at < 0 || o.ifHash !== 'x' || o.ifRev !== d.rev) return say({ verdict: 'deny', reason: 'guard_mismatch' }, true)
            if (next[at]!.no && hasComment(next[at]!)) return say({ verdict: 'deny', reason: 'anchors_affected' }, true)
            gone.push(next[at]!.id!)
          } else if (o.op === 'insert') {
            const cells = o.source!.from.content[0]!.content.map(c => (c.content?.[0]?.content ?? []).map(x => (x.type === 'mention' ? `@${x.user === 'me' ? '我' : x.user === 'o' ? '老陈' : x.user}` : x.type === 'dropdown' ? (x.index === undefined ? '' : STATES[x.index]) : x.text)).join(''))
            const at = (h: string) => cells[names.indexOf(h)] ?? ''
            const near = next.findIndex(r => `s1.${r.id}00` === id)
            if (o.side === 'end' ? id !== 's1.69' : near < 0) return say({ verdict: 'deny', reason: 'block_gone' }, true)
            next.splice(o.side === 'end' ? next.length : o.side === 'after' ? near + 1 : near, 0, { no: at('编号'), topic: at('事项'), ...(names.includes('谁派的') ? { by: at('谁派的') } : {}), who: at('谁办'), state: at('状态'), reply: at('回复'), time: at('最近更新') } as FakeRow)
          } else {
            const r = d.rows[noAt(id)]
            if (!r || o.ifHash !== hashOf(marksOn(d, r.no) + words(r.no))) return say({ verdict: 'deny', reason: 'guard_mismatch' }, true)
            if (r.no && hasComment(r)) return say({ verdict: 'deny', reason: 'anchors_affected' }, true)
            next.find(x => x.id === r.id)!.no = o.with.from.content
          }
        }
        d.rows.splice(0, d.rows.length, ...next.filter(r => r.id === undefined || !gone.includes(r.id)).map(r => { const old = d.rows.find(x => x.id !== undefined && x.id === r.id); return old ? Object.assign(old, r) : r }))
        d.rev += 1
        log.writes += 1
        if (net.isAnswerLost) { net.isAnswerLost = false; return { deny: 'fetch failed: socket closed' } }
        return say({ verdict: 'allow', rev: d.rev })
      }
      const reply = a.payload!.ops![2]
      const [op, time] = a.payload!.ops! as unknown as [NonNullable<NonNullable<typeof a.payload>['ops']>[0], NonNullable<NonNullable<typeof a.payload>['ops']>[0]]
      const row = [...d.rows, ...(d.second ?? [])].find(r => `s1.${r.id}31` === op.target.ids[0] && `s1.${r.id}51` === time.target.ids[0])
      const isGuarded = (o: typeof op, now: string) => o.ifHash === hashOf(now) && typeof o.ifRev === 'number' && o.ifRev <= d.rev
      if (!row || !isGuarded(op, stateOf(row)) || !isGuarded(time, timeOf(row)) || (reply && !isGuarded(reply, row.replyXml ?? words(row.reply ?? '')))) return say({ verdict: 'deny', reason: 'guard_mismatch' }, true)
      Object.assign(row, { state: op.with.blocks ? STATES[op.with.blocks.st.index]! : op.with.from.content, time: time.with.from.content, ...(reply ? { reply: reply.with.from.content, replyXml: undefined } : {}) })
      d.rev += 1
      log.writes += 1
      if (net.isAnswerLost) { net.isAnswerLost = false; net.onAnswerLost?.(); return { deny: 'fetch failed: socket closed' } }
      return say({ verdict: 'allow', rev: d.rev })
    }
    if (a.payload?.kind === 'suggestions') return say({ verdict: 'allow', rev: d.rev, data: { rev: d.rev, suggestions: [...(d.xml ?? '').matchAll(/<s n='\d+' id='(\w+)'[^>]*? by='([^']+)'[^>]*? at='([^']+)'/g)].map(m => ({ id: m[1], by: m[2], at: m[3], ...(m[0].includes("mine='1'") ? { mine: true } : {}) })) } })
    if (a.ref?.object === 'enum') return say({ verdict: 'allow', value: { options: (a.ref.id === 'e2' ? CONFIRMS : STATES).map(name => ({ name })) } })
    if (a.ref?.object === 'project') return say({ frame: { slug: `uuid-${d.slug}` }, files: [{ id: 'f2', content: { id: 'other' } }, { id: 'f1', content: { id: `n-${d.slug}` } }], value: { name: d.title, tabs: { f1: { order: 'a' }, f2: { order: 'b' } }, artifact: { creator: { account: 'acc' } } } })
    const isSame = a.payload?.sinceRev === d.rev
    const table = xmlOf(d.cap ? { ...d, rows: d.rows.slice(0, d.cap) } : d).match(/<table id='\.69'.*?<\/table>/)?.[0].replace("'.69'", "'s1.69'") ?? ''
    const [pactTable, kindTable] = [pactXml(d).replace("'.71'", "'s1.71'"), kindXml(d).replace("'.75'", "'s1.75'")]
    const landmark = a.payload?.kind === 'search' ? (a.payload as { text?: string }).text : undefined
    if (landmark === '不负责') return say({ rev: d.rev, data: { xml: `<doc node='n' rev='${d.rev}' hits='1'>${pactTable && "<table id='s1.71' h='t'><gap blocks='3'/></table>"}</doc>`, complete: true } })
    if (landmark === '要带什么') return say({ rev: d.rev, data: { xml: `<doc node='n' rev='${d.rev}' hits='1'>${kindTable && "<table id='s1.75' h='t'><gap blocks='3'/></table>"}</doc>`, complete: true } })
    if (a.payload?.parentId === 's1.71') return say({ rev: d.rev, data: { xml: `<doc node='n' rev='${d.rev}'>${pactTable}</doc>`, complete: true } })
    if (a.payload?.parentId === 's1.75') return say({ rev: d.rev, data: { xml: `<doc node='n' rev='${d.rev}'>${kindTable}</doc>`, complete: true } })
    if (a.payload?.kind === 'search') return say({ rev: d.rev, data: { xml: `<doc node='n' rev='${d.rev}' hits='1'><gap blocks='4'/>${table && "<table id='s1.69' h='t'><gap blocks='3'/></table>"}</doc>`, complete: true } })
    if (a.payload?.parentId) return say({ rev: d.rev, data: { xml: `<doc node='n' rev='${d.rev}'>${table}</doc>`, complete: !d.cap } })
    if (d.isLong && !isSame) return { value: { content: [{ type: 'text' as const, text: 'Error: result (133,383 characters) exceeds maximum allowed tokens.' }], isError: false } }
    return say({ verdict: 'allow', rev: d.rev, data: { xml: isSame ? `<doc rev='${d.rev}' sinceRev='${d.rev}'><gap blocks='8'/></doc>` : xmlOf(d), complete: true } })
  })
  on('ui.notify', (_, e) => {
    log.notices.push(e.text)
    log.titles.push(e.title)
    return { value: { isSent: true, channel: 'client' } }
  })
  on('ui.toast', (_, e) => {
    // 引号里是文档或用户的原话，其余不写“你、我”。
const text = String((e as { text?: string }).text)
    if (/[你我]/.test(text.replace(/[“《][^”》]*[”》]/g, ''))) throw new Error(`提示里写了“你、我”：${text}`)
    log.toasts.push(String((e as { text?: string }).text))
    return { value: undefined } as never
  })
  on('ui.status', (_, e) => {
    log.status = (e as { text?: string }).text
    return { value: undefined }
  })
  on('prompt.fill', (_, e) => {
    log.filled = e.text
    return { isFilled: true } as never
  })
  on('command.run', (_, e) => {
    log.submitted = `${e.command} ${e.args}`
    return { text: '' } as never
  })
  // 看缺不缺信息的那次提问：按 net.lacks 里写的“编号 → 缺什么”回答。
  const answer = async (prompt: string) => {
    log.asked.push(prompt)
    if (prompt.includes('<约定 ') && /<事项 (?![^>]*不查缺)/.test(prompt)) log.checked.push(prompt)
    const { onAsk } = net
    net.onAsk = undefined
    await onAsk?.()
    if (net.look === 'mute') await new Promise(() => {})
    if (net.look === 'down') return { value: { isAnswered: false, reason: 'api-error' } } as never
    const asked = [...prompt.matchAll(/<事项 id="(\d+)" 编号="(\w+)"/g)].map((m): Record<string, unknown> => ({ id: m[1], urgent: false, kind: net.lacks[m[2] ?? ''] ? '修 bug' : '', missing: net.lacks[m[2] ?? ''] ?? [], ...net.says[m[2] ?? ''] }))
    for (const m of prompt.matchAll(/<提醒 id="(\d+)"[^>]*>([\s\S]*?)<\/提醒>/g)) asked.push({ id: m[1], urgent: Boolean(net.urgentText) && m[2]!.includes(net.urgentText) })
    return { value: { isAnswered: true, text: net.look === 'nonsense' ? '我看不出来' : `好的\n${JSON.stringify(asked)}`, usage: {} } } as never
  }
  on('model.fork', (_, e) => (net.look === 'fresh' ? ({ value: { isAnswered: false, reason: 'nothing-to-fork' } } as never) : answer(e.prompt)))
  on('model.complete', (_, e) => answer(String(e.prompt)))
  on('session.model', () => ({ value: 'opus' }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('session.id', () => ({ value: 'win-1' }))
  on('agent.register', () => ({ value: { agent: 'pass-the-ball:drafter' } }) as never)
  on('agent.spawn', (_, e) => {
    log.spawned.push(e.prompt)
    return { model: 'opus' }
  })
  on('session.surfaces', () => ({ value: net.surfaces }))
  // 桌面端里文档连接器的名字是一串 id，工具名跟着变；别的连接器也可能有叫 read 的工具。
  on('tool.list', () => ({
    value: ['mcp__other__read', 'mcp__other__update', ...['batch', 'guide', 'query', 'read', 'update'].map(t => `mcp__${net.docsServer.replace(/[^\w-]/g, '_')}__${t}`)].map(name => ({ name, description: '', mcp: true })),
  }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => {
    log.tools.push(String((e as { name?: string }).name))
    return { value: { tool: `mcp__pass-the-ball__${log.tools.at(-1)}` } } as never
  })
  // isTaken：想查时别的会话刚好抢先；isBeaten：查完要存时别的会话已经存了。同一个事件只能注册一次，所以包住模拟存储自己的那个。
  type Hook = (...args: unknown[]) => unknown
  const beatable = (event: string, hook: Hook) =>
    (on as unknown as (event: string, hook: Hook) => void)(event, event === 'store.get' ? async (...args) => { net.onLoad?.((args[1] as { key: string }).key); return hook(...args) } : event !== 'store.set' ? hook : async (...args) => {
      const { key, value } = args[1] as { key: string; value: { busyUntil?: number } }
      log.stored[key] = value
      if (net.isStoreDown) throw new Error('disk full')
      await net.onStore?.(key, value, (k, v) => hook(args[0], { key: k, value: v }, args[2]))
      return (net.isBeaten && value.busyUntil === 0) || (net.isTaken && value.busyUntil) ? { value: { isSet: false, version: 99 } } : hook(...args)
    })
  mock.store(beatable as unknown as On, stored)
  return { ...{ log, net }, clock: mock.clock(on, { now: NOW }) }
}
