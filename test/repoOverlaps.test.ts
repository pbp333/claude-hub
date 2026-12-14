import assert from 'node:assert/strict'
import { test } from 'node:test'
import { repoOverlaps } from '../src/shared/repoOverlaps.ts'

const repo = (name: string) => ({ path: `/w/${name}`, name })
const session = (id: string, repos: string[], edited: string[], running = true) => ({
  id,
  name: `claude ${id}`,
  running,
  repos: repos.map(repo),
  editedRepos: edited.map((n) => `/w/${n}`)
})

test('warns only when both running sessions edited the same repo', () => {
  const out = repoOverlaps([session('1', ['web'], ['web']), session('2', ['web'], ['web'])])
  assert.deepEqual(out.get('1'), ['web (also in "claude 2")'])
  assert.deepEqual(out.get('2'), ['web (also in "claude 1")'])
})

test('no warning when a session only touched the repo', () => {
  assert.equal(repoOverlaps([session('1', ['web'], ['web']), session('2', ['web'], [])]).size, 0)
  assert.equal(repoOverlaps([session('1', ['web'], []), session('2', ['web'], [])]).size, 0)
})

test('no warning for different repos, or when the other session is stopped', () => {
  assert.equal(repoOverlaps([session('1', ['web'], ['web']), session('2', ['api'], ['api'])]).size, 0)
  assert.equal(repoOverlaps([session('1', ['web'], ['web']), session('2', ['web'], ['web'], false)]).size, 0)
})

test('lists only the repos both sessions edited', () => {
  const out = repoOverlaps([session('1', ['api', 'web'], ['api', 'web']), session('2', ['api', 'web'], ['web'])])
  assert.deepEqual(out.get('1'), ['web (also in "claude 2")'])
})

test('sessions saved before editedRepos existed never warn', () => {
  const old = { ...session('2', ['web'], ['web']), editedRepos: undefined }
  assert.equal(repoOverlaps([session('1', ['web'], ['web']), old]).size, 0)
})
