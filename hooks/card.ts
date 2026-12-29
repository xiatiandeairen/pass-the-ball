// 约定卡：每个人都是同样几块——负责、不负责，和来找这个人的几类事各要带什么。

import { TERMS, type Cell, type Pact, type Term } from './table'
import { faultIn, lineOf } from './words'

export type Terms = { duty: string; not: string; kinds: { name: string; bring: string }[] }
/** Claude 交来的卡。was 是这类事原来叫什么，改名时才有。 */
export type Draft = Omit<Terms, 'kinds'> & { kinds: { name: string; bring: string; was?: string }[] }
/** 卡里的一格。某一类事要带什么，要连着类名说。 */
export type Spot = { term: Term; kind?: string }

export const spotText = ({ term, kind }: Spot) => (kind ? `${kind}·${TERMS[term]}` : TERMS[term])
export const termsOf = (p: Pact): Terms => ({ duty: p.duty.text, not: p.not.text, kinds: p.kinds.map(k => ({ name: k.name.text, bring: k.bring.text })) })
export const cellAt = (p: Pact, { term, kind }: Spot): Cell | undefined => (term === 'bring' ? p.kinds.find(k => k.name.text === kind)?.bring : p[term])
export const isSameCard = (a: Terms, b: Terms) => a.duty === b.duty && a.not === b.not && a.kinds.length === b.kinds.length && a.kinds.every(k => b.kinds.some(x => x.name === k.name && x.bring === k.bring))

/** 给人看的卡，每次都是这几块。was 是改之前的样子，改过的几处写出原来是什么。 */
export const cardText = ({ duty, not, kinds }: Draft, was?: Terms) => {
  const old = (now: string, before?: string) => (before === undefined || before === now ? '' : `（原来：${before || '没写'}）`)
  const before = (k: Draft['kinds'][number]) => was?.kinds.find(x => x.name === (k.was || k.name))
  const lost = (was?.kinds ?? []).filter(x => !kinds.some(k => before(k) === x))
  return [
    `负责：${duty || '（没写）'}${old(duty, was?.duty)}`,
    `不负责：${not || '（没写）'}${old(not, was?.not)}`,
    `什么事来找：${kinds.length === 0 ? '（没写）' : ''}`,
    ...kinds.map(k => `· ${k.name}${old(k.name, before(k)?.name)}：带上${k.bring || '（没写）'}${was && !before(k) ? '（新加）' : old(k.bring, before(k)?.bring)}`),
    ...lost.map(k => `· 去掉“${k.name}”`),
  ].join('\n')
}

// 一张卡一眼看得完：再多就该合并了。
const MAX_KINDS = 8

/** 看懂 Claude 交来的卡，没写的用 was 里原来的；不行就说哪里不对。 */
export const cardIn = (input: Record<string, unknown>, was?: Terms): Draft | string => {
  if (input.kinds !== undefined && !Array.isArray(input.kinds)) return 'kinds 要写成列表，每项有 name 和 bring'
  const asked = ((input.kinds ?? []) as unknown[]).map(k => {
    const { name, bring, was: old } = (typeof k === 'object' && k !== null ? k : {}) as Record<string, unknown>
    return { name: lineOf(name), bring: lineOf(bring), ...(lineOf(old) ? { was: lineOf(old) } : {}) }
  })
  const card: Draft = { duty: lineOf(input.duty) || (was?.duty ?? ''), not: lineOf(input.not) || (was?.not ?? ''), kinds: asked.length > 0 ? asked : (was?.kinds ?? []) }
  if (!card.duty || !card.not || card.kinds.length === 0) return '卡要写全：duty 负责什么，not 不负责什么、该找谁，kinds 至少一类事'
  if (card.kinds.some(k => !k.name || !k.bring)) return 'kinds 每一项都要有 name（哪类事）和 bring（要带什么）'
  if (card.kinds.length > MAX_KINDS) return `事情最多 ${MAX_KINDS} 类，把相近的合起来`
  if (new Set(card.kinds.map(k => k.name)).size < card.kinds.length) return '有两类事的名字一样，合成一类或换个名字'
  const from = card.kinds.map(k => k.was || k.name)
  const twice = from.find((x, i) => from.indexOf(x) < i)
  if (twice) return `“${twice}”只能由一类接着用：拆成两类时，一类写 was: “${twice}”，另一类起个新名字、不写 was`
  const strange = card.kinds.find(k => k.was && !was?.kinds.some(x => x.name === k.was))
  if (strange) return `原来没有“${strange.was}”这类事，was 要照抄原来的名字`
  return [card.duty, card.not, ...card.kinds.flatMap(k => [k.name, k.bring])].map(faultIn).find(Boolean) ?? card
}
