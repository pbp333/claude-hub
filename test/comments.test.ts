import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatComments, type DiffComment } from '../src/shared/comments.ts'

const c = (over: Partial<DiffComment>): DiffComment => ({ id: '1', path: 'svc/user.ts', side: 'modified', line: 42, code: '  return cache.get(id)', text: 'Why not hit the db?', ...over })

test('one comment becomes a prompt anchored to file, line and code', () => {
  assert.equal(
    formatComments([c({})], 'api'),
    'I have a comment on your changes in api.\n\nsvc/user.ts:42 (new version)\n> return cache.get(id)\nWhy not hit the db?'
  )
})

test('several comments go in one prompt, old-side ones say so', () => {
  const out = formatComments([c({}), c({ id: '2', side: 'original', line: 7, code: '', text: 'Was this needed?' })], 'api')
  assert.match(out, /^I have 2 comments on your changes in api\./)
  assert.match(out, /svc\/user\.ts:7 \(old version\)\nWas this needed\?/)
})

test('the repo path is named when given, so the agent knows where to edit', () => {
  assert.match(formatComments([c({})], 'wt', '/work/repo-wt'), /^I have a comment on your changes in wt \(\/work\/repo-wt\)\.\n\nsvc\/user\.ts:42/)
})
