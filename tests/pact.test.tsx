// 第二版第 1 步：约定、补齐、退回
import { expect, test, type Engine } from 'claude-code/testing'

import { plainText } from '../hooks/table'
import { newDoc } from '../hooks/turn'
import { band, doc, edit, NOW, START, world, xmlOf, type FakeDoc, TAG } from './fake'

const lines = async ($: Engine) => {
  const ui = await band($)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(t => t !== TAG)
  await ui.unmount()
  return texts
}
const click = async ($: Engine, label: string) => {
  const ui = await band($)
  await ui.press({ key: (await ui.findAll({ type: 'Button', text: label }))[0]!.key! })
  await ui.unmount()
}
const row = (no: string, who: string, state: string, reply = '') => ({ no, topic: `事项${no}`, who, state, reply })
const pact = (who: string, confirm = '已确认', needs = 'Bug 带版本和复现步骤') => ({ who, duty: 'iOS 修复', needs, confirm })
/** 老陈的文档，我确认过约定。 */
const theirs = (...rows: ReturnType<typeof row>[]): FakeDoc => ({ ...doc('发版', false, rows), pacts: [pact('@我'), pact('@小李', '未确认')] })
const SHOWN = ['● 老陈派给你  《发版》T1 事项T1']

// U18 约定等我确认：提醒一次，点可以才生效；别人的不提醒我
test('av_pact_reminds_me_until_i_agree', async ($, on) => {
  const d: FakeDoc = { ...doc('发版', false, []), pacts: [pact('@小李', '未确认'), pact('@我', '未确认')] }
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  expect(await lines($)).toEqual(['● 请确认约定  《发版》你负责iOS 修复；找你要带：Bug 带版本和复现步骤'])
  expect(log.notices.length).toBe(1)
  await click($, '改一下')
  expect(log.filled).toBe('《发版》约定里我那行改成：')
  await click($, '可以')
  await clock.advance(1_000)
  expect(d.pacts!.map(p => p.confirm)).toEqual(['未确认', '已确认'])
  // 顺手选一档提醒方式，选完就没了。
  expect((await lines($)).map(l => l.slice(0, 13))).toEqual(['● 《发版》的事怎么叫你？'])
  await click($, '平常')
  expect(await lines($)).toEqual([])
})

// U18.1 点之前内容被改了：不替我确认没看过的内容
test('av_pact_changed_before_click_is_not_agreed', async ($, on) => {
  const d: FakeDoc = { ...doc('发版', false, []), pacts: [pact('@我', '未确认')] }
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  d.pacts![0]!.duty = 'iOS 和安卓'
  d.rev += 1
  await click($, '可以')
  expect(d.pacts![0]!.confirm).toBe('未确认')
  expect(log.toasts).toEqual(['【传球】没改成：《发版》的约定刚被改过，看一眼最新内容再点'])
})

// U20 缺信息：退回，办事人不被打扰；两件事合成一次问
test('av_lack_goes_back_without_disturbing_me', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'), row('T2', '@我', '未送达'), row('T3', '@小李', '未送达'))
  const { clock, log, net } = world(on, [d])
  net.lacks = { T2: ['版本', '复现步骤'] }
  await $.session.start(START)
  await clock.advance(40_000)
  expect(d.rows.map(r => r.state)).toEqual(['待处理', '待补充', '未送达'])
  expect(d.rows[1]!.reply).toBe('agent：缺版本、复现步骤')
  expect(await lines($)).toEqual(SHOWN)
  expect(log.notices).toEqual(['老陈派给你  《发版》T1 事项T1'])
  expect(log.checked.length).toBe(1)
  // 我没被打扰过，后来撤回也不用告诉我。
  edit(d, 'T2', { state: '已撤回' })
  await clock.advance(12_000)
  expect(await lines($)).toEqual(SHOWN)
})

