import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handleRpc, TOOLS } from '../src/main/stepTools.ts'
import { buildWalkthrough, parseWalkthroughArgs } from '../src/shared/walkthrough.ts'

const files = [
  { path: 'api/routes.ts', status: 'M' as const },
  { path: 'svc/user.ts', status: 'M' as const },
  { path: 'db/new.sql', status: 'A' as const },
  { path: 'moved.ts', oldPath: 'old.ts', status: 'R' as const }
]

test('parses walkthrough arguments and rejects bad ones', () => {
  assert.equal(typeof parseWalkthroughArgs({}), 'string')
  assert.equal(typeof parseWalkthroughArgs({ stops: [{ note: 'x' }] }), 'string')
  const ok = parseWalkthroughArgs({
    title: ' PR ',
    commit: 'abc123',
    stops: [{ file: './api/routes.ts', note: 'Why', layer: 'api', risk: 'high', lines: [3, 9] }, { file: 'x', note: 'n', layer: 'nonsense', lines: [9, 3] }]
  })
  assert.ok(typeof ok === 'object')
  assert.equal(ok.title, 'PR')
  assert.deepEqual(ok.source, { kind: 'commit', sha: 'abc123' })
  assert.deepEqual(ok.stops[0], { file: 'api/routes.ts', note: 'Why', layer: 'api', risk: 'high', lines: [3, 9] })
  // Unknown layers and backwards line ranges are ignored, not trusted.
  assert.equal(ok.stops[1].layer, undefined)
  assert.equal(ok.stops[1].lines, undefined)
  assert.deepEqual((parseWalkthroughArgs({ base: 'main', stops: [{ file: 'a', note: '' }] }) as { source: unknown }).source, { kind: 'range', base: 'main', head: 'HEAD' })
})

test('stops are checked against the real diff', () => {
  const input = parseWalkthroughArgs({
    stops: [
      { file: 'svc/user.ts', note: 'second in the diff, first here' },
      { file: 'ghost.ts', note: 'not in the diff' },
      { file: 'svc/user.ts', note: 'again' },
      { file: 'old.ts', note: 'named by its old path' }
    ]
  })
  assert.ok(typeof input === 'object')
  const { walkthrough, warnings } = buildWalkthrough(input, files, '/repo')
  assert.deepEqual(
    walkthrough.stops.map((s) => [s.path, !!s.extra]),
    [['svc/user.ts', false], ['moved.ts', false], ['api/routes.ts', true], ['db/new.sql', true]]
  )
  assert.equal(warnings.length, 3)
  assert.match(warnings.join('\n'), /ghost\.ts.*no changes/)
  assert.match(warnings.join('\n'), /listed twice/)
  assert.match(warnings.join('\n'), /2 changed files you did not list/)
})

test('the set_walkthrough tool is served, and tools may answer asynchronously', async () => {
  assert.ok(TOOLS.some((t) => t.name === 'set_walkthrough'))
  const reply = handleRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'set_walkthrough', arguments: {} } },
    async () => ({ text: 'later', isError: true })
  )
  assert.ok(reply instanceof Promise)
  assert.deepEqual(await reply, { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'later' }], isError: true } })
})

test('the plugin ships the walkthrough skill', async () => {
  const { mkdtempSync, readFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { writePlugin } = await import('../src/main/plugin.ts')
  const dir = writePlugin(mkdtempSync(join(tmpdir(), 'hub-plugin-')))
  const skill = readFileSync(join(dir, 'skills', 'walkthrough', 'SKILL.md'), 'utf8')
  assert.match(skill, /^---\nname: walkthrough\n/)
  assert.match(skill, /set_walkthrough/)
  // The backticks of the template must come out as backticks, not as escapes.
  assert.ok(!skill.includes('\\`'))
})

test('the skill and tool tell Claude that repo may be an absolute path', async () => {
  const { mkdtempSync, readFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { writePlugin } = await import('../src/main/plugin.ts')
  const skill = readFileSync(join(writePlugin(mkdtempSync(join(tmpdir(), 'hub-plugin-'))), 'skills', 'walkthrough', 'SKILL.md'), 'utf8')
  assert.match(skill, /absolute path to any git working tree/)
  const repo = TOOLS.find((t) => t.name === 'set_walkthrough')!.inputSchema.properties.repo as { description: string }
  assert.match(repo.description, /absolute path/)
  assert.equal(parseWalkthroughArgs({ repo: '/a/b-wt', base: 'origin/master', stops: [{ file: 'x', note: '' }] }).repo, '/a/b-wt')
})
