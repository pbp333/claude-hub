import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextSessionName } from '../src/shared/sessionNames.ts'

test('sessions are named by the lowest free number', () => {
  assert.equal(nextSessionName([]), 'claude 1')
  assert.equal(nextSessionName(['claude 1']), 'claude 2')
  // A closed session frees its number; a custom name doesn't count.
  assert.equal(nextSessionName(['claude 2', 'fix login']), 'claude 1')
  assert.equal(nextSessionName(['Claude 1', 'claude 2']), 'claude 3')
})
