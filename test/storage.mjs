import test from 'node:test'
import assert from 'node:assert/strict'
import fs,{chmod,copyFile,mkdir,mkdtemp,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises'
import {syncBuiltinESMExports} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {manager,compileAddon} from '../bundle/addons.js'
import {storage,wrapAddon} from '../bundle/storage.js'
import {isolatedHost,callAction} from './host-fixture.mjs'

const cjk = 'client.addon-cjk_1.0.8_'+'a'.repeat(32)+'.js'
const math = 'client.addon-math.1.1.0.'+'b'.repeat(32)+'.js'
const expected = [
  {name:'@streamdown/cjk',version:'1.0.8',file:cjk,enabled:true},
  {name:'@streamdown/math',version:'1.1.0',file:math,enabled:false}
]
const body = file=>wrapAddon(file,'module.exports = {}')
const guest = {principal:{kind:'guest'}}

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),'streamdown-'))
  const old = join(dir,'old')
  const next = join(dir,'next')
  const root = join(dir,'data','streamdown-renderer','web')
  const legacy = join(root,'legacy')
  await mkdir(old)
  await mkdir(next)
  for (const file of [cjk,math]) await writeFile(join(old,file),body(file))
  for (const path of [old,next]) await chmod(path,0o555)
  t.after(async()=>{
    for (const path of [old,next]) await chmod(path,0o755)
    await rm(dir,{recursive:true,force:true})
  })
  let enabled = [cjk]
  const switches = {read:()=>enabled,save:async ids=>{enabled=ids}}
  function mount(bundle=next,install) {
    const store = storage(root,bundle,switches)
    const handle = manager(root,install,switches,store)
    return {store,call:async(action,row=expected[0],selection='',expectedStatus=200)=>{
      const {status,data} = await callAction(handle,action,row.name,{
        'x-streamdown-file':row.file,'x-streamdown-selection':selection
      })
      assert.equal(status,expectedStatus,String(data))
      return data
    }}
  }
  async function stage() {
    await mkdir(legacy,{recursive:true})
    for (const file of [cjk,math]) await copyFile(join(old,file),join(legacy,file))
  }
  return {dir,old,next,root,legacy,switches,mount,stage}
}

test('in-place migration preserves both formats across remount and package directory changes',async t=>{
  const {old,mount,switches}=await fixture(t)
  assert.deepEqual(await mount(old).call(),expected)
  assert.deepEqual(await mount(old).call(),expected)
  assert.deepEqual(await mount().call(),expected)
  for (const file of [cjk,math]) assert.equal(await readFile(join(old,file),'utf8'),body(file))
  assert.deepEqual(switches.read(),[cjk])
  await mount().call('disable')
  assert.deepEqual(switches.read(),[])
  assert.ok((await mount(old).call()).every(r=>!r.enabled))
  await mount().call('uninstall')
  assert.deepEqual(await mount(old).call(),[expected[1]])
})

test('staged copies added after launch are recovered on remount and never revived after removal',async t=>{
  const {root,stage,mount,switches}=await fixture(t)
  const first=mount()
  assert.deepEqual(await first.call(),[])
  assert.deepEqual(switches.read(),[cjk])
  await stage()
  assert.deepEqual(await first.call(),[])
  assert.deepEqual(await mount().call(),expected)
  await mount().call('uninstall')
  assert.deepEqual(switches.read(),[])
  assert.deepEqual(await mount().call(),[expected[1]])
  assert.equal(await mount().store.module(cjk),undefined)
  assert.ok(!(await readdir(root)).includes(cjk))
})

test('pre-staged files migrate once per profile even on concurrent reads',async t=>{
  const {dir,old,root,stage,mount}=await fixture(t)
  await stage()
  const calls = [mount(),mount(old)].map(session=>session.call())
  assert.deepEqual(await Promise.all(calls),[expected,expected])
  assert.deepEqual(await mount().call(),expected)
  assert.deepEqual(await readdir(root).then(files=>files.sort()),['addons-v1.json',cjk,math,'legacy'])
  assert.deepEqual(await storage(join(dir,'data','streamdown-renderer','second')).list(),[])
})

