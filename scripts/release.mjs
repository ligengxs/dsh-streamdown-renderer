import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {appendFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {isAbsolute, join} from 'node:path'
import spec from '../bundle/package.json' with {type:'json'}

function execute(command,args,capture=false) {
  return execFileSync(command,args,{encoding:'utf8',stdio:['ignore',capture ? 'pipe' : 'inherit','inherit']})
}

export function verifyBundle({event,ref,temp,dsh},run=execute) {
  assert(isAbsolute(temp) && isAbsolute(dsh))
  const {name,version} = spec
  assert.equal(name,'@local/dsh-streamdown-renderer')
  assert.match(version,/^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/)
  const tag = 'v'+version
  const publish = event==='push' && ref.startsWith('refs/tags/')
  if (publish) assert.equal(ref,'refs/tags/'+tag,'Tag must match bundle version')

  const out = join(temp,'pack')
  const filename = name.slice(1).replace('/','-')+'-'+version+'.tgz'
  const tgz = join(out,filename)
  const packed = JSON.parse(run('npm',['run','--silent','pack:bundle','--',out],true))
  assert.equal(packed.name,name)
  assert.equal(packed.version,version)
  assert.equal(packed.path,tgz)
  assert(packed.files.includes('storage.js'),'Missing storage.js from the integrated bundle')
  function checkedBytes() {
    const bytes = readFileSync(tgz)
    assert.equal(createHash('sha256').update(bytes).digest('hex'),packed.sha256,'Bundle SHA256 mismatch')
    return bytes
  }

  checkedBytes()
  run('npm',['run','test:built'])
  checkedBytes()
  run('node',['--expose-internals','test/install.mjs',tgz,out])
  checkedBytes()
  const compat = join(temp,'compat')
  run('node',['scripts/compat.mjs',tgz,'--sha256',packed.sha256,'--dsh',dsh,
    '--tmp',compat,'--browser',join(compat,'browser-tools')])
  const bytes = checkedBytes()
  if (!publish) return

  const tested = join(temp,'tested')
  mkdirSync(tested)
  writeFileSync(join(tested,filename),bytes,{flag:'wx'})
  writeFileSync(join(tested,filename+'.sha256'),packed.sha256+'  '+filename+'\n',{flag:'wx'})
  return {tag,sha256:packed.sha256}
}

if (import.meta.main) {
  const {GITHUB_EVENT_NAME:event,GITHUB_REF:ref,RUNNER_TEMP:temp,DSH_INSTALL_DIR:dsh,GITHUB_OUTPUT} = process.env
  assert.equal(JSON.parse(readFileSync(join(dsh,'package.json'),'utf8')).version,'0.3.0-rc.4')
  const result = verifyBundle({event,ref,temp,dsh})
  if (result) appendFileSync(GITHUB_OUTPUT,'tag='+result.tag+'\nsha256='+result.sha256+'\n')
}
