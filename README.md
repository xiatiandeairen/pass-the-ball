<div align="center">

# pass-the-ball

**Hand tasks to each other in a shared claude.ai doc. Whoever has to act next is reminded in Claude Code.**

Each person says in one sentence what they do, and tasks with details missing stop interrupting them.<br>
Nobody has to ask "is it done yet?": the doc shows who acts next.

[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)](#quick-start)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](hooks)
[![License](https://img.shields.io/badge/license-MIT%20%2F%20Apache--2.0-blue)](#license)

English · [简体中文](README.zh-CN.md)

[Quick start](#quick-start) · [Usage](#usage) · [How it works](#how-it-works) · [What it reads and writes](#what-it-reads-and-writes)

</div>

<br>

```text
▌协作▐ 要办 · 老陈 · 提测 T2                   [看]
▌协作▐ 要办 2 · 要确认 1 · 约定 1              [看]
```

<sub>The line above the prompt, with one item and with several; names and items are made up. The plugin speaks Chinese. The block at the start is its label, "Teamwork". First line: "To do · Chen · T2 in 'Hand-off to QA'". Second line: "To do 2 · To confirm 1 · Pact 1". It stays on one line; "看" (show) opens the full text and the buttons.</sub>

## Contents

- [Why pass-the-ball](#why-pass-the-ball)
- [Quick start](#quick-start)
- [Usage](#usage)
- [How it works](#how-it-works)
- [What it reads and writes](#what-it-reads-and-writes)
- [Limits](#limits)
- [Contributing](#contributing)
- [License](#license)

## Why pass-the-ball

You ask a colleague for a fix in chat. They need the version number, you miss the question, and two days later both of you think the other one is on it.

| Problem | What pass-the-ball does |
| --- | --- |
| Nobody knows whose move it is | Each item has a state that says who acts next, in a table both of you can open |
| You only find out by asking | The plugin checks the doc and tells you when it is your turn |
| Requests arrive with half the details missing | Each person writes down which kinds of task to bring to them and what each must include. It is checked as you hand the task over; if something is missing you can hold it, and the other side never knows |
| Agreeing on who does what takes a meeting | Say "I do UI design". Claude drafts what you do, what you don't, and what each kind of task must include. You read it and press once |
| Reminders at the wrong moment | Each person sets, on their own computer, how each kind of task is handled and when to be told |

Boundary: it hands items over. It does not plan, prioritise or start work on its own.

## Quick start

You need [Claude Code](https://claude.com/claude-code) and a claude.ai account with the Claude Docs connector turned on.

```bash
git clone https://github.com/xiatiandeairen/pass-the-ball ~/.claude/skills/pass-the-ball
```

Restart Claude Code and type `/pass-the-ball`. It asks what you do, drafts the whole doc, and creates it once you have read it and pressed the button. Share the doc with a colleague and give them edit access. They send the link to their own Claude Code, say what they do, and they are in.

Tested with Claude Code 2.1.358, in the terminal and the desktop app.

## Usage

Talk to Claude:

| You say | What happens |
| --- | --- |
| "I do UI design" | It drafts your pact: what you do, what you don't, what each kind of task must include. One press writes it |
| "Hand these out" | It asks for missing details once. For what is still missing you choose "hold" or "send now" |
| "Give Chen a task: check the crash on launch" | It adds the item to Chen's doc after you confirm the full text |
| "T2 is fixed, it's in tomorrow's build" | Your row gets the reply, and the person who asked is told |
| "What's waiting for me?" | Everything that is your turn, across all your docs |
| "Answer progress questions for me", "always call me for design decisions", "don't call me before 3 pm" | Changes your own settings, which nobody else sees |
| "How is it set up now?" | A table: how each kind of task is handled and when you are told |
| "Drop these reminders", "stop watching this doc" | Hides them for you only and leaves the doc alone; ask for them back at any time |

Where an item can be:

| State | Meaning | Whose turn |
| --- | --- | --- |
| 未送达 | Not delivered yet | The person doing it |
| 待补充 | Details missing. Held tasks sit here too; the person doing it does not know yet | The person who asked |
| 待处理 | Delivered, not started | The person doing it |
| 在办 | In progress | The person doing it |
| 待确认 | Answered, to be confirmed | The person who asked |
| 已完成 | Done | – |
| 已撤回 | Withdrawn | – |

The pact is agreed together and lives in the doc. How you handle things is up to you and stays on your computer. Each kind of task has one of three settings:

| Setting | What happens |
| --- | --- |
| 直接答 (answer) | Replies with a quote from the doc if there is one, otherwise drafts a reply |
| 先拟好 (draft, the default) | Drafts a reply for you to check; it is sent only when you press send |
| 叫本人 (call me) | No draft; you are told |

You don't have to set it all up at once. After three drafts in a row sent unchanged, or three not used, it suggests a change once.

When you are told can be set per kind, or per doc with a preset: 盯紧 (at once), 平常 (the default: when Claude has finished what it is doing, after 10 minutes at most) or 少打扰 (at 11:00 and 17:00).

Decisions, promises about time, anything that needs action and anything that fits no kind always come to you.

## How it works

```mermaid
sequenceDiagram
    participant A as You
    participant D as Shared doc
    participant B as Colleague
    A->>D: Claude adds a row for B
    D-->>B: Plugin sees it: "to do"
    B->>D: Claude writes the reply
    D-->>A: Plugin sees it: "answered"
    A->>D: OK: done, or not OK: back to B
```

- **The doc is the only source.** There is no server and no second list. Someone without the plugin can still read the table and edit it by hand.
- **Checked every 10 seconds** while an item is open and a Claude Code session is on screen. The first item in a doc you have never used can take about 100 seconds.
- **The plugin moves states; Claude writes words.** Adding an item to someone else's doc, joining it, or creating a new one always shows you the full text first.

## What it reads and writes

- **Reads** the docs you can open on claude.ai, through the connectors of your own account. It has no server of its own.
- **Writes without asking**: 未送达 becomes 待处理 when an item reaches you. If your quiet time holds an item, or an item lacks what you ask for, it writes a reply starting with `agent：`. If you allowed direct answers, that reply is a quote from the doc. In your own docs, after someone edits the item table by hand, it fills in missing numbers, replaces clashing or already used ones, and removes spare blank rows.
- **Uses your Claude usage**: before it reminds you, a model checks whether details are missing. That check branches off your current conversation, and its result is not added to it.
- **Adds to your messages**: while something on screen is waiting for your answer, your next message carries its text, once per item and session, so Claude can tell what you are replying to.
- **Drafts on request**: "起草" (draft it) starts a background agent that can only read and search the current project. The draft is sent only when you press send.
- **Keeps on your computer**: settings, a cache of the docs and the reminders you have dropped, in Claude Code's plugin storage.

## Limits

- Everyone has to be in the same claude.ai organisation. Accounts outside it can open the doc in a browser, but the doc tools refuse them.
- Only the doc owner changes the title, body text and rules; others suggest. The rules about who may change what are kept by each person's Claude. They are not permissions; anyone with edit access can change the table by hand.
- Anyone who can open the doc sees every item in it. Do not put secrets there.
- Reminders need Claude Code to be open.

## Contributing

Issues and pull requests are welcome. Load the plugin in Claude Code once so that it generates the type files, then run `sh .agents/verify/tests.sh`. It needs `tsc` on your `PATH`, and checks the plugin, the types and all tests against made-up docs. The rules that must keep holding are in [`.agents/verify/constraints`](.agents/verify/constraints).

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or [MIT license](LICENSE-MIT) at your option.
