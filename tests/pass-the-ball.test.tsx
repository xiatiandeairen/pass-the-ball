import { expect, test, type Engine } from 'claude-code/testing'

import { readPage } from '../hooks/table'
import { applyPage, newDoc } from '../hooks/turn'
import { band, comment, doc, edit, NOW, START, world, xmlOf, TAG } from './fake'

const lines = async ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') => {
  const ui = await band($, surface)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(t => t !== TAG)
  await ui.unmount()
  return texts
}
/** 点第 n 个写着 label 的按钮。 */
const click = async ($: Engine, label: string, n = 0) => {
  const ui = await band($)
  await ui.press({ key: (await ui.findAll({ type: 'Button', text: label }))[n]!.key! })
  await ui.unmount()
}
const row = (no: string, who: string, state: string, reply = '') => ({ no, topic: `事项${no}`, who, state, reply })

// U2 新派给我的事：提醒、通知一次、自动改成待处理；别的表不认
test('av_new_item_reminds_once_and_marks_received', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '未送达'), row('T2', '@小王', '未送达')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  expect(log.tools).toEqual(['my_turn', 'my_turn_settings', 'my_turn_ignore', 'my_turn_add', 'my_turn_pact', 'my_turn_create'])
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['● 老陈派给你  《提测》T1 事项T1'])
  expect(await lines($, 'desktop')).toEqual(['● 老陈派给你  《提测》T1 事项T1'])
  expect(d.rows.map(r => r.state)).toEqual(['待处理', '未送达'])
  d.rows.push(row('T3', '@我', '未送达'))
  d.rev += 1
  await clock.advance(12_000)
  expect((await lines($)).length).toBe(2)
  expect(log.notices).toEqual(['老陈派给你  《提测》T1 事项T1', '老陈派给你  《提测》T3 事项T3'])
  await click($, '我来办', 1)
  await clock.advance(1_000)
  expect(d.rows[0]?.state).toBe('在办')
  expect(/^12-23 \d\d:\d\d$/.test(d.rows[0]?.time ?? '') && d.rows[0]?.time !== '12-23 09:00').toBe(true)
  expect((await lines($)).at(-1)).toBe('○ 在办  《提测》T1 事项T1')
})

// U2.2 自动改状态只动未送达：写的那一刻已经被别人改了就不写
test('av_new_item_never_overwrites_state_changed_meanwhile', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '未送达')])
  const { clock, net, log } = world(on, [d])
  net.beforeWrite = () => {
    net.beforeWrite = undefined
    edit(d, 'T1', { state: '已撤回' })
  }
  await $.session.start(START)
  await clock.advance(6_000)
  expect(d.rows[0]?.state).toBe('已撤回')
  expect(log.writes).toBe(0)
})

// U4 等我确认：带回复首句，手打的状态也算；点可以后变已完成
test('av_answer_reminds_owner_and_ok_completes', async ($, on) => {
  const d = doc('提测', true, [row('T1', '@小王', '在办')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  edit(d, 'T1', { state: '待确认', reply: '修好了', isTyped: true })
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['● 小王回复了  《提测》T1：修好了'])
  expect(log.notices.length).toBe(1)
  await click($, '不行')
  expect(log.filled).toBe('《提测》T1 不行，因为：')
  await click($, '可以')
  await clock.advance(1_000)
  expect(d.rows[0]?.state).toBe('已完成')
  expect(await lines($)).toEqual([])
})

// U5 对方看到了、在办：主人不被打扰
test('av_owner_quiet_while_item_is_in_progress', async ($, on) => {
  const d = doc('提测', true, [row('T1', '@小王', '未送达')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  for (const state of ['待处理', '在办']) {
    edit(d, 'T1', { state })
    await clock.advance(12_000)
    expect(await lines($)).toEqual([])
  }
  expect(log.notices).toEqual([])
})

// U6 说不行：办事人再被提醒，原因和这件事合成一条
test('sent_back_reminds_again_with_reason', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待确认')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  comment(d, 'T1', '老陈', '断网还是白屏')
  edit(d, 'T1', { state: '待处理' })
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['● 老陈说不行  《提测》T1：断网还是白屏'])
  expect(log.notices.length).toBe(1)
})

// U7 点按钮时撞上别人：重读再写一次；事情已经变了就不写并告诉人
test('av_no_overwrite_retries_then_tells', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待处理'), row('T2', '@我', '待处理')])
  const { clock, net, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  // 别人改的是别处，状态没变：重做后成功。
  net.beforeWrite = () => {
    net.beforeWrite = undefined
    edit(d, 'T1', { topic: '改过的事项' })
  }
  await click($, '我来办')
  expect([d.rows[0]?.state, d.rows[0]?.topic]).toEqual(['在办', '改过的事项'])
  expect(log.toasts).toEqual([])
  net.beforeWrite = () => edit(d, 'T2', { state: '已撤回' })
  await click($, '我来办')
  expect(d.rows[1]?.state).toBe('已撤回')
  expect(log.toasts).toEqual(['【传球】没改成：《提测》T2 刚被改过，看一眼最新内容再点'])
})

// U7.1 没有编辑权限：告诉人没改成，事情还留着
test('av_no_overwrite_without_edit_right_tells', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待处理')])
  d.isLocked = true
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  await click($, '我来办')
  expect(log.toasts).toEqual(['【传球】没改成：没有权限'])
  expect((await lines($)).length).toBe(1)
})

