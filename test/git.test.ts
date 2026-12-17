import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { defaultBranch, diffContent, diffFiles, parseNameStatus, resolveRepoRoot } from '../src/main/git.ts'

test('parses name-status output, including renames', () => {
  assert.deepEqual(parseNameStatus('M\0a.ts\0A\0b.ts\0D\0c.ts\0R100\0old.ts\0new.ts\0'), [
    { path: 'a.ts', status: 'M' },
    { path: 'b.ts', status: 'A' },
    { path: 'c.ts', status: 'D' },
    { path: 'new.ts', oldPath: 'old.ts', status: 'R' }
  ])
  assert.deepEqual(parseNameStatus(''), [])
})

test('diffs a commit, a range and the working tree', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'hub-git-'))
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' })
  git('init', '-q')
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  git('add', '.')
  git('commit', '-qm', 'first')
  writeFileSync(join(repo, 'a.txt'), 'two\n')
  writeFileSync(join(repo, 'b.txt'), 'new\n')
  git('add', '.')
  git('commit', '-qm', 'second')

  const commit = await diffFiles(repo, { kind: 'commit', sha: 'HEAD' })
  assert.deepEqual(commit, [{ path: 'a.txt', status: 'M' }, { path: 'b.txt', status: 'A' }])
  assert.deepEqual(await diffContent(repo, { kind: 'commit', sha: 'HEAD' }, commit[0]), { original: 'one\n', modified: 'two\n', binary: false })
  assert.deepEqual(await diffContent(repo, { kind: 'commit', sha: 'HEAD' }, commit[1]), { original: '', modified: 'new\n', binary: false })

  // The first commit has no parent: everything in it counts as added.
  const root = await diffFiles(repo, { kind: 'commit', sha: 'HEAD~1' })
  assert.deepEqual(root, [{ path: 'a.txt', status: 'A' }])
  assert.equal((await diffFiles(repo, { kind: 'range', base: 'HEAD~1', head: 'HEAD' })).length, 2)

  writeFileSync(join(repo, 'a.txt'), 'three\n')
  writeFileSync(join(repo, 'c.txt'), 'untracked\n')
  const work = await diffFiles(repo, { kind: 'worktree' })
  assert.deepEqual(work.map((f) => f.path), ['a.txt', 'c.txt'])
  assert.equal((await diffContent(repo, { kind: 'worktree' }, work[0])).modified, 'three\n')
  assert.equal((await diffContent(repo, { kind: 'worktree' }, work[1])).modified, 'untracked\n')
})

test('refuses refs that look like options', async () => {
  await assert.rejects(diffFiles('/tmp', { kind: 'commit', sha: '--output=/tmp/x' }), /valid commit/)
})

test('a range starts at the merge base, like a PR', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'hub-git-'))
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  git('checkout', '-qb', 'feature')
  writeFileSync(join(repo, 'f.txt'), 'feature\n')
  git('add', '.')
  git('commit', '-qm', 'feature work')
  git('checkout', '-q', 'main')
  writeFileSync(join(repo, 'm.txt'), 'main moved on\n')
  git('add', '.')
  git('commit', '-qm', 'main work')
  // Two-dot would also list m.txt (as deleted); the PR view shows only the feature's own change.
  assert.deepEqual((await diffFiles(repo, { kind: 'range', base: 'main', head: 'feature' })).map((f) => f.path), ['f.txt'])
  assert.equal(await defaultBranch(repo), 'main')
})

test('a repo can be named by absolute path, worktrees included', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hub-wt-')))
  const main = join(dir, 'main')
  const wt = join(dir, 'main-wt')
  mkdirSync(main)
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' })
  git(main, 'init', '-q', '-b', 'master')
  writeFileSync(join(main, 'a.txt'), 'a\n')
  git(main, 'add', '.')
  git(main, 'commit', '-qm', 'base')
  const base = git(main, 'rev-parse', 'HEAD').trim()
  // A remote ref shared by every worktree of the clone.
  git(main, 'update-ref', 'refs/remotes/origin/master', base)
  git(main, 'worktree', 'add', '-q', '-b', 'fix', wt)
  mkdirSync(join(wt, 'sub'))
  writeFileSync(join(wt, 'a.txt'), 'changed\n')
  writeFileSync(join(wt, 'sub', 'n.txt'), 'new\n')
  git(wt, 'add', '.')
  git(wt, 'commit', '-qm', 'work')

  assert.equal(await resolveRepoRoot(wt), wt)
  // A folder inside the worktree resolves to its root.
  assert.equal(await resolveRepoRoot(join(wt, 'sub')), wt)
  for (const base_ of [base, 'origin/master']) {
    const files = await diffFiles(wt, { kind: 'range', base: base_, head: 'HEAD' })
    assert.deepEqual(files.map((f) => f.path), ['a.txt', 'sub/n.txt'])
  }
  const files = await diffFiles(wt, { kind: 'range', base: 'origin/master', head: 'HEAD' })
  assert.deepEqual(await diffContent(wt, { kind: 'range', base: 'origin/master', head: 'HEAD' }, files[0]), { original: 'a\n', modified: 'changed\n', binary: false })

  assert.deepEqual(await resolveRepoRoot(join(dir, 'nope')), { error: `Repo path "${join(dir, 'nope')}" does not exist.` })
  assert.deepEqual(await resolveRepoRoot(dir), { error: `Repo path "${dir}" is not a git repo.` })
  assert.match((await resolveRepoRoot('rel/path') as { error: string }).error, /not absolute/)
  await assert.rejects(diffFiles(wt, { kind: 'commit', sha: 'nosuchref' }), /Unknown commit or branch: nosuchref/)
})