// U20.1 发起人看到缺什么，能让 Claude 补，也能照样发
test('av_lack_tells_owner_what_is_missing', async ($, on) => {
  const d = { ...doc('发版', true, [row('T1', '@小王', '待补充', 'agent：缺版本')]), pacts: [pact('@小王')] }
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['● 小王那边缺信息  《发版》T1：缺版本'])
  expect(log.notices.length).toBe(1)
  await click($, '补上')
  expect(log.submitted).toBe('pass-the-ball:pass-the-ball 补上《发版》T1缺的信息')
  await click($, '照样发')
  // 留着“缺版本”会让人以为还缺。
  expect([d.rows[0]!.state, d.rows[0]!.reply]).toEqual(['未送达', '按现有信息派出'])
})

// U20.2 写进文档的只能是约定原话里的字，主对话的内容带不出去
test('av_lack_never_writes_words_outside_the_pact', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'), row('T2', '@我', '未送达'))
  const { clock, net } = world(on, [d])
  net.lacks = { T1: ['其实还没找到原因'], T2: ['版本', '先别告诉别人'] }
  await $.session.start(START)
  await clock.advance(6_000)
  expect(d.rows.map(r => [r.state, r.reply])).toEqual([['待处理', ''], ['待补充', 'agent：缺版本']])
})

// U21 退回后再发，一定到我：不管多快，也不再看第二次
for (const wait of [0, 20_000]) test(`av_lack_goes_back_only_once_${wait ? 'later' : 'at_once'}`, async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  await $.session.start(START)
  await clock.advance(4_000)
  expect(d.rows[0]!.state).toBe('待补充')
  await clock.advance(wait)
  edit(d, 'T1', { state: '未送达' })
  await clock.advance(12_000)
  expect(await lines($)).toEqual(SHOWN)
  expect(d.rows[0]!.state).toBe('待处理')
  expect([log.checked.length, log.notices.length]).toEqual([1, 1])
})

// U22 没看成就照常提醒
for (const look of ['down', 'nonsense', 'mute'] as const) test(`av_lack_look_failure_still_reminds_${look}`, async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  net.look = look
  await $.session.start(START)
  await clock.advance(look === 'mute' ? 45_000 : 6_000)
  expect(await lines($)).toEqual(SHOWN)
  expect(d.rows[0]!.state).toBe('待处理')
  expect(log.notices.length).toBe(1)
})

// U22.1 没确认约定、没写要求、没有约定表：不看也不退
test('av_lack_not_checked_without_my_agreement', async ($, on) => {
  const docs: FakeDoc[] = [
    { ...doc('甲', false, [row('T1', '@我', '未送达')]), pacts: [pact('@我', '未确认')] },
    { ...doc('乙', false, [row('T1', '@我', '未送达')]), pacts: [pact('@我', '已确认', '')] },
    doc('丙', false, [row('T1', '@我', '未送达')]),
  ]
  const { clock, log, net } = world(on, docs)
  net.lacks = { T1: ['版本'] }
  await $.session.start(START)
  // 没有轮到我的文档一轮只看一份，等三份都看过。
  await clock.advance(36_000)
  expect(docs.map(d => d.rows[0]!.state)).toEqual(['待处理', '待处理', '待处理'])
  expect(log.checked).toEqual([])
})

// U22.2 退回时写不进文档：照常提醒，不能两头都没动静
test('av_lack_reminds_when_it_cannot_write_back', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  d.isLocked = true
  const { clock, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  await $.session.start(START)
  await clock.advance(8_000)
  expect(await lines($)).toEqual(SHOWN)
})

// U22.3 别的窗口正在看：不重复看；它一直没看完就照常提醒
test('av_lack_other_window_is_looking', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  d.rows[0]!.id = 900
  const { clock, log } = world(on, [d], { 'looks:guest': [{ key: `发版/s1.90000/${NOW + 2_000}`, uid: '发版/s1.90000', label: '', at: NOW, result: 'looking' }] })
  await $.session.start(START)
  await clock.advance(50_000)
  expect(await lines($)).toEqual([])
  await clock.advance(24_000)
  expect(await lines($)).toEqual(SHOWN)
  expect(log.checked).toEqual([])
})

