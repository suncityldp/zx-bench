'use strict'
const fs = require('node:fs')
const path = require('node:path')

module.exports = function replayProjectFiles(workspace, files) {
  const project = path.resolve(workspace, 'project')
  const entries = Object.entries(files).map(([name, value]) => {
    const target = path.resolve(workspace, name)
    if (!target.startsWith(project + path.sep)) throw Error('Unsafe output path: ' + name)
    return { target, value }
  })
  // Captures describe the final tree. A removed baseline file can be a new
  // directory's parent, and a removed directory's children can precede a file.
  for (const { target } of entries.filter(e => e.value === null).sort((a, b) => b.target.length - a.target.length)) {
    fs.rmSync(target, { recursive: true, force: true })
  }
  function directory(target) {
    if (target === project) return
    const current = fs.lstatSync(target, { throwIfNoEntry: false })
    if (current?.isDirectory()) return
    directory(path.dirname(target))
    if (current) fs.rmSync(target, { recursive: true, force: true })
    fs.mkdirSync(target)
  }
  for (const { target, value } of entries.filter(e => e.value !== null).sort((a, b) => a.target.length - b.target.length)) {
    directory(path.dirname(target))
    if (fs.lstatSync(target, { throwIfNoEntry: false })?.isDirectory()) fs.rmSync(target, { recursive: true })
    fs.writeFileSync(target, Buffer.from(value.base64, 'base64'))
  }
}
