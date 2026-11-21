// electron-builder afterPack hook: give Claude Hub's executables their own Mach-O UUIDs.
//
// Every app built from the same Electron release ships executables with the same LC_UUID.
// macOS resolves Local Network permission by that UUID, so Hub was treated as "Electron":
// it never got its own prompt or its own Settings entry, and the decision recorded for
// Electron was never applied to Hub's own policy entry, so LAN access (ssh to a Pi, dev
// servers) failed with "No route to host" for every session run inside Hub.
//
// The UUID is derived from the appId and the file's path inside the bundle, so it is
// unique to Hub but identical across rebuilds and across machines. A random one would make
// macOS ask again after every update. This runs before signing, which seals the result.
const { createHash } = require('node:crypto')
const { closeSync, existsSync, openSync, readdirSync, readSync, statSync, writeSync } = require('node:fs')
const { join, relative } = require('node:path')

const MH_MAGIC_64 = 0xfeedfacf
const FAT_MAGIC = 0xcafebabe
const LC_UUID = 0x1b

function derivedUuid(appId, bundlePath) {
  const bytes = createHash('sha256').update(`${appId}\0${bundlePath}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x50 // version 5 style
  bytes[8] = (bytes[8] & 0x3f) | 0x80 // RFC 4122 variant
  return bytes
}

/** Rewrites LC_UUID of the thin 64-bit Mach-O starting at `base`. Returns false if none found. */
function patchThin(fd, base, uuid) {
  const header = Buffer.alloc(32)
  readSync(fd, header, 0, 32, base)
  if (header.readUInt32LE(0) !== MH_MAGIC_64) return false
  const ncmds = header.readUInt32LE(16)
  let offset = base + 32
  for (let i = 0; i < ncmds; i++) {
    const cmd = Buffer.alloc(8)
    readSync(fd, cmd, 0, 8, offset)
    const type = cmd.readUInt32LE(0)
    const size = cmd.readUInt32LE(4)
    if (type === LC_UUID) {
      writeSync(fd, uuid, 0, 16, offset + 8)
      return true
    }
    offset += size
  }
  return false
}

function patchFile(path, uuid) {
  const fd = openSync(path, 'r+')
  try {
    const magic = Buffer.alloc(4)
    readSync(fd, magic, 0, 4, 0)
    if (magic.readUInt32BE(0) === FAT_MAGIC) {
      const head = Buffer.alloc(8)
      readSync(fd, head, 0, 8, 0)
      const count = head.readUInt32BE(4)
      let patched = false
      for (let i = 0; i < count; i++) {
        const arch = Buffer.alloc(20)
        readSync(fd, arch, 0, 20, 8 + i * 20)
        patched = patchThin(fd, arch.readUInt32BE(8), uuid) || patched
      }
      return patched
    }
    return patchThin(fd, 0, uuid)
  } finally {
    closeSync(fd)
  }
}

/** Main executable plus the executables of every nested helper app. */
function executables(appDir) {
  const found = []
  const addMacOS = (bundle) => {
    const dir = join(bundle, 'Contents', 'MacOS')
    if (!existsSync(dir)) return
    for (const name of readdirSync(dir)) {
      const file = join(dir, name)
      if (statSync(file).isFile()) found.push(file)
    }
  }
  addMacOS(appDir)
  const frameworks = join(appDir, 'Contents', 'Frameworks')
  if (existsSync(frameworks)) {
    for (const name of readdirSync(frameworks)) if (name.endsWith('.app')) addMacOS(join(frameworks, name))
  }
  return found
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const appId = context.packager.appInfo.id
  const appDir = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  for (const file of executables(appDir)) {
    const rel = relative(appDir, file)
    if (patchFile(file, derivedUuid(appId, rel))) console.log(`  • unique Mach-O UUID  file=${rel}`)
  }
}

exports.derivedUuid = derivedUuid
exports.patchFile = patchFile