// S4 刚开的窗口还没有对话可分：单独问一次
test('lack_look_works_in_a_window_without_conversation', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  net.look = 'fresh'
  await $.session.start(START)
  await clock.advance(6_000)
  expect(d.rows[0]!.state).toBe('待补充')
})

// 太长的文档读不全：约定照样认得，但不看缺不缺，直接提醒
test('long_doc_keeps_pact_but_skips_the_look', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  d.pacts!.push(pact('@我', '未确认'))
  d.pacts!.shift()
  d.isLong = true
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect((await lines($)).length).toBe(2)
})

// 启动时就断网：先勤着试，半分钟后按 10 秒一次
test('offline_from_start_slows_down', async ($, on) => {
  const { clock, log, net } = world(on, [])
  net.isDown = true
  await $.session.start(START)
  await clock.advance(40_000)
  const early = log.lists
  await clock.advance(60_000)
  expect(early > 10).toBe(true)
  expect(log.lists - early <= 7).toBe(true)
})

// 上一版留下的缓存没有约定这些字段：照常提醒，不能整个停掉
test('av_lack_old_cache_still_reminds', async ($, on) => {
  const { pacts: _, ...old } = { ...newDoc('发版'), title: '发版', url: 'https://x/发版' }
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock } = world(on, [d], { 'box:guest': { at: 0, busyUntil: 0, fails: 0, docs: { 发版: old }, notified: [] } })
  await $.session.start(START)
  await clock.advance(16_000)
  expect(await lines($)).toEqual(SHOWN)
})

// U21.1 不是本机插件退的（办事人自己说缺、别的电脑退的）：再发也一定到我
test('av_lack_resent_after_return_from_elsewhere', async ($, on) => {
  const d = theirs(row('T1', '@我', '待补充', '缺版本'), row('T2', '@我', '未送达', '按现有信息派出'))
  const { clock, log, net } = world(on, [d])
  net.lacks = { T1: ['版本'], T2: ['版本'] }
  await $.session.start(START)
  await clock.advance(6_000)
  edit(d, 'T1', { state: '未送达', reply: '' })
  await clock.advance(12_000)
  expect(d.rows.map(r => [r.state, r.reply])).toEqual([['待处理', ''], ['待处理', '按现有信息派出']])
  expect(log.checked).toEqual([])
})

// U20.3 正在看的时候事项或回复被改了：不退，也不盖掉别人的话
for (const change of [{ topic: '1.2 上白屏' }, { reply: '小李：已改一半' }]) test(`av_lack_row_changed_while_looking_${change.topic ? 'topic' : 'reply'}`, async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  net.onAsk = () => edit(d, 'T1', change)
  await $.session.start(START)
  await clock.advance(16_000)
  expect(d.rows[0]).toMatchObject({ state: '待处理', ...change })
})

