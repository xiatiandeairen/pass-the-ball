<div align="center">

# pass-the-ball

**Hand items to colleagues in a shared claude.ai doc, and get reminded in Claude Code when the ball is with you.**

Say it once, and the item reaches the right person.<br>
Nobody has to ask "is it done yet?": the doc shows who has the ball.

[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)](#quick-start)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](hooks)
[![License](https://img.shields.io/badge/license-MIT%20%2F%20Apache--2.0-blue)](#license)

English · [简体中文](README.zh-CN.md)

[Quick start](#quick-start) · [Usage](#usage) · [How it works](#how-it-works) · [What it reads and writes](#what-it-reads-and-writes)

</div>

<br>

```text
▌传球▐ ● 老陈派给你  《提测》T2 事项T2        [我来办] [回复]
       ● 轮到你 2 件，在办和其他 1 件          [展开]
```

<sub>The line that appears above the prompt, with wording taken from the tests; names and items are made up. The plugin speaks Chinese. The block at the start is its name, "Pass the ball". First line: "Chen handed you T2 in the doc 'Hand-off to QA'", with the buttons "I'll do it" and "Reply". Second line: "2 items are waiting for you, 1 in progress or other", with "Show".</sub>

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
| Requests arrive with half the details missing | Each person writes down what to bring. An item that lacks it goes back to the sender before it reaches them |
| Reminders at the wrong moment | Each person sets, per doc, when to be told and which questions may be answered for them |

Boundary: it hands items over. It does not plan, prioritise or start work on its own.

## Quick start

You need [Claude Code](https://claude.com/claude-code) and a claude.ai account with the Claude Docs connector turned on.

```bash
git clone https://github.com/xiatiandeairen/pass-the-ball ~/.claude/skills/pass-the-ball
```

Restart Claude Code and type `/pass-the-ball`. It asks two short rounds of questions, shows you the whole text, and creates your doc once you agree. Share the doc with a colleague and give them edit access. When they drop the link into their own Claude Code, it walks them through joining.

Tested with Claude Code 2.1.358, in the terminal and the desktop app.

## Usage

Talk to Claude:

| You say | What happens |
| --- | --- |
| "Hand these out" | It lists who gets what, asks for missing details once, and writes after you agree |
| "Give Chen a task: check the crash on launch" | It adds the item to Chen's doc after you confirm the full text |
| "T2 is fixed, it's in tomorrow's build" | Your row gets the reply, and the person who asked is told |
| "What's waiting for me?" | Everything that is your turn, across all your docs |
| "Keep a close eye on this doc", "don't call me before 3 pm" | Changes your own reminder settings, which nobody else sees |
| "Drop these reminders", "stop watching this doc" | Hides them for you only and leaves the doc alone; ask for them back at any time |

Where an item can be:

| State | Meaning | Whose turn |
| --- | --- | --- |
| 未送达 | Not delivered yet | The person doing it |
| 待补充 | Details missing | The person who asked |
| 待处理 | Delivered, not started | The person doing it |
| 在办 | In progress | The person doing it |
| 待确认 | Answered, to be confirmed | The person who asked |
| 已完成 | Done | – |
| 已撤回 | Withdrawn | – |

Three presets decide when you are told:

| Preset | Reminds you | Answers for you |
| --- | --- | --- |
| 盯紧 (close) | At once | Drafts replies to factual questions; questions about approach come to you |
| 平常 (normal, the default) | When Claude has finished what it is doing, after 10 minutes at most | Drafts replies for you to check |
| 少打扰 (quiet) | At 11:00 and 17:00 | Answers factual questions with a quote from the doc; drafts the rest |

Decisions, promises about time and anything that needs action always come to you.

## How it works

```mermaid
sequenceDiagram
    participant A as You
    participant D as Shared doc
    participant B as Colleague
    A->>D: Claude adds a row for B
    D-->>B: Plugin sees it: "your turn"
    B->>D: Claude writes the reply
    D-->>A: Plugin sees it: "answered"
    A->>D: OK: done, or not OK: back to B
```

- **The doc is the only source.** There is no server and no second list. Someone without the plugin can still read the table and edit it by hand.
- **Checked every 10 seconds** while an item is open and a Claude Code session is on screen. The first item in a doc you have never used can take about 100 seconds.
- **The plugin moves states; Claude writes words.** Adding an item to someone else's doc, joining it, or creating a new one always shows you the full text first.

## What it reads and writes

- **Reads** the docs you can open on claude.ai, through the connectors of your own account. It has no server of its own.
- **Writes without asking**: 未送达 becomes 待处理 when an item reaches you. If your quiet time holds an item, or an item lacks what you ask for, it writes a reply starting with `agent：`. If you allowed direct answers, that reply is a quote from the doc.
- **Uses your Claude usage**: before it reminds you, a model checks whether details are missing. That check branches off your current conversation, and its result is not added to it.
- **Drafts on request**: "帮我起草" (draft it) starts a background agent that can only read and search the current project. The draft is sent only when you press send.
- **Keeps on your computer**: settings, a cache of the docs and the reminders you have dropped, in Claude Code's plugin storage.

## Limits

- Everyone has to be in the same claude.ai organisation. Accounts outside it can open the doc in a browser, but the doc tools refuse them.
- The rules about who may change what are kept by each person's Claude. They are not permissions; anyone with edit access can change the table by hand.
- Anyone who can open the doc sees every item in it. Do not put secrets there.
- Reminders need Claude Code to be open.

## Contributing

Issues and pull requests are welcome. Load the plugin in Claude Code once so that it generates the type files, then run `sh .agents/verify/tests.sh`. It needs `tsc` on your `PATH`, and checks the plugin, the types and all tests against made-up docs. The rules that must keep holding are in [`.agents/verify/constraints`](.agents/verify/constraints).

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or [MIT license](LICENSE-MIT) at your option.
