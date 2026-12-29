// 说一句话就去掉提醒：只去掉几条，或整份文档不再看
import { expect, test, type Engine } from 'claude-code/testing'

import { band, comment, doc, edit, START, world, type FakeDoc, type FakeRow, TAG } from './fake'

const lines = async ($: Engine) => {
  const ui = await band($)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(t => t !== TAG)
  await ui.unmount()
  return texts
}
type Report = { error?: string; items: { key: string; text: string }[]; docs: { doc: string; isIgnored?: boolean }[]; ignored: { docs: { doc: string; title?: string }[]; items: { key: string; text: string }[] } }
const callTool = async ($: Engine, name: string, input: Record<string, unknown> = {}) => JSON.parse(((await $.tool.call({ tool: `mcp__pass-the-ball__${name}`, ...input } as never)) as unknown as { result: string }).result) as Report
const ignore = ($: Engine, input: Record<string, unknown>) => callTool($, 'my_turn_ignore', input)
const row = (no: string, who: string, state: string, reply = ''): FakeRow => ({ no, topic: `事项${no}`, who, state, reply })
const pact = (who: string, confirm: string) => ({ who, duty: '测试', when: '修好了要验证', needs: '版本', confirm })
const quick = (...slugs: string[]) => ({ 'settings:guest': { docs: Object.fromEntries(slugs.map(slug => [slug, { when: 'now', fact: 'draft', plan: 'draft' }])) } })

// 没有“知道了”按钮的几类也能去掉；没说到的那条留着
test('ignore_items_of_any_kind_and_keep_the_rest', async ($, on) => {
  const d: FakeDoc = { ...doc('提测', false, [row('T1', '@我', '在办'), row('T2', '@我', '待处理'), row('T3', '@我', '在办')]), pacts: [pact('@老陈', '已确认'), pact('@我', '未确认')] }
  const { clock, log } = world(on, [d], quick('提测'))
  await $.session.start(START)
  await clock.advance(16_000)
  const { items } = await callTool($, 'my_turn')
  expect(items.length).toBe(4)
  const rest = items.filter(i => i.text.includes('T3'))
  const writes = log.writes
  const after = await ignore($, { items: items.filter(i => !rest.includes(i)).map(i => i.key) })
  expect(after.items.map(i => i.key)).toEqual(rest.map(i => i.key))
  expect(after.ignored.items.length).toBe(3)
  await clock.advance(24_000)
  expect(await lines($)).toEqual(['○ 在办  《提测》T3 事项T3'])
  // 只在我这里去掉，文档不动。
  expect(log.writes).toBe(writes)
})

test('ignore_item_comes_back_when_something_new_happens', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '在办')])
  const { clock } = world(on, [d], quick('提测'))
  await $.session.start(START)
  await clock.advance(6_000)
  comment(d, 'T1', '老陈', '进展怎么样')
  await clock.advance(24_000)
  await ignore($, { items: (await callTool($, 'my_turn')).items.map(i => i.key) })
  expect(await lines($)).toEqual([])
  comment(d, 'T1', '老陈', '今天能好吗')
  await clock.advance(24_000)
  expect(await lines($)).toEqual(['● 老陈评论  《提测》T1：今天能好吗'])
})

test('ignore_items_can_be_undone', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '在办'), row('T2', '@我', '在办')])
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  const before = await lines($)
  const { ignored } = await ignore($, { items: (await callTool($, 'my_turn')).items.map(i => i.key) })
  expect(await lines($)).toEqual([])
  const after = await ignore($, { items: [ignored.items[0]!.key], undo: true })
  expect(after.ignored.items.map(i => i.key)).toEqual([ignored.items[1]!.key])
  expect(await lines($)).toEqual([before[0]!])
})