// U20.4 点“照样发”之前回复变了：不盖掉没看过的内容
test('av_lack_resend_keeps_reply_i_have_not_seen', async ($, on) => {
  const d = doc('发版', true, [row('T1', '@小王', '待补充', 'agent：缺版本')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  edit(d, 'T1', { reply: '查到是 1.2，但这周做不了' })
  await click($, '照样发')
  expect(d.rows[0]).toMatchObject({ state: '待补充', reply: '查到是 1.2，但这周做不了' })
  expect(log.toasts.length).toBe(1)
})

// U20.5 退回过、我没见过的事被删掉：不用告诉我
test('av_lack_returned_row_deleted_stays_quiet', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'), row('T2', '@我', '在办'))
  const { clock, log, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  await $.session.start(START)
  await clock.advance(16_000)
  d.rows.shift()
  d.rev += 1
  await clock.advance(60_000)
  expect(await lines($)).toEqual(['○ 在办  《发版》T2 事项T2'])
  expect(log.notices).toEqual([])
})

// U18.2 点之前那行换成了别人：不替别人确认；我有两行时先问没确认的
test('av_pact_row_handed_to_someone_else_is_not_agreed', async ($, on) => {
  const d: FakeDoc = { ...doc('发版', false, []), pacts: [pact('@我'), pact('@我', '未确认', '提测带包号')] }
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['● 请确认约定  《发版》你负责iOS 修复；找你要带：提测带包号'])
  d.pacts![1]!.who = '@小李'
  d.rev += 1
  await click($, '可以')
  expect(d.pacts![1]!.confirm).toBe('未确认')
})

// U22.4 一份太长读不全：只有它不检查，别的照常
test('av_lack_long_doc_does_not_stop_the_others', async ($, on) => {
  const long = { ...theirs(row('T1', '@我', '未送达')), slug: '长', title: '长' }
  const d = theirs(row('T2', '@我', '未送达'))
  const { clock, net } = world(on, [long, d])
  net.lacks = { T1: ['版本'], T2: ['版本'] }
  await $.session.start(START)
  // 先让两份都成为每轮都看的文档，再同时加新事。
  await clock.advance(30_000)
  long.isLong = true
  for (const x of [long, d]) {
    x.rows.push(row(`${x.rows[0]!.no}9`, '@我', '未送达'))
    x.rev += 1
  }
  net.lacks = { T19: ['版本'], T29: ['版本'] }
  await clock.advance(16_000)
  expect([long.rows[1]!.state, d.rows[1]!.state]).toEqual(['待处理', '待补充'])
})

// 事都办完、约定也和我无关的文档：不再查评论
test('av_finished_doc_with_only_others_agreements_is_not_queried', async ($, on) => {
  const d: FakeDoc = { ...doc('发版', false, [row('T1', '@小王', '已完成')]), pacts: [pact('@小王')] }
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(40_000)
  expect(log.calls.filter(c => c.startsWith('query'))).toEqual([])
})

// U21.2 刚退回对方就补好再发，而且别的窗口已经读到了新版本：仍然要告诉我
test('av_lack_resent_right_after_return', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  net.onStore = async (key, value, put) => {
    if (key !== 'looks:guest' || !JSON.stringify(value).includes('returned')) return
    net.onStore = undefined
    edit(d, 'T1', { state: '未送达', reply: '' })
    const box = log.stored['box:guest'] as { docs: Record<string, object> }
    await put('box:guest', { ...box, docs: { 发版: { ...box.docs['发版'], rev: d.rev } } })
  }
  await $.session.start(START)
  await clock.advance(30_000)
  expect(net.onStore).toBe(undefined)
  expect(d.rows[0]!.state).toBe('待处理')
  expect(await lines($)).toEqual(SHOWN)
})

// 结果一直存不下来，提醒就全停了：要说出来，不能装作没事
test('av_offline_store_trouble_is_told', async ($, on) => {
  const { clock, log, net } = world(on, [theirs(row('T1', '@我', '未送达'))])
  net.isStoreDown = true
  await $.session.start(START)
  await clock.advance(50_000)
  expect(log.status).toContain('连不上')
  net.isStoreDown = false
  await clock.advance(16_000)
  expect([log.status, await lines($)]).toEqual([undefined, SHOWN])
})

// U18.3 别的窗口已经读到新内容、这个窗口还显示旧的：点“可以”不能替我确认没看过的
test('av_pact_other_window_saw_a_newer_version', async ($, on) => {
  const d: FakeDoc = { ...doc('发版', false, []), pacts: [pact('@我', '未确认')] }
  const { clock, log, net } = world(on, [d])
  let save: (key: string, value: unknown) => unknown = () => undefined
  net.onStore = (_key, _value, put) => { save = put }
  await $.session.start(START)
  await clock.advance(6_000)
  d.pacts![0]!.needs = '什么都不用带'
  d.rev += 1
  const box = JSON.parse(JSON.stringify(log.stored['box:guest']))
  box.docs['发版'].pacts[0].needs.text = '什么都不用带'
  await save('box:guest', box)
  await click($, '可以')
  expect([d.pacts![0]!.confirm, log.toasts.length]).toEqual(['未确认', 1])
})