test('list and module requests share one migration per mount',async t=>{
  const {old,root}=await fixture(t)
  let scans=0
  const store=storage(root,old,{read(){scans++;return []}})
  const [rows,source]=await Promise.all([store.list(),store.module(cjk)])
  assert.equal(rows.length,2)
  assert.equal(source.toString(),body(cjk))
  assert.equal(scans,1)
})

test('a failed write does not cancel the next queued write on another mount',async t=>{
  const {root}=await fixture(t)
  const first=storage(root)
  const next=storage(root)
  const name=expected[0].name
  await first.install(name,{file:cjk,source:body(cjk)})
  await first.remove(await first.list())
  const stale=first.install(name,{file:cjk,source:body(cjk)})
  const fresh=next.install(name,{file:replacement,source:body(replacement)})
  await Promise.all([assert.rejects(stale,/invalid/),fresh])
  assert.deepEqual((await first.list()).map(row=>row.file),[replacement])
})

test('interruption between copies never publishes a partial inventory and permits restart',async t=>{
  const {root,stage,mount,switches}=await fixture(t)
  await stage()
  const obstacle = join(root,math)
  await mkdir(obstacle)
  const session=mount()
  await assert.rejects(session.store.list())
  assert.equal(await readFile(join(root,cjk),'utf8'),body(cjk))
  assert.deepEqual(switches.read(),[cjk])
  assert.deepEqual(await storage(root).list(),[])
  assert.equal(await storage(root).module(cjk),undefined)
  await rm(obstacle,{recursive:true})
  assert.deepEqual(await session.call(),expected)
  assert.deepEqual(await mount().call(),expected)
})

test('read-only package supports install, load, enable, disable and removal without adopting stale IDs',async t=>{
  const {next,mount,switches}=await fixture(t)
  const session=mount(next,name=>compileAddon(name,process.cwd()))
  const [row]=await session.call('install')
  assert.notEqual(row.file,cjk)
  assert.equal(row.enabled,false)
  assert.match((await session.store.module(row.file)).toString(),/window\.__ModuleLoader__\.load/)
  assert.equal((await session.call('enable',row))[0].enabled,true)
  assert.equal((await mount().call('disable',row))[0].enabled,false)
  assert.deepEqual(switches.read(),[])
  assert.deepEqual(await session.call('uninstall',row),[])
  assert.equal(await mount().store.module(row.file),undefined)
  assert.deepEqual(await readdir(next),[])
})

test('ignore symlinked legacy directory, symlinked files, malformed and unregistered scripts',async t=>{
  const {old,root,legacy,mount}=await fixture(t)
  await mkdir(root,{recursive:true})
  await symlink(old,legacy,'junction')
  assert.deepEqual(await mount().call(),[])
  await rm(legacy)
  await mkdir(legacy)
  await symlink(join(old,cjk),join(legacy,cjk))
  await writeFile(join(legacy,math),'alert(1)')
  await writeFile(join(root,cjk),body(cjk))
  assert.deepEqual(await mount().call(),[])
  assert.equal(await mount().store.module(cjk),undefined)
})

test('only authenticated peers get registered, intact scripts, other package resources stay with DSH',async t=>{
  const {dir,root,old,stage}=await fixture(t)
  await stage()
  const {host:{Config,apply}}=await isolatedHost(t)
  const routes=[]
  apply({inject(keys,fn){fn({effect:effect=>effect(),profileContext:{name:'web'},
    dshPath:(...parts)=>join(dir,...parts),webServer:{register:r=>routes.push(r)},
    get:key=>key==='clientModules'?{fetchBundle:async()=>new Response('DSH')}:undefined
  })}},Config({enabled:[cjk]}))
  const route=routes.find(r=>r.kind==='prefix')
  assert.equal(route.path,'/plugins/@local/dsh-streamdown-renderer')
  const url=file=>new URL('https://example.test'+route.path+'/'+file+'?rev=123')
  const get=(file,peer=guest)=>route.resource(new Request(url(file)),peer)
  assert.equal(route.auth({url:url(cjk)}),'required')
  assert.equal(route.auth({url:url('client.js')}),'anonymous')
  assert.equal(await (await get('client.js')).text(),'DSH')
  assert.equal((await get(cjk,null)).status,403)
  const response=await get(cjk)
  assert.match(response.headers.get('content-type'),/^text\/javascript/)
  assert.match(response.headers.get('cache-control'),/no-store/)
  assert.equal(await response.text(),body(cjk))
  const unknown=cjk.replace('a'.repeat(32),'e'.repeat(32))
  await writeFile(join(root,unknown),body(unknown))
  for (const file of [unknown,cjk+'.map','client.addon-%2Fsecret','client.addon-foo/secret'])
    assert.equal((await get(file)).status,404)
  await writeFile(join(root,cjk),'changed')
  assert.equal((await get(cjk)).status,404)
  await rm(join(root,cjk))
  await symlink(join(old,cjk),join(root,cjk))
  assert.equal((await get(cjk)).status,404)
})