// 不看的文档：不提醒、不读、不替我收下；对方看到的一直是“未送达”
test('ignore_doc_stays_quiet_and_never_looks_received', async ($, on) => {
  const [d, other] = [doc('样例', false, [row('T1', '@我', '在办')]), doc('提测', false, [row('T1', '@我', '在办')])]
  const { clock, log } = world(on, [d, other], quick('样例', '提测'))
  await $.session.start(START)
  await clock.advance(16_000)
  const after = await ignore($, { doc: '样例' })
  expect(after.ignored.docs).toEqual([{ doc: '样例', title: '样例' }])
  expect(after.docs.find(x => x.doc === '样例')?.isIgnored).toBe(true)
  await clock.advance(12_000)
  const calls = log.calls.length
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  comment(d, 'T1', '老陈', '进展怎么样')
  await clock.advance(120_000)
  expect(await lines($)).toEqual(['○ 在办  《提测》T1 事项T1'])
  expect(log.notices).toEqual([])
  expect(d.rows[1]!.state).toBe('未送达')
  expect(log.calls.slice(calls).filter(c => c.endsWith(':样例'))).toEqual([])
})

test('ignore_doc_undone_tells_what_was_missed', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '在办')])
  const { clock, log } = world(on, [d], quick('提测'))
  await $.session.start(START)
  await clock.advance(16_000)
  await ignore($, { doc: '提测' })
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  comment(d, 'T1', '老陈', '进展怎么样')
  await clock.advance(60_000)
  expect(await lines($)).toEqual([])
  await ignore($, { doc: '提测', undo: true })
  await clock.advance(24_000)
  expect((await lines($)).sort()).toEqual(['● 老陈派给你  《提测》T2 事项T2', '● 老陈评论  《提测》T1：进展怎么样', '○ 在办  《提测》T1 事项T1'].sort())
  expect(log.notices.length).toBeGreaterThan(0)
  expect(d.rows[1]!.state).toBe('待处理')
})

// 不看的文档读不到了、改不了了，也不用告诉我；删掉的不再占着
test('ignore_doc_problems_are_not_reported', async ($, on) => {
  const docs = [doc('样例', false, [row('T1', '@我', '在办')]), doc('提测', false, [row('T1', '@我', '在办')])]
  const { clock, log } = world(on, docs)
  await $.session.start(START)
  await clock.advance(16_000)
  docs[0]!.isBroken = true
  await clock.advance(60_000)
  expect(log.status).toContain('读不到《样例》')
  await ignore($, { doc: '样例' })
  await clock.advance(24_000)
  expect(log.status).toBe(undefined)
  // 被删了也不报读不到，过一阵自己从清单里消失。
  docs.shift()
  await clock.advance(60_000)
  expect(log.status).toBe(undefined)
  await clock.advance(340_000)
  const { ignored, docs: seen } = await callTool($, 'my_turn')
  expect(ignored.docs).toEqual([])
  expect(seen.map(x => x.doc)).toEqual(['提测'])
})

// 说“这份盯紧点”就是要看它
test('ignore_doc_ends_when_i_set_how_it_reminds_me', async ($, on) => {
  const { clock } = world(on, [doc('提测', false, [row('T1', '@我', '在办')])])
  await $.session.start(START)
  await clock.advance(16_000)
  await ignore($, { doc: '提测' })
  await callTool($, 'my_turn_settings', { quietUntil: '23:00' })
  expect((await callTool($, 'my_turn')).ignored.docs.length).toBe(1)
  await callTool($, 'my_turn_settings', { doc: '提测', preset: '盯紧' })
  expect((await callTool($, 'my_turn')).ignored.docs).toEqual([])
  expect(await lines($)).toEqual(['○ 在办  《提测》T1 事项T1'])
})

test('ignore_refuses_what_it_cannot_find', async ($, on) => {
  const { clock } = world(on, [doc('提测', false, [row('T1', '@我', '在办')])])
  await $.session.start(START)
  await clock.advance(16_000)
  const [one] = (await callTool($, 'my_turn')).items
  for (const input of [{}, { items: [] }, { items: 'T1' }, { doc: '提测', items: [one!.key] }, { items: [one!.key, '没有这条'] }, { doc: '没有这份' }, { items: [one!.key], undo: true }, { doc: '提测', undo: true }]) {
    expect(typeof (await ignore($, input)).error).toBe('string')
  }
  expect(await lines($)).toEqual(['○ 在办  《提测》T1 事项T1'])
  expect((await callTool($, 'my_turn')).ignored).toEqual({ docs: [], items: [] })
})