// U8 认不出的行只告诉主人，说清哪一行、为什么；没派的草稿不算
test('av_bad_row_tells_owner_only', async ($, on) => {
  const rows = [row('T1', '小王', '未送达'), row('T2', '@小王 @小李', '未送达'), row('T3', '@我', '搞定'), row('T4', '', '')]
  const mine = doc('我的', true, rows)
  const theirs = doc('别人的', false, structuredClone(rows))
  const { clock, log } = world(on, [mine, theirs])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['⚠ 认不出  《我的》第 1 行：谁办不是 @某人', '⚠ 认不出  《我的》第 2 行：谁办写了不止一个人，一行只能一个', '⚠ 认不出  《我的》第 3 行：状态写的是“搞定”，不是七个词之一'])
  expect(log.notices).toEqual([])
  expect(log.writes).toBe(0)
})

// U9 撤回、换人、删行：原办事人看到，点知道了才消失；剪切粘贴不算删
test('av_withdrawn_tells_previous_person', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待处理'), row('T2', '@我', '在办'), row('T3', '@我', '在办'), row('T4', '@我', '在办')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  edit(d, 'T1', { state: '已撤回' })
  edit(d, 'T2', { who: '@小李' })
  d.rows = [{ ...d.rows[3]!, id: undefined }, d.rows[0]!, d.rows[1]!]
  // 删掉的行要等 30 秒没贴回来才算。
  await clock.advance(48_000)
  const gone = ['● 老陈撤回了  《提测》T1 事项T1', '● 不用办了  《提测》T2 事项T2', '● 不用办了  《提测》T3 事项T3']
  expect((await lines($)).slice(0, 3).sort()).toEqual([...gone].sort())
  // 撤回和换人是同时看到的，合成一次；删行晚 30 秒，再一次。
  expect([log.notices.length, log.notices.filter(n => n.startsWith('2 件：')).length]).toEqual([3, 1])
  await click($, '知道了')
  await clock.advance(12_000)
  expect((await lines($)).filter(l => l.startsWith('●')).length).toBe(2)
})

// U10 评论：别人的提醒一次并指明哪一行，自己的不提醒，别人行上的与我无关
test('av_comment_reminds_once_with_first_line', async ($, on) => {
  const mine = doc('我的', true, [row('T1', '@小李', '在办')])
  const theirs = doc('别人的', false, [row('T1', '@我', '待确认'), row('T2', '@小王', '在办')])
  const { clock, log } = world(on, [mine, theirs])
  await $.session.start(START)
  await clock.advance(6_000)
  comment(mine, 'T1', '小李', '哪个版本？')
  comment(theirs, 'T1', '我', '补充一句', true)
  comment(theirs, 'T2', '小王', '跟你无关')
  await clock.advance(24_000)
  expect(await lines($)).toEqual(['● 小李评论  《我的》T1：哪个版本？'])
  expect(log.notices).toEqual(['小李评论  《我的》T1：哪个版本？'])
  // 我回过之后就不再轮到我。
  mine.comments.push({ id: 'c9', root: 'c1', name: '我', isSelf: true, body: '1.40', seq: 9 })
  await clock.advance(12_000)
  expect(await lines($)).toEqual([])
})

// U11 连不上：约 30 秒后说，恢复后收起，期间的变化不漏
test('av_offline_says_so_and_misses_nothing', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '在办')])
  const { clock, net, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  net.isDown = true
  await clock.advance(12_000)
  expect(log.status).toBe(undefined)
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  await clock.advance(24_000)
  expect(/^【传球】连不上，上次成功 \d\d:\d\d（网络不通）$/.test(log.status ?? '')).toBe(true)
  net.isDown = false
  await clock.advance(12_000)
  expect(log.status).toBe(undefined)
  expect((await lines($))[0]).toBe('● 老陈派给你  《提测》T2 事项T2')
})