const replacement=cjk.replace('a'.repeat(32),'d'.repeat(32))
const reinstalled=cjk.replace('a'.repeat(32),'e'.repeat(32))
const unrelated=math.replace('math.','other.')
const install=file=>async()=>({file,source:body(file)})

for (const action of ['disable','uninstall']) {
  test(action+' drops only the same package selection across restore and rollback',async t=>{
    const {next,old,mount,switches,stage}=await fixture(t)
    await switches.save([cjk,unrelated])
    const [row]=await mount(next,install(replacement)).call('install')
    assert.equal(row.enabled,false)
    if (action==='disable') {
      await mount().call('enable',row)
      assert.deepEqual(switches.read(),[unrelated,replacement])
    }
    await mount().call(action,row)
    assert.deepEqual(switches.read(),[unrelated])
    await stage()
    for (const host of [mount(),mount(old)]) {
      const rows=await host.call()
      assert.deepEqual(rows.filter(r=>r.name===row.name),action==='disable'?[row]:[])
      assert.ok(rows.every(r=>!r.enabled))
    }
    // 0.6.0 reads exact file IDs from config, including files absent during the switch.
    assert.equal(switches.read().includes(cjk),false)
    assert.equal(await readFile(join(old,cjk),'utf8'),body(cjk))
    if (action==='uninstall') {
      const rows=await mount(next,install(reinstalled)).call('install')
      assert.deepEqual(rows.filter(r=>r.name===row.name),[{...row,file:reinstalled}])
      assert.deepEqual(await mount(old).call(),rows)
    }
  })
}

test('a remount migrating the same package during download wins at commit',async t=>{
  const {next,mount,stage,root}=await fixture(t)
  const started=Promise.withResolvers()
  const finish=Promise.withResolvers()
  const request=mount(next,async()=>{
    started.resolve()
    return finish.promise
  }).call('install')
  await started.promise
  try {
    await stage()
    assert.deepEqual(await mount().call(),expected)
  } finally {finish.resolve(await install(replacement)())}
  assert.deepEqual(await request,expected)
  assert.deepEqual(await mount().call(),expected)
  assert.ok(!(await readdir(root)).includes(replacement))
})

test('remount restores missing and corrupt artifacts only from an identical regular copy',async t=>{
  const {old,root,legacy,mount,stage}=await fixture(t)
  await stage()
  const session=mount()
  assert.deepEqual(await session.call(),expected)
  await rm(join(root,cjk))
  await writeFile(join(root,math),'corrupt')
  await writeFile(join(legacy,cjk),wrapAddon(cjk,'different'))
  await rm(join(legacy,math))
  await symlink(join(old,math),join(legacy,math))
  const broken=mount()
  assert.deepEqual(await broken.call(),expected.map(row=>({...row,unavailable:true})))
  for (const file of [cjk,math]) assert.equal(await broken.store.module(file),undefined)
  await rm(join(legacy,math))
  await stage()
  const recovered=mount()
  assert.deepEqual(await recovered.call(),expected)
  for (const file of [cjk,math]) assert.equal((await recovered.store.module(file)).toString(),body(file))
  await recovered.call('uninstall')
  assert.deepEqual(await mount(old).call(),[expected[1]])
})