// 办过的事不留在“忽略了哪些”里
test('ignore_list_only_shows_what_would_still_remind', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '在办')])
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  await ignore($, { items: (await callTool($, 'my_turn')).items.map(i => i.key) })
  edit(d, 'T1', { state: '已完成' })
  await clock.advance(24_000)
  expect((await callTool($, 'my_turn')).ignored.items).toEqual([])
})

// 状态没变、内容改了，也是新动静
test('ignore_item_comes_back_when_its_words_change', async ($, on) => {
  const d = doc('提测', true, [{ ...row('T1', '@小李', '待确认', '修好了'), by: '@我' }, { ...row('T2', '@我', '待处理'), by: '@小李' }])
  const { clock } = world(on, [d], quick('提测'))
  await $.session.start(START)
  await clock.advance(16_000)
  const { items } = await callTool($, 'my_turn')
  expect(items.length).toBe(2)
  await ignore($, { items: items.map(i => i.key) })
  await clock.advance(24_000)
  expect(await lines($)).toEqual([])
  edit(d, 'T1', { reply: '修不了' })
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['● 小李回复了  《提测》T1：修不了'])
  edit(d, 'T2', { topic: '换成另一件' })
  await clock.advance(12_000)
  expect((await lines($)).length).toBe(2)
  // 改过之后再去掉，还是去得掉。
  await ignore($, { items: (await callTool($, 'my_turn')).items.map(i => i.key) })
  expect(await lines($)).toEqual([])
})

// 偶尔没列出来的，不能丢了上次的样子：恢复后仍然认得出“说不行”
test('ignore_doc_missing_from_the_list_for_a_while_keeps_its_history', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待确认', '修好了')])
  const { clock } = world(on, [d, doc('别的', false, [row('T1', '@我', '在办')])], quick('提测', '别的'))
  await $.session.start(START)
  await clock.advance(16_000)
  await ignore($, { doc: '提测' })
  edit(d, 'T1', { state: '待处理' })
  d.isUnlisted = true
  await clock.advance(24_000)
  expect((await callTool($, 'my_turn')).ignored.docs.length).toBe(1)
  d.isUnlisted = false
  await clock.advance(12_000)
  await ignore($, { doc: '提测', undo: true })
  await clock.advance(24_000)
  expect((await lines($)).filter(x => x.includes('说不行')).length).toBe(1)
})

// 正在看缺不缺信息的时候说不看了：不退回、不代答、不标收到
for (const says of [{ missing: ['版本'] }, { about: 'fact', quote: '明天出包', draft: '明天' }]) test(`ignore_doc_while_a_task_is_being_checked_${says.missing ? 'returns' : 'answers'}_nothing`, async ($, on) => {
  const d: FakeDoc = { ...doc('提测', false, [row('T1', '@我', '在办')]), body: '明天出包', pacts: [pact('@老陈', '已确认'), pact('@我', '已确认')] }
  const { clock, log, net } = world(on, [d], { 'settings:guest': { docs: { 提测: { when: 'now', fact: 'auto', plan: 'draft' } } } })
  await $.session.start(START)
  await clock.advance(16_000)
  net.says = { T2: says }
  const settings = { docs: { 提测: { when: 'now', fact: 'auto', plan: 'draft' } }, ignored: ['提测'] }
  let isAsked = false
  net.onStore = async (key, _value, put) => {
    // 别的窗口里说的：判断已经开始，设置这时候才存进来。
    if (key === 'looks:guest' && !isAsked) { isAsked = true; await put('settings:guest', settings) }
  }
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  await clock.advance(36_000)
  expect(isAsked).toBe(true)
  expect(log.asked.length).toBe(1)
  expect(d.rows[1]).toMatchObject({ state: '未送达', reply: '' })
  expect(log.writes).toBe(0)
})