// U11.1 刚启动就连不上：不算出错，连上后照常；一直连不上才说
test('av_offline_at_start_is_tolerated_then_said', async ($, on) => {
  const { clock, net, log } = world(on, [doc('提测', false, [row('T1', '@我', '待处理')])])
  net.isDown = true
  await $.session.start(START)
  await clock.advance(10_000)
  expect(log.status).toBe(undefined)
  await clock.advance(30_000)
  expect(log.status).toBe('【传球】连不上（网络不通）')
  net.isDown = false
  await clock.advance(12_000)
  expect(log.status).toBe(undefined)
  expect((await lines($)).length).toBe(1)
})

// 桌面端：界面比会话启动晚连上，文档连接器的名字也不一样
test('av_new_item_when_surface_attaches_late', async ($, on) => {
  const { clock, net, log } = world(on, [doc('提测', false, [row('T1', '@我', '未送达')])])
  net.surfaces = []
  await $.session.start(START)
  await clock.advance(20_000)
  expect(log.calls).toEqual([])
  expect(log.tools).toEqual([])
  net.surfaces = ['desktop']
  await clock.advance(12_000)
  expect(log.tools).toEqual(['my_turn', 'my_turn_settings', 'my_turn_ignore', 'my_turn_add', 'my_turn_pact', 'my_turn_create'])
  expect(await lines($, 'desktop')).toEqual(['● 老陈派给你  《提测》T1 事项T1'])
  expect(log.notices.length).toBe(1)
})

// 界面断开的会话不查不写不弹，免得把通知弹给没人看的那个
test('av_new_item_waits_while_no_surface_is_attached', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待处理')])
  const { clock, net, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  net.surfaces = []
  await clock.advance(4_000)
  const before = log.calls.length
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  await clock.advance(30_000)
  expect(log.calls.length).toBe(before)
  // Claude 在没人看的会话里查清单，也不算提醒过。
  await $.tool.call({ tool: 'mcp__pass-the-ball__my_turn' } as never)
  expect(log.calls.length > before).toBe(true)
  expect(d.rows[1]?.state).toBe('未送达')
  expect(log.notices.length).toBe(1)
  net.surfaces = ['desktop']
  await clock.advance(12_000)
  expect(d.rows[1]?.state).toBe('待处理')
  expect(log.notices.length).toBe(2)
  expect(log.tools).toEqual(['my_turn', 'my_turn_settings', 'my_turn_ignore', 'my_turn_add', 'my_turn_pact', 'my_turn_create'])
})

test('av_new_item_when_docs_connector_has_another_name', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '未送达')])
  const { clock, net, log } = world(on, [d])
  net.docsServer = '00000000-1111-5222-8333-444444444444'
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['● 老陈派给你  《提测》T1 事项T1'])
  expect(d.rows[0]?.state).toBe('待处理')
  expect(log.status).toBe(undefined)
})

// U12 全部完成或撤回：不提醒，也不再查评论
test('av_finished_doc_is_quiet_and_not_queried', async ($, on) => {
  const d = doc('提测', true, [row('T1', '@小王', '已完成'), row('T2', '@小李', '已撤回')])
  comment(d, 'T1', '小王', '辛苦')
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(30_000)
  expect(await lines($)).toEqual([])
  expect(log.calls.filter(c => c.startsWith('query'))).toEqual([])
})

// U14 给 Claude 的清单和提醒行一致
test('report_matches_band', async ($, on) => {
  const { clock } = world(on, [doc('提测', false, [row('T1', '@我', '待处理')]), doc('我的', true, [row('T1', '@小王', '待确认', '好了')])])
  await $.session.start(START)
  await clock.advance(6_000)
  const r = await $.tool.call({ tool: 'mcp__pass-the-ball__my_turn' } as never)
  const list = JSON.parse(String(r.result)) as { items: { text: string; node: string; cells: { state: { id: string }[] } }[] }
  expect(list.items.map(i => i.text)).toEqual((await lines($)).map(l => l.slice(2)))
  expect(list.items.every(i => i.node.startsWith('n-') && i.cells.state.length === 1)).toBe(true)
})

// U13 别的会话刚查过：直接显示它的结果，不再查、不再弹通知
test('av_two_sessions_share_result_and_notify_once', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待处理')])
  const empty = { ...newDoc(d.slug), title: d.title, node: 'n-提测', scannedAt: NOW }
  const page = readPage(xmlOf(d))
  const box = { at: NOW, busyUntil: 0, okAt: NOW, fails: 0, docs: { [d.slug]: applyPage(empty, page, NOW) }, notified: [`提测/s1.${d.rows[0]?.id}00/${NOW}/ask`] }
  const { clock, log } = world(on, [d], { 'box:guest': box })
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['● 老陈派给你  《提测》T1 事项T1'])
  expect(log.calls).toEqual([])
  await clock.advance(12_000)
  expect(log.calls.length > 0).toBe(true)
  expect(log.notices).toEqual([])
})

