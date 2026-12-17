import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MCP_SERVER_NAME } from './stepTools.ts'

/**
 * A small Claude Code plugin the app loads into its sessions (`--plugin-dir`), so its skills
 * are available without touching the user's own ~/.claude or project folders.
 */

export const PLUGIN_NAME = 'hub'

const STEPS_SKILL = `---
name: steps
description: Plan the current task as steps and keep its progress and tags up to date in Claude Hub. Use when the user starts a skill or slash command in a Claude Hub session, when starting any multi-step task there, or when the user asks to plan, set or update steps.
---

This session runs in Claude Hub. The app shows the session's steps as a progress bar and its tags
as coloured labels, next to the terminal and in the session list, so the user can see at a glance
where every session is. Keep both accurate with the ${MCP_SERVER_NAME} tools.

## 1. Decide the steps

- If arguments were given ("$ARGUMENTS"), use them: step names, or a number of steps to name yourself.
- If the user started a skill or slash command (for example \`/fix-issue 123\`), base the steps on that
  skill. Read its instructions (its SKILL.md or command file) and look for its workflow: numbered
  steps, phases, headings such as "Investigate / Implement / Verify", or a checklist. Turn that into
  3 to 8 short step names, a few words each, in the order you will do them. Adapt it to this request:
  leave out phases that clearly won't happen and split a big phase if it will take a while.
- Otherwise look at the task and pick 3 to 7 steps (for example: Reproduce, Fix, Test, Open PR).

Call \`get_steps\` first. If the session already has steps for an earlier, finished or unrelated task,
replace them; if they already fit this task, keep them.

## 2. Set them before doing the work

Call \`set_steps\` with the names. If work is already underway, pass \`current\` (counting from 1).

## 3. Keep them current

- When a step is finished and verified, call \`complete_step\` with a one-line note on what was done.
  Do this as you go, not in a batch at the end.
- If the plan changes (a step turns out unnecessary, or new work appears), call \`set_steps\` again.
- To go back to an earlier step (for example tests failed after a fix), use \`set_step\`.

## 4. Mark the session with tags

Call \`get_tags\` to see the user's tags, then \`set_tags\` with \`add\` / \`remove\` when one clearly applies:

- **Blocked** while you are waiting on the user or on something outside your control; remove it when unblocked.
- Workflow-style tags (for example Draft, In review) to match where the work is.
- **Needs tests** / **Ready to merge** style tags when they become true, and remove them when they stop being true.

Only use tags that exist, don't invent meanings for them, and leave tags marked [auto] alone (the app's
rules set those).

Don't set steps or tags for a quick one-shot question.
`

const WALKTHROUGH_SKILL = `---
name: walkthrough
description: Show a diff (uncommitted changes, a commit, a branch or a PR) to the user in Claude Hub as a guided walkthrough, in a sensible reading order with a note on why each file changed. Use when the user asks to walk them through, explain or present changes, a PR or a commit, or says they want to look at what you changed.
---

This session runs in Claude Hub, which can open a walkthrough: the changed files in the order you
choose, side by side with their old version, each with your note on why it changed. The user reads
it and can comment on any line; their comments come back to you as prompts. Claude Hub gets the
diff from git itself. You only decide the order and write the notes, with the ${MCP_SERVER_NAME}
\`set_walkthrough\` tool.

## 1. Decide what to show

Arguments: "$ARGUMENTS".

- A commit sha: pass \`commit\`.
- A branch or PR: pass \`base\` (the branch it targets, e.g. \`origin/main\`); \`head\` defaults to HEAD.
  For "PR 123" or a PR URL, \`gh pr view 123 --json title,body,baseRefName,headRefName\` gives the target
  branch and the author's own description. The branch must be checked out.
- Nothing given: the uncommitted changes if there are any, otherwise the last commit.
- If the workspace holds several repos, pass \`repo\` (folder name). An absolute path to any git working tree also works, including a git
  worktree or a sibling repo outside the workspace (e.g. an additional working directory): use it when
  the changes live there. \`base\` and \`commit\` are then resolved in that repo, and the user's comments
  come back with the repo path.

## 2. Understand the change

- Read \`git diff --stat\` for the shape, then READ THE DIFF ITSELF (\`git diff\`, \`git show <sha>\`, or
  \`gh pr diff\`), file by file for a big change, and the code around it where the diff alone doesn't tell
  you what a file does or who calls it. A commit message or the file stat is not enough: notes written
  from them alone only restate the message and miss what actually changed. Do not call
  \`set_walkthrough\` before you have read the changes you are explaining.
- Take the intent from what exists: the PR description, commit messages, the conversation. Don't invent a reason.
  For a file you have read, say what you saw; use "Probably" only for the reason behind a change that
  nothing states.

## 3. Order the stops

Tell the story top-down, so each file is read after the thing that uses it:

1. Entry points: API routes, controllers, handlers, CLI commands, UI screens.
2. Services and business logic they call.
3. Repositories and data access, then schema and migrations.
4. External calls and integrations.
5. Tests, next to what they cover if there are only a few, otherwise last.
6. Config, build files, docs. Lockfiles and generated files can be left out; Claude Hub adds anything you
   skip at the end.

Within a layer, put a file before the files it depends on. If the change is a refactor or a migration, a
bottom-up order (schema first) can read better; use it and say so in the summary.

## 4. Write the notes

- One or two sentences per file on WHY it changed, not a restatement of the diff ("Adds the endpoint the
  new screen calls", not "Adds a function getUser").
- When you are inferring the reason rather than know it, say "Probably" or "Seems to". Never state a
  reason you made up.
- Set \`lines\` to the hunk that matters most when the file is large, and \`risk\` to medium or high for
  the parts that deserve careful reading: auth, data loss, migrations, concurrency, public API changes.
- \`summary\`: two or three sentences on what the whole change does and why.

## 5. Open it, then step back

Call \`set_walkthrough\` once with all the stops. If it reports skipped files or warnings, fix them and
call it again. Then tell the user in a sentence or two that it is open. Don't repeat the notes in chat.

When the user's comments arrive, answer them (and change the code if they ask). If the diff changed,
call \`set_walkthrough\` again so the walkthrough matches.
`

/** Writes the plugin into `dir` (replacing an older copy) and returns that folder. */
export function writePlugin(dir: string): string {
  mkdirSync(join(dir, '.claude-plugin'), { recursive: true })
  mkdirSync(join(dir, 'skills', 'steps'), { recursive: true })
  mkdirSync(join(dir, 'skills', 'walkthrough'), { recursive: true })
  writeFileSync(
    join(dir, '.claude-plugin', 'plugin.json'),
    JSON.stringify({ name: PLUGIN_NAME, version: '1.0.0', description: 'Claude Hub session tools' }, null, 2)
  )
  writeFileSync(join(dir, 'skills', 'steps', 'SKILL.md'), STEPS_SKILL)
  writeFileSync(join(dir, 'skills', 'walkthrough', 'SKILL.md'), WALKTHROUGH_SKILL)
  return dir
}