// 收下时没写成的，说不看之后不能再补写
test('ignore_doc_stops_retrying_to_mark_received', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '未送达')])
  d.isLocked = true
  const { clock, log } = world(on, [d], quick('提测'))
  await $.session.start(START)
  await clock.advance(16_000)
  await ignore($, { doc: '提测' })
  d.isLocked = false
  await clock.advance(400_000)
  expect(d.rows[0]!.state).toBe('未送达')
  expect(log.writes).toBe(0)
})

// 没人看着时已经读到、还没判断的事，说不看之后不花用量去判断
test('ignore_doc_is_not_sent_to_the_model', async ($, on) => {
  const d: FakeDoc = { ...doc('提测', false, [row('T1', '@我', '未送达')]), pacts: [pact('@老陈', '已确认'), pact('@我', '已确认')] }
  const { clock, log, net } = world(on, [d], quick('提测'))
  net.surfaces = []
  await $.session.start(START)
  await callTool($, 'my_turn')
  await ignore($, { doc: '提测' })
  net.surfaces = ['terminal']
  await clock.advance(30_000)
  expect(log.asked).toEqual([])
})

// 还攒着没叫我的也能去掉
test('ignore_items_still_waiting_for_their_time', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待处理')])
  const { clock } = world(on, [d], { 'settings:guest': { docs: { 提测: { when: ['23:30'], fact: 'draft', plan: 'draft' } } } })
  await $.session.start(START)
  await clock.advance(16_000)
  const { items } = await callTool($, 'my_turn')
  expect(items.length).toBe(1)
  expect((await ignore($, { items: items.map(i => i.key) })).items).toEqual([])
  expect(await lines($)).toEqual([])
})

test('ignore_at_the_same_time_loses_nothing', async ($, on) => {
  const { clock } = world(on, [doc('甲', false, [row('T1', '@我', '在办'), row('T2', '@我', '在办')]), doc('乙', false, [row('T1', '@我', '在办')])])
  await $.session.start(START)
  await clock.advance(16_000)
  const { items } = await callTool($, 'my_turn')
  await Promise.all([ignore($, { doc: '甲' }), ignore($, { doc: '乙' })])
  expect((await callTool($, 'my_turn')).ignored.docs.map(x => x.doc).sort()).toEqual(['乙', '甲'].sort())
  await Promise.all([ignore($, { doc: '甲', undo: true }), ignore($, { doc: '乙', undo: true })])
  await Promise.all(items.map(i => ignore($, { items: [i.key] })))
  expect((await callTool($, 'my_turn')).ignored.items.length).toBe(3)
})

// 发来不看的文档的链接，不拉着我去谈约定
test('ignore_doc_link_does_not_start_a_talk', async ($, on) => {
  const d: FakeDoc = { ...doc('abc123', false, [row('T1', '@我', '在办')]), pacts: [pact('@老陈', '已确认')] }
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  const send = () => $.prompt.submit({ text: 'https://claude.ai/artifact/abc123 这份不用看了', origin: { kind: 'composer' } } as never)
  await send()
  expect(log.context.length).toBe(1)
  await ignore($, { doc: 'abc123' })
  await send()
  expect(log.context).toEqual([])
})

// 事情都办完的文档也一样：偶尔没列出来，不能就忘了我说过不看它
test('ignore_finished_doc_missing_from_the_list_for_a_while_is_remembered', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '已完成')])
  const { clock } = world(on, [d, doc('别的', false, [row('T1', '@我', '在办')])])
  await $.session.start(START)
  await clock.advance(16_000)
  await ignore($, { doc: '提测' })
  d.isUnlisted = true
  await clock.advance(24_000)
  expect((await callTool($, 'my_turn')).ignored.docs.map(x => x.doc)).toEqual(['提测'])
})
