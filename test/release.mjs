import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import spec from '../bundle/package.json' with {type:'json'}
import {verifyBundle} from '../scripts/release.mjs'

const dsh = process.env.DSH_INSTALL_DIR
const {parse} = createRequire(join(dsh,'package.json'))('yaml')
const workflow = parse(readFileSync(new URL('../.github/workflows/release.yml',import.meta.url),'utf8'))
const {verify,release} = workflow.jobs
const tag = 'v'+spec.version
const filename = 'local-dsh-streamdown-renderer-'+spec.version+'.tgz'
const bytes = Buffer.from('simulated package')
const sha256 = createHash('sha256').update(bytes).digest('hex')

function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(),'release-'))
  t.after(()=>rmSync(temp,{recursive:true}))
  const out = join(temp,'pack')
  const path = join(out,filename)
  const compat = join(temp,'compat')
  const tested = join(temp,'tested')
  const config = {event:'push',ref:'refs/tags/'+tag,temp,dsh}
  const packed = {name:spec.name,version:spec.version,path,sha256,files:['storage.js']}
  const stages = []
  function run(command,args) {
    if (command==='npm' && args[1]==='test:built') {
      assert.deepEqual(args,['run','test:built'])
      stages.push('unit')
      return
    }
    if (command==='npm') {
      assert.deepEqual(args,['run','--silent','pack:bundle','--',out])
      stages.push('pack')
      mkdirSync(out)
      writeFileSync(path,bytes)
      return JSON.stringify(packed)
    }
    assert.equal(command,'node')
    if (args[0]==='--expose-internals') {
      assert.deepEqual(args,['--expose-internals','test/install.mjs',path,out])
      stages.push('install')
    } else {
      assert.deepEqual(args,['scripts/compat.mjs',path,'--sha256',sha256,'--dsh',dsh,
        '--tmp',compat,'--browser',join(compat,'browser-tools')])
      stages.push('compat')
    }
  }
  return {config,run,stages,packed,tested}
}

test('workflow separates verification from write access and requires a successful tag push',()=>{
  assert.deepEqual(workflow.on,{pull_request:null,push:{branches:['**'],tags:['v*']}})
  assert.deepEqual(workflow.permissions,{contents:'read'})
  assert.equal(workflow.defaults.run.shell,'bash')
  assert.equal(verify.permissions,undefined)
  assert(!verify['continue-on-error'])
  assert(!verify.steps.some(step=>step['continue-on-error']))
  assert.equal(release.needs,'verify')
  assert.deepEqual(release.permissions,{contents:'write'})
  assert.equal(release.if,[
    "needs.verify.result == 'success'", "github.event_name == 'push'", '!github.event.deleted',
    "startsWith(github.ref, 'refs/tags/v')", 'github.ref_name == needs.verify.outputs.tag'
  ].join(' && '))
  const upload = verify.steps.at(-1)
  const [download,publish] = release.steps
  assert.match(upload.uses,/^actions\/upload-artifact@/)
  assert.match(download.uses,/^actions\/download-artifact@/)
  assert.equal(download.with.name,upload.with.name)
  assert.equal(publish['working-directory'],download.with.path)
  for (const key of ['tag','sha256','commit']) {
    const step = key==='commit' ? 'source' : 'bundle'
    assert.equal(verify.outputs[key],'${{ steps.'+step+'.outputs.'+key+' }}')
    assert.equal(publish.env[key.toUpperCase()],'${{ needs.verify.outputs.'+key+' }}')
  }
  assert(!release.steps.some(step=>step.uses?.startsWith('actions/checkout')))
  for (const step of [...verify.steps,...release.steps]) {
    if (step.run) execFileSync('bash',['-n'],{input:step.run})
  }
})

for (const [event,ref] of [['pull_request','refs/pull/5/merge'],['push','refs/heads/'+tag]]) {
  test(event+' '+ref+' verifies without staging a release',t=>{
    const {config,run,stages,tested} = fixture(t)
    assert.equal(verifyBundle({...config,event,ref},run),undefined)
    assert.deepEqual(stages,['pack','unit','install','compat'])
    assert(!existsSync(tested))
  })
}

test('incorrect tag is rejected before packing',t=>{
  const {config,run,stages,tested} = fixture(t)
  assert.throws(()=>verifyBundle({...config,ref:config.ref+'-wrong'},run),/Tag must match/)
  assert.deepEqual(stages,[])
  assert(!existsSync(tested))
})