// 以下各条来自独立审查和真实断网发现的问题。

// U9.1 换人时先删 @ 再 @ 新人，中间被看到一眼：原办事人仍会知道
test('av_withdrawn_seen_halfway_still_tells', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '在办')])
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  edit(d, 'T1', { who: '' })
  await clock.advance(12_000)
  expect(await lines($)).toEqual([])
  edit(d, 'T1', { who: '@小李' })
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['● 不用办了  《提测》T1 事项T1'])
})

// U9.2 复制一行让编号短暂重复、表头改坏一个字：都不说“不用办了”，表头改坏会告诉主人
test('av_withdrawn_not_claimed_on_duplicate_number_or_broken_header', async ($, on) => {
  const theirs = doc('提测', false, [row('T1', '@我', '在办')])
  const mine = doc('我的', true, [row('T1', '@小王', '在办')])
  const { clock } = world(on, [theirs, mine])
  await $.session.start(START)
  await clock.advance(6_000)
  theirs.rows.push({ ...row('T1', '@小李', '未送达') })
  theirs.rev += 1
  await clock.advance(12_000)
  theirs.rows[1]!.no = 'T2'
  theirs.rev += 1
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['○ 在办  《提测》T1 事项T1'])
  for (const d of [theirs, mine]) {
    d.heads = ['编号', '事情', '谁办', '状态', '回复', '最近更新']
    d.rev += 1
  }
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['⚠ 认不出  《我的》的事项表：表头要有编号、事项、谁办、状态、回复、最近更新，一字不差'])
  theirs.heads = undefined
  theirs.rev += 1
  await clock.advance(110_000)
  expect((await lines($)).at(-1)).toBe('○ 在办  《提测》T1 事项T1')
})

// U9.3 主人只换了人、忘了改状态：新办事人照样收到，状态不替主人改
test('av_withdrawn_new_person_reminded_when_state_kept', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@小李', '在办'), row('T2', '@我', '在办')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  edit(d, 'T1', { who: '@我' })
  await clock.advance(24_000)
  expect((await lines($))[0]).toBe('● 老陈转给你了  《提测》T1 事项T1')
  expect(log.notices).toEqual(['老陈转给你了  《提测》T1 事项T1'])
  await click($, '知道了')
  await clock.advance(12_000)
  expect((await lines($)).sort()).toEqual(['○ 在办  《提测》T1 事项T1', '○ 在办  《提测》T2 事项T2'])
  // 插件只会自动改“未送达”，主人留着的状态不动。
  expect(log.tries).toBe(0)
})

// U7.2 点下去时这行已经换了人、或回复变了：不写，告诉人
test('av_no_overwrite_after_row_was_reassigned', async ($, on) => {
  const theirs = doc('提测', false, [row('T1', '@我', '待处理')])
  const mine = doc('我的', true, [row('T1', '@小王', '待确认', '好了')])
  const { clock, log } = world(on, [theirs, mine])
  await $.session.start(START)
  await clock.advance(6_000)
  edit(theirs, 'T1', { who: '@小李', state: '未送达' })
  edit(mine, 'T1', { reply: '还有个崩溃没修' })
  await click($, '我来办')
  await clock.advance(1_000)
  expect(theirs.rows[0]?.state).toBe('未送达')
  expect(log.toasts.length).toBe(1)
  expect(log.writes).toBe(0)
})

// U7.3 回复在点“可以”之前变了：不标完成
test('av_answer_changed_before_ok_is_not_completed', async ($, on) => {
  const d = doc('我的', true, [row('T1', '@小王', '待确认', '好了')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  edit(d, 'T1', { reply: '还有个崩溃没修' })
  await click($, '可以')
  expect(d.rows[0]?.state).toBe('待确认')
  expect(log.toasts).toEqual(['【传球】没改成：《我的》T1 刚被改过，看一眼最新内容再点'])
  // 对方慢慢打字改回复，不反复弹通知。
  await clock.advance(12_000)
  expect(log.notices.length).toBe(1)
  expect(await lines($)).toEqual(['● 小王回复了  《我的》T1：还有个崩溃没修'])
})

// U8.2 一行 @ 了我又写了别人：算认不出，不替我标成已收到
test('av_bad_row_with_two_people_is_left_alone', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我 和小王', '未送达'), row('T2', '@我', '在办')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(12_000)
  expect(d.rows[0]?.state).toBe('未送达')
  expect(log.tries).toBe(0)
})

// U10.1 “不行”的原因只提醒一次，点我来办之后也不再冒出来
test('av_comment_given_as_reason_shows_once', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待确认')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  comment(d, 'T1', '老陈', '断网还是白屏')
  edit(d, 'T1', { state: '待处理' })
  await clock.advance(12_000)
  await click($, '我来办')
  await clock.advance(24_000)
  expect(await lines($)).toEqual(['○ 在办  《提测》T1 事项T1'])
  expect(log.notices.length).toBe(1)
})

