import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir, readFile} from 'node:fs/promises'
import {join, posix, resolve} from 'node:path'
import {SourceTextModule} from 'node:vm'
import spec from '../bundle/package.json' with {type:'json'}
import {npmCommand} from '../bundle/addons.js'
import {bundleFiles,languages} from './bundle-files.mjs'

const [destination] = process.argv.slice(2)
assert(destination, 'Usage: npm run pack:bundle -- <output-directory>')
await import('../build.mjs')
const output = resolve(destination)
const bundle = resolve(import.meta.dirname,'../bundle')
const read = file => readFile(join(bundle,file),'utf8')
const {name,version} = spec
// Parse static Host imports without executing plugins or resolving dependencies from the dev tree.
const host = new Set([posix.normalize(spec.exports['.'])])
for (const file of host) {
  if (!file.endsWith('.js')) continue
  const module = new SourceTextModule(await read(file),{identifier:file})
  for (const id of module.dependencySpecifiers) {
    if (!id.startsWith('.')) continue
    const path = posix.join(posix.dirname(file),id)
    assert(!path.startsWith('../'),'Import outside bundle: '+id)
    host.add(path)
  }
}
const required = [
  ...host, 'package.json', spec.exports['./client'], spec.dsh.bundle.patch,
  spec.exports['./icon'], 'NOTICE.txt', ...languages.map(lang=>'locale/'+lang+'.json')
].map(file=>file.replace(/^\.\//,''))
assert.deepEqual(bundleFiles,[...new Set(required)].sort())
assert((await read(spec.dsh.bundle.patch)).includes(name), 'Bundle patch must select '+name)
assert((await read(spec.exports['./client'])).includes(JSON.stringify(name)), 'Client id mismatch')
assert.match(await read(spec.exports['./icon']), /<svg\b/)
assert.match(await read('NOTICE.txt'), /^streamdown \S+ \(.+\)/m)
for (const lang of languages) {
  assert(JSON.parse(await read('locale/'+lang+'.json')).meta.title)
}

await mkdir(output,{recursive:true})
const args = ['pack','--ignore-scripts','--json','--pack-destination',output]
const [command,argv] = process.env.npm_execpath ? [process.execPath,[process.env.npm_execpath,...args]] : npmCommand(args)
const [packed] = JSON.parse(execFileSync(command,argv,{cwd:bundle,encoding:'utf8'}))
assert.equal(packed.name,name)
assert.equal(packed.version,version)
const files = packed.files.map(file=>file.path).sort()
assert.deepEqual(files,bundleFiles)
for (const file of packed.files) assert(file.size>0,'Empty package file: '+file.path)
const path = join(output,packed.filename)
const sha256 = createHash('sha256').update(await readFile(path)).digest('hex')
console.log(JSON.stringify({name,version,path,sha256,files}))