test('incomplete package cannot be released',t=>{
  const {config,run,packed,tested} = fixture(t)
  packed.files = []
  assert.throws(()=>verifyBundle(config,run),/Missing storage/)
  assert(!existsSync(tested))
})

for (const stage of ['pack','unit','install','compat']) {
  test(stage+' failure prevents release',t=>{
    const {config,run,stages,tested} = fixture(t)
    assert.throws(()=>verifyBundle(config,(...args)=>{
      const result = run(...args)
      if (stages.at(-1)===stage) throw Error('simulated failure')
      return result
    }),/simulated failure/)
    assert.equal(stages.at(-1),stage)
    assert(!existsSync(tested))
  })
}

test('package substitution during verification prevents release',t=>{
  const {config,run,stages,packed,tested} = fixture(t)
  assert.throws(()=>verifyBundle(config,(...args)=>{
    const result = run(...args)
    if (stages.at(-1)==='install') writeFileSync(packed.path,'changed')
    return result
  }),/SHA256 mismatch/)
  assert.deepEqual(stages,['pack','unit','install'])
  assert(!existsSync(tested))
})

const commit = 'a'.repeat(40)
const query = ['api','repos/example/demo/commits/tags/'+tag,'--jq','.sha']

function stagedRelease(t) {
  const {config,run,stages,tested} = fixture(t)
  assert.deepEqual(verifyBundle(config,run),{tag,sha256})
  assert.deepEqual(stages,['pack','unit','install','compat'])
  assert.deepEqual(readdirSync(tested).sort(),[filename,filename+'.sha256'])
  assert.deepEqual(readFileSync(join(tested,filename)),bytes)
  assert.equal(readFileSync(join(tested,filename+'.sha256'),'utf8'),sha256+'  '+filename+'\n')

  // No credentials or real gh binary. Execute the actual workflow shell with local checksum tools.
  const bin = join(config.temp,'bin')
  mkdirSync(bin)
  for (const cmd of ['cmp','sha256sum']) symlinkSync('/usr/bin/'+cmd,join(bin,cmd))
  const mock = [
    'gh() {',
    '  printf "%s\\0" "$@" >&3',
    '  if [[ "$1" == api ]]; then echo "$TARGET"; return "$API_STATUS"; fi',
    '  [[ "$1" == release && "$2" == create ]]',
    '}',
    release.steps.at(-1).run
  ].join('\n')
  function simulate(target=commit,apiStatus=0) {
    // A separate descriptor records every argument even inside command substitution.
    const result = spawnSync('/usr/bin/bash',['-eo','pipefail','-c',mock],{
      cwd:tested,encoding:'utf8',stdio:['ignore','pipe','pipe','pipe'],env:{
        PATH:bin,COMMIT:commit,TARGET:target,TAG:tag,SHA256:sha256,API_STATUS:String(apiStatus),
        GITHUB_REPOSITORY:'example/demo',GITHUB_SERVER_URL:'https://example.invalid',GITHUB_REF:config.ref
      }
    })
    assert.ifError(result.error)
    return {status:result.status,args:result.output[3].split('\0').slice(0,-1)}
  }
  return {simulate,tested}
}

test('matching tag passes only the verified pair and commit-pinned source to gh',t=>{
  const {simulate} = stagedRelease(t)
  const {status,args} = simulate()
  assert.equal(status,0)
  const notes = args.pop()
  assert.deepEqual(args,[...query,'release','create',tag,filename,filename+'.sha256','--verify-tag',
    '--repo','example/demo','--title',tag,'--notes'])
  assert(notes.includes('[matching source](https://example.invalid/example/demo/tree/'+commit+')'))
  assert(notes.includes(sha256))
})

test('failed tag lookup stops before release even if stdout matches the commit',t=>{
  const {simulate} = stagedRelease(t)
  assert.deepEqual(simulate(commit,22),{status:22,args:query})
})

test('a missing or moved tag prevents release',t=>{
  const {simulate} = stagedRelease(t)
  for (const target of ['', 'b'.repeat(40)]) assert.deepEqual(simulate(target),{status:1,args:query})
})

test('changed package or checksum stops before any gh invocation',t=>{
  const {simulate,tested} = stagedRelease(t)
  writeFileSync(join(tested,filename),'changed')
  assert.deepEqual(simulate(),{status:1,args:[]})
  writeFileSync(join(tested,filename+'.sha256'),createHash('sha256').update('changed').digest('hex')+'  '+filename+'\n')
  assert.deepEqual(simulate(),{status:1,args:[]})
})