// U10.2 老文档补表：正文里的旧评论不刷屏，行上的照样提醒
test('av_comment_history_of_old_doc_stays_quiet', async ($, on) => {
  const d = doc('老文档', true, [row('T1', '@小王', '在办')])
  for (const n of [1, 2, 3]) comment(d, '', '小李', `旧评论 ${n}`)
  comment(d, 'T1', '小王', '哪个版本？')
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(24_000)
  expect(log.notices).toEqual(['小王评论  《老文档》T1：哪个版本？'])
})

// U11.2 只有一份文档读不了、或只能看不能改：状态栏说是哪份，别的照常，也不反复去撞
test('av_offline_single_doc_names_the_doc', async ($, on) => {
  const bad = doc('坏的', false, [row('T1', '@我', '在办')])
  const locked = doc('只读', false, [row('T1', '@我', '未送达')])
  const { clock, log } = world(on, [bad, locked])
  locked.isLocked = true
  await $.session.start(START)
  await clock.advance(60_000)
  expect(log.status).toBe('【传球】改不了《只读》，对方看不到你已收到（没有权限）')
  // 三轮，每轮撞一次、重读再撞一次；之后歇着。
  expect(log.tries).toBe(6)
  bad.isBroken = true
  await clock.advance(40_000)
  expect(log.status).toBe('【传球】读不到《坏的》，显示的可能是旧的（没有权限）')
  expect((await lines($)).length).toBe(2)
})

// U11.3 只列得出全公司文档的那个连接断了：已经认识的接着看，不当成被删
test('av_offline_org_list_keeps_known_docs', async ($, on) => {
  const d = doc('全公司的', false, [row('T1', '@我', '在办')])
  const idle = doc('全公司的旧文档', false, [row('T1', '@我', '已完成')])
  const { clock, net, log } = world(on, [d, idle, doc('我的', true, [])])
  await $.session.start(START)
  await clock.advance(6_000)
  net.isOrgListDown = true
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  await clock.advance(40_000)
  expect(log.status).toBe(undefined)
  expect((await lines($))[0]).toBe('● 老陈派给你  《全公司的》T2 事项T2')
  // 当时没有未完成事项的文档，也要照样轮着看。
  idle.rows.push(row('T2', '@我', '未送达'))
  idle.rev += 1
  await clock.advance(110_000)
  expect((await lines($))[0]).toBe('● 老陈派给你  《全公司的旧文档》T2 事项T2')
})

// U2.3 文档长到一次读不完：照样找得到事项表，提醒、改状态、点按钮都正常
test('av_new_item_found_in_very_long_doc', async ($, on) => {
  const d = doc('很长', false, [row('T1', '@我', '未送达')])
  d.isLong = true
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect((await lines($))[0]).toContain('派给你  《很长》T1 事项T1')
  expect(d.rows[0]?.state).toBe('待处理')
  await click($, '我来办')
  await clock.advance(1_000)
  expect(d.rows[0]?.state).toBe('在办')
  expect(log.status).toBe(undefined)
})

// U13.1 别的会话正在查、一轮拖过 10 秒：等它，不抢；它被关掉了（30 秒没动静）才接手
test('av_two_sessions_wait_for_slow_round_then_take_over', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '在办')])
  const box = { at: NOW - 60_000, busyUntil: NOW + 30_000, okAt: NOW - 60_000, fails: 0, docs: {}, notified: [] }
  const { clock, log } = world(on, [d], { 'box:guest': box })
  await $.session.start(START)
  await clock.advance(20_000)
  // 只为认账号读过一次文档，没有去查内容。
  expect(log.calls.filter(c => c.startsWith('read:node'))).toEqual([])
  await clock.advance(20_000)
  expect(await lines($)).toEqual(['○ 在办  《提测》T1 事项T1'])
})