// U22.5 退回写进了文档，但本机没记全窗口就关了，对方又补好再发：过一会儿仍然告诉我
test('av_lack_return_recorded_halfway', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  d.rows[0]!.id = 900
  const { clock } = world(on, [d], { 'looks:guest': [{ key: `发版/s1.90000/${NOW + 2_000}`, uid: '发版/s1.90000', label: '', at: NOW, result: 'returned', missing: ['版本'] }] })
  await $.session.start(START)
  await clock.advance(74_000)
  expect(await lines($)).toEqual(SHOWN)
})

// U20.6 回复格里只有图或 @ 也算有内容，不能盖掉
for (const [kind, xml] of [['image', "<image id='.9' src='blob/1'/>"], ['mention', "<mention id='.9' user='u' name='小李'/>"]] as const) test(`av_lack_reply_holds_only_${kind}`, async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  d.rows[0]!.replyXml = xml
  const { clock, log, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  await $.session.start(START)
  await clock.advance(16_000)
  expect([d.rows[0]!.state, log.checked.length]).toEqual(['待处理', 0])
})

// U20.7 同事自己写的回复，“照样发”不改它
test('av_lack_resend_keeps_words_a_person_wrote', async ($, on) => {
  const d = doc('发版', true, [row('T1', '@小王', '待补充', '缺版本，另外我查到是登录缓存的问题')])
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  await click($, '照样发')
  expect(d.rows[0]).toMatchObject({ state: '未送达', reply: '缺版本，另外我查到是登录缓存的问题' })
})

// 在插件写的“缺……”后面补了话，也是人写的，“照样发”要留着
for (const added of ['。版本是 2.0.1，只在 iOS 17 上出现', '、步骤已经写在文档里']) test(`av_lack_resend_keeps_words_added_after_the_plugin_${added.startsWith('。') ? 'sentence' : 'list'}`, async ($, on) => {
  const d: FakeDoc = { ...doc('发版', true, [row('T1', '@小王', '待补充', `agent：缺版本${added}`)]), pacts: [pact('@小王')] }
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  await click($, '照样发')
  expect(d.rows[0]).toMatchObject({ state: '未送达', reply: `agent：缺版本${added}` })
})

// U21.3 同事只改了状态、没写缺什么：“照样发”也要留一句话，否则他的插件会再退一次。只有图的回复不动
test('av_lack_resend_marks_an_empty_reply', async ($, on) => {
  const d = doc('发版', true, [row('T1', '@小王', '待补充')])
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  await click($, '照样发')
  expect(d.rows[0]).toMatchObject({ state: '未送达', reply: '按现有信息派出' })
})
test('av_lack_resend_keeps_a_picture', async ($, on) => {
  const d = doc('发版', true, [row('T1', '@小王', '待补充')])
  d.rows[0]!.replyXml = "<image id='.9' src='blob/1'/>"
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  await click($, '照样发')
  expect([d.rows[0]!.state, d.rows[0]!.reply]).toEqual(['未送达', ''])
})

// 自己派给自己的事不检查
test('av_lack_not_checked_in_my_own_doc', async ($, on) => {
  const d: FakeDoc = { ...doc('发版', true, [row('T1', '@我', '未送达')]), pacts: [pact('@我')] }
  const { clock, log, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  await $.session.start(START)
  await clock.advance(16_000)
  expect([d.rows[0]!.state, log.checked.length]).toEqual(['待处理', 0])
})

test('plain_text_reads_like_the_page', () => {
  const text = plainText(xmlOf(theirs(row('T1', '@我', '未送达'))))
  expect(text).toContain('# 发版')
  expect(text).toContain('T1 | 事项T1 | @我 | 未送达')
  expect(text).toContain('@我 | iOS 修复 | Bug 带版本和复现步骤 | 已确认')
  expect(plainText("<doc><paragraph id='a.1'>超过 <ins s='1'>5</ins><del s='1'>10</del> 秒</paragraph></doc>")).toBe('超过 10 秒')
})
