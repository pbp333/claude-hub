import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextSessionName } from '../src/shared/sessionNames.ts'

test('sessions are named by kind and the lowest free number', () => {
  assert.equal(nextSessionName('claude', []), 'claude 1')
  assert.equal(nextSessionName('shell', []), 'shell 1')
  assert.equal(nextSessionName('claude', ['claude 1', 'shell 1']), 'claude 2')
  // A closed session frees its number; a custom name or other kind doesn't count.
  assert.equal(nextSessionName('claude', ['claude 2', 'fix login', 'shell 1']), 'claude 1')
  assert.equal(nextSessionName('claude', ['Claude 1', 'claude 2']), 'claude 3')
})