// U4.1 点了“可以”，整轮还没查完：那一行已经收起；同一件事再回复，照样提醒
test('av_answer_disappears_right_after_ok', async ($, on) => {
  const d = doc('我的', true, [row('T1', '@小王', '待确认', '好了')])
  const { clock, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  let release = () => {}
  net.isSlow = new Promise<void>(done => { release = done })
  const clicking = click($, '可以')
  // 点的那次还占着终端的画面，从另一个画面看。
  for (let i = 0; i < 200 && (await lines($, 'desktop')).length > 0; i++) await Promise.resolve()
  expect(await lines($, 'desktop')).toEqual([])
  expect(d.rows[0]?.state).toBe('已完成')
  net.isSlow = undefined
  release()
  await clicking
  edit(d, 'T1', { state: '待确认', reply: '又改了一版' })
  await clock.advance(110_000)
  expect(await lines($)).toEqual(['● 小王回复了  《我的》T1：又改了一版'])
})

// U2.4 Claude 没开的时候，事换给了我、我又在网页里回复完了：插件不碰我写的“待确认”
test('av_new_item_leaves_other_states_alone', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@小李', '在办')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  edit(d, 'T1', { who: '@我', state: '待确认', reply: '好了' })
  await clock.advance(110_000)
  expect(d.rows[0]?.state).toBe('待确认')
  expect(log.tries).toBe(0)
  // 只说一声转给我了，U9：新办事人收到。
  expect(await lines($)).toEqual(['● 老陈转给你了  《提测》T1 事项T1'])
})

// U2.5 状态清空又填回、表头改坏又改回、文档从列表里消失一会：通知都只弹过一次，提醒也不丢
test('av_new_item_notified_once_across_glitches', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待处理')])
  const { clock, log } = world(on, [d, doc('别的', true, [])])
  await $.session.start(START)
  await clock.advance(6_000)
  d.isUnlisted = true
  await clock.advance(24_000)
  expect(await lines($)).toEqual(['● 老陈派给你  《提测》T1 事项T1'])
  d.isUnlisted = false
  for (const [broken, fixed] of [[{ state: '' }, { state: '待处理' }]] as const) {
    edit(d, 'T1', broken)
    await clock.advance(12_000)
    edit(d, 'T1', fixed)
    await clock.advance(110_000)
  }
  d.heads = ['编号', '事情', '谁办', '状态', '回复', '最近更新']
  d.rev += 1
  await clock.advance(12_000)
  d.heads = undefined
  d.rev += 1
  await clock.advance(110_000)
  expect(await lines($)).toEqual(['● 老陈派给你  《提测》T1 事项T1'])
  expect(log.notices.length).toBe(1)
  // 撤回后又派一次，是新的事，要再弹。
  edit(d, 'T1', { state: '已撤回' })
  await clock.advance(12_000)
  edit(d, 'T1', { state: '未送达' })
  await clock.advance(110_000)
  expect(log.notices.length).toBe(3)
})

// U9.4 剪切后隔一会才粘贴（写没写编号都一样）、复制我的行当模板：事情还在，不说“不用办了”
test('av_withdrawn_not_claimed_on_cut_paste_or_template_copy', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '在办'), { ...row('', '@我', '在办'), topic: '没编号的事' }, row('T9', '@我', '在办')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  const cut = d.rows.splice(0, 2)
  d.rev += 1
  await clock.advance(12_000)
  d.rows.push(...cut.map(r => ({ ...r, id: undefined })))
  d.rev += 1
  await clock.advance(12_000)
  d.rows.push({ ...d.rows[1]!, id: undefined })
  d.rev += 1
  await clock.advance(12_000)
  Object.assign(d.rows[3]!, { no: 'T2', topic: '另一件', who: '@小李', state: '未送达' })
  d.rev += 1
  await clock.advance(60_000)
  expect((await lines($)).sort()).toEqual(['○ 在办  《提测》T1 事项T1', '○ 在办  《提测》T9 事项T9', '○ 在办  《提测》没编号的事'].sort())
  expect(log.notices).toEqual([])
})

// U9.5 表太长、没读全：读不到的行不当成被删
test('av_withdrawn_not_claimed_when_table_is_cut_short', async ($, on) => {
  const d = doc('很长', false, [row('T1', '@我', '在办'), row('T2', '@我', '在办')])
  d.isLong = true
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  d.cap = 1
  d.rev += 1
  await clock.advance(60_000)
  expect(log.notices).toEqual([])
})

// U10.3 我那行办完了、别人的还没完：对我那行的评论照样提醒；评论删了就收起；正文上的评论提醒主人
test('av_comment_on_finished_row_and_body_and_deleted', async ($, on) => {
  const theirs = doc('提测', false, [row('T1', '@我', '已完成'), row('T2', '@小王', '在办')])
  const mine = doc('我的', true, [row('T1', '@小王', '在办')])
  const { clock, log } = world(on, [theirs, mine])
  await $.session.start(START)
  await clock.advance(12_000)
  comment(theirs, 'T1', '小王', '这个还有问题')
  comment(mine, '', '小李', '目标写错了')
  await clock.advance(12_000)
  expect((await lines($)).sort()).toEqual(['● 小李评论  《我的》：目标写错了', '● 小王评论  《提测》T1：这个还有问题'].sort())
  expect(log.notices.length).toBe(1)
  expect(log.notices[0]).toContain('2 件：')
  theirs.comments.push({ id: 'x', root: 'c1', name: '小王', isSelf: false, body: '', seq: 9, isDeleted: true })
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['● 小李评论  《我的》：目标写错了'])
})