test('an unrecoverable artifact remains removable and a new install starts disabled',async t=>{
  const {root,old,mount,next}=await fixture(t)
  await mount(old).call()
  await rm(join(root,cjk))
  const broken=mount()
  const [row]=await broken.call()
  assert.equal(row.unavailable,true)
  assert.equal(await broken.call('enable',row,'',409),'loadFailed')
  assert.equal((await broken.call('disable',row))[0].enabled,false)
  assert.equal(await broken.call('enable',row,'',409),'loadFailed')
  assert.deepEqual(await broken.call('uninstall',row),[expected[1]])
  const [fresh]=await mount(next,install(replacement)).call('install')
  assert.deepEqual(fresh,{...expected[0],file:replacement,enabled:false})
})

test('tampering invalidates a previously verified list, and a symlink target cannot be repaired through',async t=>{
  const {root,old,mount}=await fixture(t)
  const session=mount(old)
  assert.deepEqual(await session.call(),expected)
  await writeFile(join(root,cjk),'tampered')
  assert.equal((await session.call())[0].unavailable,true)
  assert.equal(await session.store.module(cjk),undefined)
  await rm(join(root,cjk))
  await symlink(join(old,cjk),join(root,cjk))
  const remount=mount(old)
  assert.equal((await remount.call())[0].unavailable,true)
  assert.equal(await remount.store.module(cjk),undefined)
  assert.equal(await readFile(join(old,cjk),'utf8'),body(cjk))
})

function failReads(t,paths,code) {
  const original=fs.readFile
  const denied=[]
  const mock=t.mock.method(fs,'readFile',async(path,...args)=>{
    if (!paths.includes(path)) return original(path,...args)
    denied.push(path)
    throw Object.assign(Error(code),{code})
  })
  syncBuiltinESMExports()
  t.after(()=>{
    mock.mock.restore()
    syncBuiltinESMExports()
  })
  return denied
}

for (const all of [false,true]) {
  test(all?'unreadable copies leave only the missing addon unavailable':'repair skips an unreadable first copy',async t=>{
    const {old,legacy,root,mount,stage}=await fixture(t)
    await stage()
    assert.deepEqual(await mount().call(),expected)
    await rm(join(root,cjk))
    const index=join(root,'addons-v1.json')
    const before=await readFile(index,'utf8')
    const paths=[join(legacy,cjk)]
    if (all) paths.push(join(old,cjk))
    const denied=failReads(t,paths,'EACCES')
    const host=mount(old)
    const rows=await host.call()
    assert.deepEqual(denied,paths)
    assert.equal(await readFile(index,'utf8'),before)
    assert.equal((await host.store.module(math)).toString(),body(math))
    if (!all) {
      assert.deepEqual(rows,expected)
      assert.equal((await host.store.module(cjk)).toString(),body(cjk))
      return
    }
    assert.deepEqual(rows,[{...expected[0],unavailable:true},expected[1]])
    assert.equal(await host.store.module(cjk),undefined)
    assert.equal((await host.call('disable'))[0].enabled,false)
    assert.deepEqual(await host.call('uninstall'),[expected[1]])
    assert.deepEqual(await mount(old).call(),[expected[1]])
  })
}

test('initial migration still rejects unreadable sources without publishing a partial inventory',async t=>{
  const {legacy,root,mount,stage}=await fixture(t)
  await stage()
  failReads(t,[join(legacy,math)],'EACCES')
  await assert.rejects(mount().store.list(),{code:'EACCES'})
  assert.deepEqual(await storage(root).list(),[])
})

test('unexpected repair errors propagate',async t=>{
  const {old,root,mount}=await fixture(t)
  await mount(old).call()
  await rm(join(root,cjk))
  failReads(t,[join(old,cjk)],'EIO')
  await assert.rejects(mount(old).store.list(),{code:'EIO'})
})

test('uninstall preserves a nonempty directory in place of an artifact',async t=>{
  const {old,root,mount,switches}=await fixture(t)
  await mount(old).call()
  const path=join(root,cjk)
  await rm(path)
  await mkdir(path)
  await writeFile(join(path,'keep'),'untouched')
  const session=mount(old)
  assert.equal((await session.call())[0].unavailable,true)
  assert.deepEqual(await session.call('uninstall'),[expected[1]])
  assert.deepEqual(switches.read(),[])
  assert.deepEqual(await mount(old).call(),[expected[1]])
  assert.equal(await readFile(join(path,'keep'),'utf8'),'untouched')
})
