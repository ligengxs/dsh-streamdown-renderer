import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {mkdir,mkdtemp,rm,writeFile,readdir} from 'node:fs/promises'
import {manager,compileAddon} from '../bundle/addons.js'
import {apply as register} from '../bundle/index.js'
import {validName} from '../bundle/catalog.js'
import {activate} from '../src/plugins.js'
import {callAction,requestHost} from './host-fixture.mjs'

await mkdir('.tmp',{recursive:true})
test('host registers an authenticated route and restricts changes to owners and scoped npm names',async t=>{
 let route
 register({inject(keys,fn){fn({effect:fn=>fn(),profileContext:{name:'test'},dshPath:(...parts)=>resolve('.tmp',...parts),
   webServer:{register:r=>{if (r.handler) route=r}}})}})
 assert.equal(route.auth,'required')
 assert.equal(route.path,'/api/local-streamdown/addons')
 const dir = await mkdtemp('.tmp/host-')
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const install = name=>compileAddon(name,process.cwd())
 const handler = manager(dir,install)
 const call = (action,name,kind)=>callAction(handler,action,name,{},kind)
 const name = '@streamdown/cjk'
 assert.equal((await call('install',name,'guest')).status,403)
 for (const bad of ['evil','@streamdown/..','@streamdown/a/b','@streamdown/a@latest','@streamdown/a&dir','https://test']) {
   assert.ok(!validName(bad))
   assert.equal((await call('install',bad)).status,400)
 }
 assert.equal((await call('enable',name)).status,400)
 const first = call('install',name)
 assert.equal((await call('install',name)).status,409)
 const result = await first
 assert.equal(result.status,200)
 assert.equal(result.data[0].name,name)
 assert.match(result.data[0].file,/^client\.addon-cjk_1\.0\.8_/)
 assert.deepEqual(await call('install',name),result)
 assert.deepEqual(await call(),result)
 assert.deepEqual((await call('uninstall',name)).data,[])
 assert.deepEqual(await readdir(dir),['addons-v1.json'])
 const fresh = await call('install',name)
 assert.notEqual(fresh.data[0].file,result.data[0].file)
 const old = await activate(fresh.data,[result.data[0].file])
 assert.deepEqual(old.active,[])
})
test('re-registering a host route retains progress and rejects duplicate installs',async t=>{
 const dir = await mkdtemp('.tmp/reload-')
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const gate = Promise.withResolvers()
 const first = manager(dir,()=>gate.promise)
 const fresh = (await import('../bundle/addons.js?replacement')).manager(resolve(dir),async()=>{throw Error('unexpected download')})
 const target = '@streamdown/cjk'
 const call = (handler,method)=>requestHost(handler,{
   'x-streamdown-action':'install','x-streamdown-package':target
 },'owner',method)
 const started = call(first,'POST')
 const peek = await call(fresh,'GET')
 const retry = await call(fresh,'POST')
 gate.resolve({file:'client.addon-cjk_1.0.8_'+'a'.repeat(32)+'.js',source:''})
 await started
 assert.equal(peek.headers.get('X-Streamdown-Package'),target)
 assert.equal(retry.status,409)
 assert.equal((await (await call(fresh,'GET')).json()).length,1)
})
test('version-like package names survive compilation, listing and removal',async t=>{
 const dir = await mkdtemp(resolve('.tmp/slug-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const name = '@streamdown/demo.1.2.3-beta'
 const pkg = dir+'/node_modules/'+name
 await mkdir(pkg,{recursive:true})
 await writeFile(pkg+'/package.json',JSON.stringify({name,version:'1.0.0'}))
 await writeFile(pkg+'/index.js','export const demo = {}')
 const handler = manager(dir,()=>compileAddon(name,dir))
 async function call(action) {
   const {status,data} = await callAction(handler,action,name)
   assert.equal(status,200)
   return data
 }
 const rows = await call('install')
 assert.equal(rows[0].name,name)
 assert.equal(rows[0].version,'1.0.0')
 assert.deepEqual(await call(),rows)
 assert.deepEqual(await call('uninstall'),[])
})