// U10.4 “不行”的原因只认主人写的那条；我在那串里回复后，显示的仍是原因
test('av_comment_from_others_is_not_taken_as_reason', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待确认')])
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  comment(d, 'T1', '老陈', '断网还是白屏')
  comment(d, 'T1', '小李', '哪个版本？')
  edit(d, 'T1', { state: '待处理' })
  await clock.advance(12_000)
  const both = ['● 老陈说不行  《提测》T1：断网还是白屏', '● 小李评论  《提测》T1：哪个版本？'].sort()
  expect((await lines($)).sort()).toEqual(both)
  d.comments.push({ id: 'c8', root: 'c1', name: '我', isSelf: true, body: '在看了', seq: 8 })
  await clock.advance(12_000)
  expect((await lines($)).sort()).toEqual(both)
})

// U8.3 表头一开始就写错、状态空着、编号重复：都告诉主人；还没接受的建议不算正文
test('av_bad_row_header_state_and_number_told_to_owner', async ($, on) => {
  const head = doc('表头', true, [row('T1', '@小王', '在办')])
  head.heads = ['编号', '事情', '谁办', '状态', '回复', '更新时间']
  const rows = doc('行', true, [row('T1', '@小王', '在办'), row('T2', '@小王', '')])
  const { clock } = world(on, [head, rows])
  await $.session.start(START)
  await clock.advance(24_000)
  rows.rows.push({ ...rows.rows[0]!, id: undefined })
  rows.rev += 1
  await clock.advance(12_000)
  expect((await lines($)).sort()).toEqual([
    '⚠ 认不出  《行》第 2 行：状态空着',
    '⚠ 认不出  《行》第 3 行：编号和别的行一样',
    '⚠ 认不出  《表头》的事项表：表头要有编号、事项、谁办、状态、回复、最近更新，一字不差',
  ].sort())
  const xml = xmlOf(doc('建议', false, [row('T1', '@我', '在办')])).replace("<mention id='.8' user='u'", "<ins s='1'><mention id='.6' user='z' name='小李'/></ins><mention id='.8' user='u'")
  expect(readPage(xml).rows[0]?.who.mentions.map(m => m.name)).toEqual(['我'])
})

// U4.2 点“可以”之前状态已经变了：不标完成
test('av_answer_state_changed_before_ok_is_not_completed', async ($, on) => {
  const d = doc('我的', true, [row('T1', '@小王', '待确认', '好了')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  edit(d, 'T1', { state: '在办' })
  await click($, '可以')
  expect(d.rows[0]?.state).toBe('在办')
  expect(log.toasts.length).toBe(1)
})

// U13.2 查到一半时结果已经由别的会话存下：不覆盖它，也不再弹通知
test('av_two_sessions_loser_neither_notifies_nor_writes', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '未送达')])
  const { clock, net, log } = world(on, [d])
  net.isBeaten = true
  await $.session.start(START)
  await clock.advance(6_000)
  expect(log.calls.some(c => c.startsWith('read:node'))).toBe(true)
  expect(log.notices).toEqual([])
  expect(log.tries).toBe(0)
})

// U11.4 请求发出去一直没回音：也算连不上，要说
test('av_offline_hanging_request_is_told', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '在办')])
  const { clock, net, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  net.isSlow = new Promise<void>(() => {})
  await clock.advance(120_000)
  expect(log.status).toContain('连不上，上次成功')
  net.isSlow = undefined
  await clock.advance(40_000)
  expect(log.status).toBe(undefined)
})

// U12.1 都结束后有人留了句“谢谢”，主人再删一行：不提醒，也不去查评论
test('av_finished_doc_stays_quiet_when_row_is_deleted', async ($, on) => {
  const d = doc('我的', true, [row('T1', '@小王', '已完成'), row('T2', '@小王', '已完成')])
  comment(d, 'T1', '小王', '谢谢')
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(12_000)
  d.rows.pop()
  d.rev += 1
  await clock.advance(60_000)
  expect(log.calls.filter(c => c.startsWith('query'))).toEqual([])
  expect(log.notices).toEqual([])
})

// U11.5 刚启动就没回音、自动改状态时没回音：都会说，也不耽误后面派来的事
test('av_offline_hanging_at_start_or_on_write_is_told', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '未送达')])
  const { clock, net, log } = world(on, [d])
  net.isSlow = new Promise<void>(() => {})
  await $.session.start(START)
  await clock.advance(70_000)
  expect(log.status).toContain('连不上')
  net.isSlow = undefined
  net.isMute = true
  await clock.advance(40_000)
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  await clock.advance(60_000)
  expect((await lines($))[0]).toBe('● 老陈派给你  《提测》T2 事项T2')
  await clock.advance(60_000)
  expect(log.status).toContain('改不了《提测》')
})

