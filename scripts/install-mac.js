// Builds Claude Hub for this Mac's architecture and installs it into /Applications,
// replacing an older copy. Run with `npm run install:mac`. Quit the app first.
const { execFileSync } = require('node:child_process')
const { cpSync, existsSync, rmSync } = require('node:fs')
const { join } = require('node:path')

if (process.platform !== 'darwin') {
  console.error('install:mac only works on macOS.')
  process.exit(1)
}

const root = join(__dirname, '..')
const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' })

try {
  execFileSync('pgrep', ['-x', 'Claude Hub'], { stdio: 'ignore' })
  console.error('Claude Hub is running. Quit it (⌘Q) and run this again.')
  process.exit(1)
} catch {
  // not running
}

run('npm', ['run', 'build'])
run('npx', ['electron-builder', '--mac', 'dir', `--${arch}`])

const built = join(root, 'dist', arch === 'arm64' ? 'mac-arm64' : 'mac', 'Claude Hub.app')
if (!existsSync(built)) {
  console.error(`Build output not found: ${built}`)
  process.exit(1)
}
const target = '/Applications/Claude Hub.app'
rmSync(target, { recursive: true, force: true })
cpSync(built, target, { recursive: true, verbatimSymlinks: true })
// Make Spotlight pick up the new copy right away.
try {
  execFileSync('mdimport', [target])
} catch {
  // indexing happens on its own anyway
}
console.log(`Installed ${target}. Open it from Spotlight, Launchpad or the Applications folder.`)