// U9.6 剪切被看到后断网，网好了已经贴回来；复制我的行、改的是原来那行：都不说“不用办了”
test('av_withdrawn_not_claimed_after_outage_or_when_original_is_reused', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '在办'), row('T9', '@我', '在办')])
  const { clock, net, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  const [cut] = d.rows.splice(0, 1)
  d.rev += 1
  await clock.advance(12_000)
  net.isDown = true
  await clock.advance(60_000)
  d.rows.push({ ...cut!, id: undefined })
  d.rev += 1
  net.isDown = false
  await clock.advance(24_000)
  d.rows.push({ ...d.rows[1]!, id: undefined })
  d.rev += 1
  await clock.advance(12_000)
  Object.assign(d.rows[1]!, { no: 'T2', topic: '另一件', who: '@小李', state: '未送达' })
  d.rev += 1
  await clock.advance(60_000)
  expect((await lines($)).sort()).toEqual(['○ 在办  《提测》T1 事项T1', '○ 在办  《提测》T9 事项T9'])
  expect(log.notices).toEqual([])
})

// U8.4 第一次看到时就有两行同一个编号：主人知道，办事人只按上面那行收一次，下面那行不碰
test('av_bad_row_duplicate_number_on_first_sight', async ($, on) => {
  const mine = doc('我的', true, [row('T1', '@小王', '在办'), row('T1', '@小李', '在办')])
  const theirs = doc('提测', false, [row('T1', '@我', '未送达'), { ...row('T1', '@我', '未送达'), topic: '另一件' }])
  const { clock, log } = world(on, [mine, theirs])
  await $.session.start(START)
  await clock.advance(24_000)
  expect((await lines($)).sort()).toEqual(['● 老陈派给你  《提测》T1 事项T1', '⚠ 认不出  《我的》第 2 行：编号和别的行一样'])
  expect(theirs.rows.map(r => r.state)).toEqual(['待处理', '未送达'])
  expect(log.notices.length).toBe(1)
})

// U10.5 最新一条被删，前面没回的那条还得回；认不出发起人时，不把别人的话安到发起人头上
test('av_comment_earlier_question_survives_and_reason_needs_owner', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@我', '待确认')])
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  comment(d, 'T1', '小王', '哪个版本？')
  d.comments.push({ id: 'c5', root: 'c1', name: '小王', isSelf: false, body: '算了', seq: 5 })
  await clock.advance(12_000)
  d.comments.push({ id: 'x', root: 'c5', name: '小王', isSelf: false, body: '', seq: 6, isDeleted: true })
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['● 小王评论  《提测》T1：哪个版本？'])
  d.isLong = true
  edit(d, 'T1', { state: '待处理' })
  await clock.advance(12_000)
  expect((await lines($)).some(l => l.includes('小王评论'))).toBe(true)
})

// U13.3 想查时别的会话刚好抢先：不查
test('av_two_sessions_beaten_to_claim_does_not_fetch', async ($, on) => {
  const { clock, net, log } = world(on, [doc('提测', false, [row('T1', '@我', '在办')])])
  net.isTaken = true
  await $.session.start(START)
  await clock.advance(24_000)
  expect(log.calls.filter(c => c.startsWith('read:node'))).toEqual([])
})

// U2.6 同一份文档按周各起一张表，编号都从 T1 开始：两张表里的事都提醒
test('av_new_item_in_second_table_with_same_number', async ($, on) => {
  const d = doc('周会', false, [row('T1', '@我', '在办')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  d.second = [{ ...row('T1', '@我', '未送达'), topic: '第二周的事' }]
  d.rev += 1
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['● 老陈派给你  《周会》T1 第二周的事', '○ 在办  《周会》T1 事项T1'])
  expect(d.second[0]?.state).toBe('待处理')
  expect(log.notices.length).toBe(1)
})

// U2.7 中间插一行、后面的编号顺延，改到一半被看到：同一件事不再弹一次
test('av_new_item_not_repeated_when_numbers_shift', async ($, on) => {
  const d = doc('提测', false, [row('T1', '@小李', '在办'), row('T2', '@我', '待处理')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  d.rows.splice(1, 0, { ...row('T2', '@小李', '未送达'), topic: '插进来的' })
  d.rev += 1
  await clock.advance(12_000)
  d.rows[2]!.no = 'T3'
  d.rev += 1
  await clock.advance(40_000)
  expect(await lines($)).toEqual(['● 老陈派给你  《提测》T3 事项T2'])
  expect(log.notices.length).toBe(1)
})
