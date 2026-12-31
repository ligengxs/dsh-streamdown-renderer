import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {mkdtemp,rm,writeFile,readdir} from 'node:fs/promises'
import {createElement,memo,forwardRef} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {decodeList} from '../src/addon-api.js'
import {activate,withTimeout} from '../src/plugins.js'
import {manager} from '../bundle/addons.js'
import {versions} from '../bundle/catalog.js'
import {storage,wrapAddon} from '../bundle/storage.js'
import {isolatedHost,requestHost} from './host-fixture.mjs'
import {client,clientState,setupClient,Options,options,render,messages,locales,text} from './client-fixture.mjs'

const rows = client.recommended.map(name=>({name,version:'1.0.0',file:name+'.js'}))
function inventory(list) {
 const enabled = new Set()
 return async (action,name,file,selected)=>{
   const rows = list()
   if (action==='enable') {
     const current = rows.filter(row=>enabled.has(row.file)).map(row=>row.file)
     if (current.join()!==selected.join()) throw Error('stale')
     enabled.add(file)
   }
   if (action==='disable') enabled.delete(file)
   return {rows:rows.map(row=>({...row,enabled:enabled.has(row.file)}))}
 }
}
const source = {request:inventory(()=>rows),load:row=>import(row.name)}
const toggle = id=>client.change('toggle','@streamdown/'+id,source)
function assertExtensionRows(html,names,installed=[]) {
 const items = [...html.matchAll(/<li>(.*?)<\/li>/gs)].map(match=>match[1])
 assert.equal(items.length,names.length)
 for (const [i,pkg] of names.entries()) {
   const item = items[i]
   const present = installed.includes(pkg)
   assert.equal(item.split('<button')[0].replace(/<[^>]+>/g,'').trim(),pkg)
   assert.equal(item.match(/<button /g).length,2)
   assert.ok(item.includes('aria-label="'+(present?'卸载':'安装')+' '+pkg+'"'))
   const toggle = item.match(/<button [^>]*role="switch"[^>]*>/)?.[0]
   assert.ok(toggle?.includes('aria-label="启用 '+pkg+'"'))
   assert.equal(toggle.includes('disabled=""'),!present)
 }
}
test('code stays fourth before installation, while installed and after removal',async()=>{
 assert.deepEqual(client.recommended,['@streamdown/cjk','@streamdown/math','@streamdown/mermaid','@streamdown/code'])
 const name = '@streamdown/code'
 assert.equal(versions.get(name),'2.0.2')
 let installed = []
 const code = {type:'code-highlighter',highlight(){},supportsLanguage(){},getThemes(){}}
 const api = {request:inventory(()=>installed),load:async()=>({code})}
 await client.change(undefined,undefined,api)
 const html = options()
 assertExtensionRows(html,client.recommended)
 assert.doesNotMatch(html,/aria-checked="true"/)
 assert.doesNotMatch(html,/<form|<details|aria-label="卸载/)
 assert.match(html,/aria-expanded="false"[^>]*>[^]*?添加扩展/)
 assert.deepEqual(client.inject,['slots','locale'])
 installed = [{name,file:'code.js',version:versions.get(name)}]
 await client.change('install',name,api)
 assertExtensionRows(options(),client.recommended,[name])
 assert.equal(options().match(/role="switch"/g).length,4)
 assert.match(options(),/title="@streamdown\/code · v2\.0\.2"/)
 assert.match(options(),/aria-label="卸载 @streamdown\/code"/)
 assert.match(options(),/aria-checked="false" aria-label="启用 @streamdown\/code"/)
 assert.doesNotMatch(options(),/aria-checked="true"/)
 assert.equal(clientState(client).rendering.plugins.code,undefined)
 await client.change('toggle',name,api)
 assert.match(options(),/aria-checked="true" aria-label="启用 @streamdown\/code"/)
 assert.equal(clientState(client).rendering.plugins.code,code)
 await client.change('toggle',name,api)
 assert.match(options(),/卸载 @streamdown\/code/)
 assert.doesNotMatch(options(),/aria-checked="true"/)
 assert.equal(clientState(client).rendering.plugins.code,undefined)
 assert.match(render([text('~~~js\nconst a = 1\n~~~')]),/<span class="hljs-keyword">const<\/span>/)
 installed = []
 await client.change('uninstall',name,api)
 assertExtensionRows(options(),client.recommended)
 assert.equal(options().match(/role="switch" aria-checked="false" disabled=""/g).length,4)
})
test('code cannot replace an enabled custom highlighter',async()=>{
 const custom = '@streamdown/custom-code'
 const installed = [{name:'@streamdown/code',file:'code.js'},{name:custom,file:'custom.js'}]
 const api = {request:inventory(()=>installed),load:async()=>({
   code:{type:'code-highlighter',highlight(){},supportsLanguage(){},getThemes(){}}
 })}
 await client.change('install',custom,api)
 assertExtensionRows(options(),[...client.recommended,custom],installed.map(row=>row.name))
 assert.ok(await client.change('toggle',custom,api))
 assert.equal(await client.change('toggle','@streamdown/code',api),false)
 assert.equal(clientState(client).error,'conflict')
 assert.deepEqual(clientState(client).rendering.active,['custom.js'])
 assert.ok(await client.change('toggle',custom,api))
 installed.pop()
 await client.change('uninstall',custom,api)
 assertExtensionRows(options(),client.recommended,['@streamdown/code'])
})
test('recommended and custom extensions keep their names, order and actions in a mixed list',async()=>{
 const longName = '@streamdown/'+'a'.repeat(80)
 const installed = [longName,'@streamdown/math','@streamdown/code','@streamdown/extra']
 const rows = installed.map(name=>({name,file:name+'.js'}))
 await client.change('refresh',undefined,{request:async()=>({rows})})
 assertExtensionRows(options(),[...client.recommended,longName,'@streamdown/extra'],installed)
 await client.change('refresh',undefined,{request:async()=>({rows:[]})})
})
test('a fresh panel keeps the pending custom row without its input value',async()=>{
 const name = '@streamdown/extra'
 const job = Promise.withResolvers()
 const api = {request:()=>job.promise}
 const pending = client.change('install',name,api)
 assert.equal(await client.change(undefined,undefined,api),false)
 for (let i=0;i<2;i++) {
   const panel = options()
   assert.match(panel,/<progress aria-label="安装中… @streamdown\/extra"/)
   assert.equal(panel.match(/<li>/g).length,5)
 }
 job.resolve({rows:[{name,file:'extra.js',version:'1.0.0'}]})
 await pending
 assert.match(options(),/卸载 @streamdown\/extra/)
 assert.doesNotMatch(options(),/安装中/)
})
test('a returning client recovers progress from the host until completion',async t=>{
 const directory = await mkdtemp('.tmp/return-')
 t.after(()=>rm(directory,{recursive:true,force:true}))
 const job = Promise.withResolvers()
 const handler = manager(directory,()=>job.promise)
 const name = '@streamdown/math'
 const call = async method=>decodeList(await requestHost(handler,{
   'x-streamdown-action':'install','x-streamdown-package':name
 },'owner',method))
 const api = {request:()=>call('GET')}
 const install = call('POST')
 await client.change(undefined,undefined,api)
 assert.match(options(),/安装中… @streamdown\/math/)
 assert.equal(options().match(/<li>/g).length,4)
 await client.change(undefined,undefined,api)
 assert.match(options(),/安装中… @streamdown\/math/)
 await client.change(undefined,undefined,{request:async()=>{throw Error('network')}})
 assert.match(options(),/连接中断，正在重试/)
 assert.match(options(),/安装中… @streamdown\/math/)
 assert.equal(await client.change('install','@streamdown/cjk',api),false)
 await client.change(undefined,undefined,api)
 assert.doesNotMatch(options(),/连接中断/)
 job.resolve({file:'client.addon-math.1.1.0.'+'a'.repeat(32)+'.js',source:''})
 await install
 await client.change(undefined,undefined,api)
 assert.match(options(),/卸载 @streamdown\/math/)
 assert.doesNotMatch(options(),/安装中/)
})
test('a failed installation after reload releases the controls and reports failure',async()=>{
 const remote = {pending:'install',target:'@streamdown/extra'}
 const api = {request:async()=>({rows:[],remote})}
 await client.change(undefined,undefined,api)
 assert.match(options(),/安装中… @streamdown\/extra/)
 await client.change(undefined,undefined,{request:async()=>({rows:[]})})
 const panel = options()
 assert.match(panel,/未确认安装结果/)
 assert.doesNotMatch(panel,/安装中/)
 assert.match(panel,/aria-busy="false"/)
 assertExtensionRows(panel,client.recommended)
})
test('polling backs off to manual refresh after repeated connection failures',async()=>{
 const remote = {pending:'install',target:'@streamdown/code'}
 await client.change(undefined,undefined,{request:async()=>({rows:[],remote})})
 const offline = {request:async()=>{throw Error('network')}}
 for (let i=0;i<4;i++) await client.change(undefined,undefined,offline)
 assert.match(options(),/无法获取扩展列表/)
 assert.doesNotMatch(options(),/安装中…/)
 await client.change('refresh',undefined,{request:async()=>({rows:[]})})
 assert.match(options(),/未确认安装结果/)
 await client.change('refresh',undefined,{request:async()=>({rows:[]})})
})
test('a second tab starting another job cannot hide the first failure',async()=>{
 const poll = (target,rows=[])=>client.change(undefined,undefined,{
   request:async()=>({rows,remote:target && {pending:'install',target}})
 })
 await poll('@streamdown/first')
 await poll('@streamdown/next')
 assert.match(options(),/安装中… @streamdown\/next/)
 assert.match(options(),/@streamdown\/first · 未确认安装结果/)
 await poll(null,[{name:'@streamdown/next',file:'next.js'}])
 assert.match(options(),/@streamdown\/first · 未确认安装结果/)
 await client.change('refresh',undefined,source)
 assert.doesNotMatch(options(),/未确认安装结果/)
})
test('a pending recovery is not a successful submit and consecutive failures remain visible',async()=>{
 const poll = target=>({request:async()=>({rows:[],remote:target && {pending:'install',target}})})
 const name = '@streamdown/one'
 assert.equal(await client.change('install',name,poll(name)),false)
 assert.match(options(),/安装中… @streamdown\/one/)
 await client.change(undefined,undefined,poll('@streamdown/two'))
 await client.change(undefined,undefined,poll())
 assert.match(options(),/@streamdown\/one · 未确认安装结果/)
 assert.match(options(),/@streamdown\/two · 未确认安装结果/)
 await client.change('refresh',undefined,poll())
 assert.doesNotMatch(options(),/未确认安装结果/)
})
test('host progress is visible while restoring an extension enabled elsewhere',{timeout:5000},async()=>{
 await client.change('refresh',undefined,source)
 const gate = Promise.withResolvers()
 const start = Promise.withResolvers()
 const remote = {pending:'install',target:'@streamdown/slow'}
 const api = {request:async()=>({rows:[{...rows[0],enabled:true}],remote}),load:async row=>{
   start.resolve()
   await gate.promise
   return import(row.name)
 }}
 const reading = client.change(undefined,undefined,api)
 await start.promise
 const panel = options()
 gate.resolve()
 await reading
 await client.change(undefined,undefined,source)
 await client.change('refresh',undefined,source)
 assert.match(panel,/安装中… @streamdown\/slow/)
 assert.match(panel,/aria-busy="true"/)
})
test('local failures persist by package until explicit refresh',async t=>{
 setupClient(t)
 await client.change('refresh',undefined,source)
 const missing = {request:async()=>{throw Error('notFound')}}
 for (const pkg of ['one','two','one']) await client.change('install','@streamdown/'+pkg,missing)
 const retries = new Map()
 function collect(node) {
   if (Array.isArray(node)) return node.forEach(collect)
   if (!node?.props) return
   if (node.type==='button' && node.props.children===messages.retry) {
     assert.equal(node.props.disabled,false)
     retries.set(node.props['aria-label'],node.props.onClick)
   }
   collect(node.props.children)
 }
 for (let i=0;i<2;i++) {
   retries.clear()
   const panel = renderToStaticMarkup(createElement(()=>{
     const tree = Options({t:key=>messages[key]})
     collect(tree)
     return tree
   }))
   assert.match(messages.notFound,/当前源找不到包.*重试/)
   assert.equal(panel.split(messages.notFound).length-1,2)
   assert.equal(panel.match(/aria-label="重试安装 /g)?.length,2)
   for (const pkg of ['@streamdown/one','@streamdown/two']) {
     assert.ok(panel.includes(pkg+' · '+messages.notFound))
     assert.ok(retries.has('重试安装 '+pkg))
   }
   await client.change(undefined,undefined,source)
 }
 const calls = []
 t.mock.method(globalThis,'fetch',async (url,{headers})=>{
   calls.push([headers['X-Streamdown-Action'],headers['X-Streamdown-Package']])
   return new Response('"notFound"',{status:500})
 })
 await retries.get('重试安装 @streamdown/two')()
 assert.deepEqual(calls,[['install','@streamdown/two']])
 assert.equal(options().split(messages.notFound).length-1,2)
 await client.change('refresh',undefined,source)
 assert.ok(!options().includes(messages.notFound))
 assert.doesNotMatch(options(),/重试安装|role="alert"/)
})
test('refresh after an access interruption reconciles the pending installation',async()=>{
 const remote = {pending:'install',target:'@streamdown/waiting'}
 for (const message of ['signIn','forbidden','noRoute']) {
   await client.change(undefined,undefined,{request:async()=>({rows:[],remote})})
   await client.change(undefined,undefined,{request:async()=>{throw Error(message)}})
   await client.change('refresh',undefined,{request:async()=>({rows:[]})})
   assert.match(options(),/@streamdown\/waiting · 未确认安装结果/)
   await client.change('refresh',undefined,source)
   assert.doesNotMatch(options(),/未确认安装结果/)
 }
})
test('a manual refresh reports progress and cannot be superseded by another click',async()=>{
 await client.change(undefined,undefined,source)
 await client.change(undefined,undefined,{request:async()=>{throw Error('offline')}})
 const gate = Promise.withResolvers()
 const first = client.change('refresh',undefined,{request:()=>gate.promise})
 const panel = options()
 const second = await client.change('refresh',undefined,source)
 gate.resolve({rows})
 await first
 assert.equal(second,false)
 assert.match(panel,/aria-busy="true"/)
 assert.match(panel,/disabled="">刷新中…/)
 assert.doesNotMatch(options(),/无法获取扩展列表/)
})
test('host errors remain distinct from package lookup errors',async()=>{
 for (const [status,message] of [[401,'signIn'],[403,'forbidden'],[404,'noRoute']])
   await assert.rejects(decodeList(new Response('plain text',{status})),{message})
 await assert.rejects(decodeList(new Response('"notFound"',{status:500})),{message:'notFound'})
})
test('a failed POST remains visible on return until explicitly refreshed',async()=>{
 const api = {request:async action=>{
   if (action) throw Error('notFound')
   return {rows:[]}
 }}
 await client.change('install','@streamdown/missing',api)
 await client.change(undefined,undefined,api)
 assert.match(options(),/@streamdown\/missing · 当前源找不到包或所需版本。请核对包名或更换源后重试。/)
 assert.match(options(),/aria-label="重试安装 @streamdown\/missing"/)
 assert.match(options(locales.en),/@streamdown\/missing · Package or version missing from this registry\..*retry\./)
 assert.match(options(locales.en),/aria-label="Retry install @streamdown\/missing"/)
 await client.change('refresh',undefined,api)
 for (const labels of [messages,locales.en]) {
   const panel = options(labels)
   assert.ok(!panel.includes(labels.notFound))
   assert.ok(!panel.includes(labels.retry+' @streamdown/missing'))
   assert.doesNotMatch(panel,/role="alert"/)
 }
})
test('clients use the host after reload without touching browser storage',async t=>{
 let reads = 0
 for (const key of ['localStorage','sessionStorage']) {
   const old = Object.getOwnPropertyDescriptor(globalThis,key)
   Object.defineProperty(globalThis,key,{configurable:true,get(){reads++;throw Error('storage unavailable')}})
   t.after(()=>{if(old) Object.defineProperty(globalThis,key,old);else delete globalThis[key]})
 }
 const before = await import('../src/addons.js?before')
 const after = await import('../src/addons.js?after')
 const target = '@streamdown/code'
 const job = Promise.withResolvers()
 const started = before.change('install',target,{request:()=>job.promise})
 const result = {rows:[{name:target,file:'x.js',enabled:false}]}
 await after.change(undefined,undefined,{request:async()=>({rows:[],remote:{pending:'install',target}})})
 assert.equal(clientState(after).pending,'install')
 job.resolve(result)
 await started
 await after.change(undefined,undefined,{request:async()=>result})
 assert.equal(clientState(after).rows[0].name,target)
 await after.change('refresh',undefined,source)
 await after.change('toggle',rows[0].name,source)
 await before.change(undefined,undefined,source)
 assert.deepEqual(clientState(before).rendering.active,[rows[0].file])
 await before.change('toggle',rows[0].name,source)
 assert.equal(reads,0)
})
test('rapid focus checks do not shorten the confirmation window after a dropped POST',async t=>{
 t.mock.timers.enable({apis:['Date'],now:10000})
 const empty = {request:async()=>({rows:[]})}
 await client.change('install','@streamdown/unconfirmed',empty)
 assert.match(options(),/安装中… @streamdown\/unconfirmed/)
 let previous
 function capture() {
   const {remote} = client.useAddons()
   assert.ok(remote && remote!==previous)
   previous = remote
   return null
 }
 for (let i=0;i<5;i++) {
   await client.change(undefined,undefined,empty)
   renderToStaticMarkup(createElement(capture))
 }
 assert.match(options(),/安装中… @streamdown\/unconfirmed/)
 t.mock.timers.tick(3001)
 await client.change(undefined,undefined,empty)
 assert.match(options(),/@streamdown\/unconfirmed · 未确认安装结果/)
 await client.change('refresh',undefined,empty)
})
async function remountFixture(t,key) {
 const app = await import('../src/addons.js?remount-'+key)
 const view = setupClient(t)
 t.mock.timers.enable({apis:['Date'],now:10000})
 const target = '@streamdown/sample'
 const installed = [{name:target,file:'sample.js'}]
 const post = Promise.withResolvers()
 let inventory
 t.mock.method(globalThis,'fetch',async (url,{method})=>method==='POST' ? post.promise : inventory())
 async function mount(rows,pending,gate) {
   const headers = {'X-Streamdown-Access':'write'}
   if (pending) Object.assign(headers,{'X-Streamdown-Action':pending,'X-Streamdown-Package':target})
   inventory = async ()=>{
     if (gate) await gate
     return Response.json(rows,{headers})
   }
   view.stop = app.watchFeatures({subscribe(){return ()=>{}}})
   await new Promise(done=>setImmediate(done))
 }
 return {app,view,mount,target,installed,post,state:()=>clientState(app)}
}
for (const pending of ['install','uninstall']) {
 test('remount reconciles host '+pending+' against the new inventory',async t=>{
   const {view,mount,target,installed,state} = await remountFixture(t,'host-'+pending)
   const [before,after] = pending==='install' ? [[],installed] : [installed,[]]
   for (const success of [true,false]) {
     await mount(before,pending)
     assert.equal(state().pending,pending)
     view.stop()
     t.mock.timers.tick(4000)
     await mount(success?after:before)
     const error = success ? '' : pending+'Unconfirmed'
     assert.equal(state().pending,'')
     assert.equal(state().error,error)
     assert.deepEqual(state().issues,success ? [] : [{pending,target,error}])
     view.stop()
     view.stop = undefined
   }
 })
 for (const success of [true,false]) {
   test('remount during stale toggle reconciles '+pending+' '+(success?'success':'failure'),{timeout:5000},async t=>{
     const {app,view,mount,target,installed,state} = await remountFixture(t,'toggle-'+pending+'-'+success)
     const [before,after] = pending==='install' ? [[],installed] : [installed,[]]
     const a = {name:'@streamdown/mermaid',file:'a.js',enabled:true}
     const b = {name:'@streamdown/cjk',file:'b.js',enabled:true}
     await mount([a,...before])
     const started = Promise.withResolvers()
     const gate = Promise.withResolvers()
     const calls = []
     const toggle = app.change('toggle',a.name,{
       async request(action) {
         calls.push(action)
         if (action) throw Error('stale')
         return {rows:[a,b,...before],remote:{pending,target}}
       },
       load(row) {started.resolve(row.file);return gate.promise}
     })
     const loading = await started.promise
     const busy = state()
     view.stop()
     t.mock.timers.tick(4000)
     await mount(success?after:before)
     const settled = state()
     gate.resolve({type:'cjk',remarkPlugins:[]})
     assert.equal(await toggle,false)
     assert.deepEqual(calls,['disable',undefined])
     assert.equal(loading,b.file)
     assert.equal(busy.pending,'toggle')
     assert.equal(busy.remote,null)
     assert.equal(state(),settled)
     const error = success ? '' : pending+'Unconfirmed'
     assert.equal(settled.error,error)
     assert.deepEqual(settled.issues,success ? [] : [{pending,target,error}])
   })
 }
 test('remount preserves the original '+pending+' deadline and ignores late POST results',async t=>{
   const {app,view,mount,target,installed,post,state} = await remountFixture(t,'post-'+pending)
   const [before,after] = pending==='install' ? [[],installed] : [installed,[]]
   await mount(before)
   const result = app.change(pending,target)
   view.stop()
   t.mock.timers.tick(2500)
   await mount(before)
   assert.equal(state().pending,pending)
   assert.equal(await app.change('refresh'),false)
   t.mock.timers.tick(501)
   await app.change()
   const settled = state()
   assert.equal(settled.error,pending+'Unconfirmed')
   assert.deepEqual(settled.issues,[{pending,target,error:settled.error}])
   post.resolve(Response.json(after))
   assert.equal(await result,false)
   assert.equal(state(),settled)
 })
}
test('remount after a long absence reconciles an unanswered POST on the first GET',async t=>{
 const {app,view,mount,target,installed,post,state} = await remountFixture(t,'expired')
 await mount([])
 const result = app.change('install',target)
 view.stop()
 t.mock.timers.tick(4000)
 document.baseURI = 'https://example.test/chat?tab=2'
 await mount([])
 assert.equal(state().error,'installUnconfirmed')
 view.stop()
 await mount(installed)
 assert.equal(state().error,'')
 assert.deepEqual(state().issues,[])
 post.resolve(Response.json([]))
 assert.equal(await result,false)
 assert.deepEqual(state().rows,installed)
})
test('remount follows host progress even inside the local confirmation window',async t=>{
 const {app,view,mount,target,state} = await remountFixture(t,'takeover')
 await mount([])
 await app.change('install',target,{request:async()=>({rows:[]})})
 view.stop()
 await mount([],'install')
 assert.equal(state().pending,'install')
 view.stop()
 await mount([])
 assert.equal(state().error,'installUnconfirmed')
})
test('remount does not carry a job to another API base',async t=>{
 const {view,mount,state} = await remountFixture(t,'scope')
 const initial = state()
 await mount([{name:'@streamdown/mermaid',file:'diagram.js',enabled:true}],'install')
 assert.deepEqual(state().rendering.active,['diagram.js'])
 assert.ok(state().rendering.plugins.mermaid)
 assert.equal(state().remote.pending,'install')
 view.stop()
 document.baseURI = 'https://example.test/other/'
 const gate = Promise.withResolvers()
 await mount([],undefined,gate.promise)
 assert.deepEqual(state(),initial)
 gate.resolve()
 await new Promise(done=>setImmediate(done))
 assert.equal(state().ready,true)
 assert.equal(state().error,'')
 assert.deepEqual(state().issues,[])
})
test('a slow retry after a disconnect keeps the host-reported progress',async()=>{
 const target = '@streamdown/retry'
 const app = await import('../src/addons.js?retry')
 await app.change(undefined,undefined,{request:async()=>({rows:[],remote:{pending:'install',target}})})
 await app.change(undefined,undefined,{request:async()=>{throw Error('offline')}})
 const gate = Promise.withResolvers()
 const waiting = app.change(undefined,undefined,{request:()=>gate.promise})
 const status = clientState(app)
 gate.resolve({rows:[]})
 await waiting
 assert.equal(status.pending,'install')
 assert.equal(status.target,target)
 assert.equal(status.error,'reconnecting')
})
test('activating a stalled extension shows progress and eventually releases controls',async t=>{
 const name = '@streamdown/stalled'
 const api = {request:async()=>({rows:[{name,file:'stalled.js'}]}),load:()=>new Promise(()=>{})}
 await client.change('refresh',undefined,api)
 t.mock.timers.enable({apis:['setTimeout']})
 const toggle = client.change('toggle',name,api)
 const panel = options()
 t.mock.timers.tick(16000)
 await toggle
 assert.match(panel,/正在启用/)
 assert.match(panel,/role="switch" aria-checked="false" aria-disabled="true"/)
 assert.match(options(),/扩展加载失败/)
 assert.match(options(),/aria-busy="false"/)
})
test('a rejected host change never enables a renderer locally',async()=>{
 await client.change('refresh',undefined,source)
 const api = {...source,request:async()=>{throw Error('saveFailed')}}
 assert.equal(await client.change('toggle',rows[0].name,api),false)
 assert.match(options(),/未能保存共享设置/)
 assert.deepEqual(clientState(client).selected,[])
 assert.deepEqual(clientState(client).rendering.active,[])
 await client.change('refresh',undefined,source)
})
test('the latest host selection supersedes slow activation, not a concurrent install',async()=>{
 const app = await import('../src/addons.js?restoring')
 for (const revoke of [true,false]) {
   const gate = Promise.withResolvers()
   const started = Promise.withResolvers()
   const reading = app.change(undefined,undefined,{
     request:async()=>({rows:[{...rows[0],enabled:true}]}),
     load:async row=>{started.resolve();await gate.promise;return import(row.name)}
   })
   await started.promise
   let attempted = false
   if (revoke) await app.change(undefined,undefined,source)
   else await app.change('install','@streamdown/missing',{request:async()=>{attempted=true}})
   gate.resolve()
   await reading
   assert.equal(attempted,false)
   assert.deepEqual(clientState(app).rendering.active,revoke?[]:[rows[0].file])
   assert.deepEqual(clientState(app).selected,clientState(app).rendering.active)
 }
})
test('two clients enabling different packages reconcile a stale snapshot',async()=>{
 const a = await import('../src/addons.js?tabA')
 const b = await import('../src/addons.js?tabB')
 const api = {...source,request:inventory(()=>rows)}
 await a.change(undefined,undefined,api)
 await b.change(undefined,undefined,api)
 const gate = Promise.withResolvers()
 const first = a.change('toggle',rows[0].name,{...api,load:async row=>{
   await gate.promise
   return import(row.name)
 }})
 await b.change('toggle',rows[1].name,api)
 gate.resolve()
 assert.equal(await first,true)
 await b.change(undefined,undefined,api)
 assert.deepEqual(clientState(a).rendering.active,[rows[0].file,rows[1].file])
 assert.deepEqual(clientState(b).rendering.active,clientState(a).rendering.active)
})
test('host-reported failures stay distinct from inferred status after another user changes a package',async()=>{
 const target = '@streamdown/math'
 const pending = 'uninstall'
 await client.change(undefined,undefined,{request:async()=>({rows,remote:{target,pending}})})
 await client.change(undefined,undefined,source)
 assert.match(options(),/未确认卸载结果/)
 assert.doesNotMatch(options(),/卸载失败/)
 await client.change('refresh',undefined,source)
 await client.change('uninstall',target,{request:async()=>{throw Error('uninstallFailed')}})
 assert.match(options(),/卸载失败/)
 await client.change('refresh',undefined,source)
})
test('offline clients cannot apply a private switch change',async()=>{
 await client.change('refresh',undefined,source)
 await toggle('cjk')
 await client.change(undefined,undefined,{request:async()=>{throw Error('offline')}})
 const panel = options()
 assert.match(panel,/aria-checked="true" disabled="" aria-label="启用 @streamdown\/cjk"/)
 assert.match(panel,/disabled="" aria-label="卸载 @streamdown\/cjk"/)
 assert.match(panel,/aria-checked="false" disabled="" aria-label="启用 @streamdown\/math"/)
 assert.equal(await toggle('cjk'),false)
 assert.match(options(),/无法获取扩展列表/)
 await client.change('refresh',undefined,source)
 assert.deepEqual(clientState(client).rendering.active,[rows[0].file])
 await toggle('cjk')
})
test('an unrelated install or toggle does not forget a temporarily unavailable addon',async()=>{
 const name = '@streamdown/cjk'
 const api = {...source,load:async row=>{
   if (row.name===name) throw Error('unavailable')
   return import(row.name)
 }}
 await client.change('refresh',undefined,source)
 await toggle('cjk')
 await client.change('install','@streamdown/math',api)
 await client.change('toggle','@streamdown/math',api)
 await client.change(undefined,undefined,source)
 assert.match(render([text('中文**“重点”**，')]),/<strong>/)
 await toggle('cjk')
 await toggle('math')
})
test('a client load failure does not overwrite shared choices and can still be disabled',async()=>{
 const api = {request:inventory(()=>rows),load:source.load}
 await client.change('refresh',undefined,api)
 await client.change('toggle',rows[0].name,api)
 await client.change('refresh',undefined,{...api,load:async()=>{throw Error('offline')}})
 assert.match(options(),/扩展加载失败/)
 assert.deepEqual(clientState(client).selected,[rows[0].file])
 assert.deepEqual(clientState(client).rendering.active,[])
 await client.change('toggle',rows[0].name,api)
 await client.change('refresh',undefined,api)
 assert.deepEqual(clientState(client).selected,[])
})
test('unavailable chunks stop cached and lazy activation while preserving disable and removal',async()=>{
 const cached=await import('@streamdown/cjk')
 const row={...rows[0],enabled:true}
 let loads=0
 let readOnly=false
 const api={request:async()=>({rows:[{...row}],readOnly}),load:async()=>{loads++;return cached}}
 await client.change('refresh',undefined,api)
 assert.deepEqual(clientState(client).rendering.active,[row.file])
 row.unavailable=true
 await client.change(undefined,undefined,api)
 assert.deepEqual(clientState(client).rendering.active,[])
 assert.deepEqual(clientState(client).selected,[row.file])
 assert.equal(loads,1)
 assert.match(options(),/扩展加载失败/)
 assert.match(options(),/aria-checked="true" aria-label="启用 @streamdown\/cjk"/)
 row.enabled=false
 await client.change('refresh',undefined,api)
 assert.match(options(),/aria-checked="false" disabled="" aria-label="启用 @streamdown\/cjk"/)
 assert.match(options(),/data-action="uninstall" aria-label="卸载 @streamdown\/cjk"/)
 assert.match(options(),/扩展加载失败/)
 row.enabled=true
 readOnly=true
 await client.change('refresh',undefined,api)
 assert.match(options(),/data-action="uninstall" disabled="" aria-label="卸载 @streamdown\/cjk"/)
 assert.match(options(),/aria-checked="true" disabled="" aria-label="启用 @streamdown\/cjk"/)
 const lazy=await activate([{...row,name:'@streamdown/mermaid'}],[row.file],api.load)
 assert.deepEqual(lazy.active,[])
 assert.equal(lazy.failed[0].reason,'loadFailed')
 assert.equal(loads,1)
 delete row.unavailable
 readOnly=false
 await client.change('refresh',undefined,api)
 assert.deepEqual(clientState(client).rendering.active,[row.file])
 assert.equal(loads,2)
 assert.doesNotMatch(options(),/扩展加载失败/)
 await client.change('refresh',undefined,source)
})
test('overlapping renderer languages keep the first provider before and after refresh',async()=>{
 const rows = ['first','second'].map(file=>({name:'@streamdown/'+file,file}))
 const api = {request:inventory(()=>rows),load:async({file})=>({
   language:file==='first'?['alpha','demo']:['DEMO','beta'],
   component:()=>createElement('b',null,file)
 })}
 await client.change(undefined,undefined,api)
 for (const row of rows) await client.change('toggle',row.name,api)
 assert.match(options(),/请先关闭同类型的扩展/)
 const example = [text('~~~demo\nx\n~~~')]
 assert.match(render(example),/<b>first<\/b>/)
 await client.change(undefined,undefined,api)
 assert.match(render(example),/<b>first<\/b>/)
 await client.change('toggle',rows[0].name,api)
 await client.change('toggle',rows[1].name,api)
 assert.match(render(example),/<b>second<\/b>/)
 await client.change('toggle',rows[1].name,api)
})
test('a custom diagram only intercepts its declared language',async()=>{
 const name = '@streamdown/graph'
 const diagram = {type:'diagram',language:'graph',getMermaid(){}}
 const api = {request:inventory(()=>[{name,file:'graph.js'}]),load:async()=>({diagram})}
 await client.change('install',name,api)
 await client.change('toggle',name,api)
 const block = lang=>text('~~~'+lang+'\nA --> B\n~~~')
 assert.match(render([block('graph')]),/正在绘制图表/)
 assert.doesNotMatch(render([block('mermaid')]),/正在绘制图表/)
 await client.change('toggle',name,api)
})
test('React memo and forwardRef renderers can be enabled',async()=>{
 const name = '@streamdown/wrapped'
 const show = ({code})=>createElement('b',null,code.trim())
 for (const component of [memo(show),forwardRef((props,ref)=>show(props))]) {
   const api = {request:inventory(()=>[{name,file:'wrapped.js'}]),load:async()=>({language:'demo',component})}
   await client.change('install',name,api)
   await client.change('toggle',name,api)
   assert.match(render([text('~~~demo\nwrapped\n~~~')]),/<b>wrapped<\/b>/)
   await client.change('toggle',name,api)
 }
})
test('custom renderer sees each fence completion and metadata independently',async()=>{
 const name = '@streamdown/demo'
 const renderer = {language:'demo',component:({meta,isIncomplete})=>createElement('span',null,meta+'-'+isIncomplete)}
 const api = {request:inventory(()=>[{name,file:'demo.js'}]),load:async()=>({renderer})}
 await client.change('install',name,api)
 await client.change('toggle',name,api)
 const html = render([text('~~~demo title=first\na\n~~~\n\n~~~demo title=second\nb')],'running')
 assert.match(html,/title=first-false/)
 assert.match(html,/title=second-true/)
 await client.change('toggle',name,api)
})
test('disabling a throwing renderer restores standard code rendering',async()=>{
 const name = '@streamdown/throwing'
 const renderer = {language:'bad',component:()=>{throw Error('broken renderer')}}
 const api = {request:inventory(()=>[{name,file:'bad.js'}]),load:async()=>({renderer})}
 const sample = [text('~~~bad\ntest\n~~~')]
 await client.change('install',name,api)
 await client.change('toggle',name,api)
 assert.throws(()=>render(sample),/broken renderer/)
 await client.change('toggle',name,api)
 assert.match(render(sample),/<code>test/)
})
test('Mermaid loads on demand only, with code fallback when off',async()=>{
 await client.change(undefined,undefined,source)
 const block=text('~~~mermaid\nflowchart TD\nA --> B\n~~~')
 assert.match(render([block]),/<code>flowchart TD/)
 await toggle('mermaid')
 assert.match(render([block],'running'),/<pre/)
 const loading = render([block])
 assert.match(loading,/正在绘制图表/)
 assert.match(loading,/<details>.*查看源码.*复制.*<code>flowchart TD/s)
 await toggle('mermaid')
 assert.match(render([block]),/<code>flowchart TD/)
})
test('the timeout used for diagram initialization and rendering rejects stalled tasks',async t=>{
 t.mock.timers.enable({apis:['setTimeout']})
 const drawing = withTimeout(()=>new Promise(()=>{}))
 t.mock.timers.tick(15001)
 await assert.rejects(drawing,/loadFailed/)
})
test('CJK and math toggles act independently',async()=>{
 await client.change(undefined,undefined,source)
 const sample=[text('中文**“重点”**，\n\n$x^2$')]
 await toggle('cjk')
 assert.doesNotMatch(render(sample),/<math/)
 assert.match(render(sample),/<strong>/)
 await toggle('cjk')
 await toggle('math')
 assert.match(render(sample),/<math/)
 assert.doesNotMatch(render(sample),/<strong>/)
 await toggle('math')
})
test('custom math exports are independent of KaTeX factory options',async()=>{
 const math = {type:'math',remarkPlugin(){},rehypePlugin(){}}
 const row = {name:'@streamdown/custom-math',file:'math.js'}
 const result = await activate([row],[row.file],async()=>({math,createMathPlugin:()=>math}))
 assert.equal(result.plugins.math,math)
 assert.deepEqual(result.failed,[])
})
test('the lazy Mermaid adapter defers module loading until drawing',async()=>{
 const row = {name:'@streamdown/mermaid',file:'diagram.js'}
 let count = 0
 const {plugins} = await activate([row],[row.file],async()=>{
   count++
   return {mermaid:{type:'diagram',getMermaid:config=>config}}
 })
 assert.equal(count,0)
 assert.deepEqual(await plugins.mermaid.getMermaid({theme:'dark'}),{theme:'dark'})
 assert.equal(count,1)
})
test('another provider cannot silently replace a slot and broken modules stay off',async()=>{
 const rows = ['a','b','bad','unknown'].map(file=>({file,name:file}))
 const cjk = {type:'cjk',remarkPlugins:[]}
 const state = await activate(rows,['b','a','bad','unknown'],async row=>{
   if (row.name==='bad') throw Error()
   return row.name==='unknown'?{}:{cjk}
 })
 assert.deepEqual(state.active,['b'])
 assert.deepEqual(state.failed.map(f=>f.reason),['conflict','loadFailed','unsupported'])
 assert.equal(state.plugins.cjk,cjk)
})
test('CJK, table, drive path, code, math',async()=>{
 await client.change(undefined,undefined,source)
 await toggle('cjk')
 await toggle('math')
 const html=render([text('## 示例\n\n中文**“重点”**， [文件](<D:/a b.txt#L7>)\n\n|A|B|\n|-|-|\n|1|2|\n\n~~~js\nconst x=1\n~~~\n\n$x^2$')])
 for (const re of [/<h2/,/<strong/,/sdr-file" type="button" title="D:\/a b.txt"/,/<table/,/hljs-keyword/,/>复制</,/<math/])
   assert.ok(re.test(html),re+' '+html.slice(-1800))
 await toggle('cjk')
 await toggle('math')
})

test('read-only clients catch up without storage, overlapping reads or background polling',async t=>{
 const app = await import('../src/addons.js?viewer')
 const row = rows[2]
 const gate = Promise.withResolvers()
 let calls = 0
 const view = setupClient(t)
 t.mock.timers.enable({apis:['setTimeout']})
 t.mock.method(globalThis,'fetch',async()=>{
   if (++calls===2) await gate.promise
   return Response.json([{...row,enabled:calls>1}],{headers:{'X-Streamdown-Access':'read'}})
 })
 const flush = ()=>new Promise(done=>setImmediate(done))
 view.stop = app.watchFeatures()
 await flush()
 assert.equal(clientState(app).readOnly,true)
 assert.deepEqual(clientState(app).rendering.active,[])
 document.hidden = true
 t.mock.timers.tick(5000)
 assert.equal(calls,1)
 document.hidden = false
 t.mock.timers.tick(5000)
 t.mock.timers.tick(10000)
 assert.equal(calls,2)
 gate.resolve()
 await flush()
 assert.deepEqual(clientState(app).rendering.active,[row.file])
 view.stop()
 view.stop = undefined
 t.mock.timers.tick(5000)
 assert.equal(calls,2)
})
test('shared extension settings survive host reactivation and reach other clients',async t=>{
 const {dir,host} = await isolatedHost(t)
 const file = 'client.addon-mermaid_2.0.0_'+'a'.repeat(32)+'.js'
 const name = '@streamdown/mermaid'
 await writeFile(dir+'/'+file,wrapAddon(file,''))
 let saved = {unrelated:17}
 let writable = true
 let handler
 let notify
 let pushed
 const entry = {}
 function mount() {
   const config = host.Config(saved)
   const editor = {async edit(target,update) {
     assert.equal(target,entry)
     saved = update(saved)
     config.enabled = host.Config(saved).enabled
     pushed = notify?.()
   }}
   host.apply({
     fiber:{entry},get:key=>key==='configEditor' && writable ? editor : undefined,
     inject(keys,fn){fn({effect:fn=>fn(),profileContext:{name:'test'},dshPath:(...parts)=>resolve(dir,...parts),
       webServer:{register:route=>{if (route.handler) handler=route.handler}}})}
   },config)
 }
 mount()
 const api = (...args)=>requestHost(handler,...args)
 const headers = {'x-streamdown-action':'enable','x-streamdown-package':name,'x-streamdown-file':file}
 assert.equal((await api({},null,'GET')).status,403)
 assert.equal((await api(headers,'guest')).status,403)
 assert.equal((await api({...headers,'sec-fetch-site':'cross-site'})).status,403)
 assert.equal((await api({...headers,'x-streamdown-file':'stale.js'})).status,409)
 assert.equal((await api({...headers,'x-streamdown-selection':'another.js'})).status,409)
 assert.equal(saved.enabled,undefined)
 const view = setupClient(t)
 t.mock.method(globalThis,'fetch',async (url,options)=>{
   assert.equal(url.pathname,'/api/local-streamdown/addons')
   return api(Object.fromEntries(new Headers(options.headers)),'owner',options.method||'GET')
 })
 const a = await import('../src/addons.js?owner')
 const b = await import('../src/addons.js?window')
 view.stop = b.watchFeatures({subscribe(fn){notify=fn;return ()=>{notify=undefined}}})
 await a.change()
 await b.change()
 assert.equal(clientState(a).rows[0].enabled,false)
 writable = false
 assert.equal(await a.change('toggle',name),false)
 assert.equal(clientState(a).error,'saveFailed')
 assert.equal(saved.enabled,undefined)
 writable = true
 assert.equal(await a.change('toggle',name),true)
 await pushed
 assert.deepEqual(saved,{unrelated:17,enabled:[file]})
 assert.deepEqual(clientState(b).rendering.active,[file])
 mount()
 const viewer = await decodeList(await api({},'guest','GET'))
 assert.equal(viewer.readOnly,true)
 assert.equal(viewer.rows[0].enabled,true)
 await client.change('refresh',undefined,{request:async()=>viewer})
 assert.match(options(),/aria-checked="true" disabled="" aria-label="启用 @streamdown\/mermaid"/)
 assert.match(options(),/<small>仅主机所有者可管理扩展。<\/small>/)
 assert.doesNotMatch(options(),/添加扩展/)
 assert.equal(await client.change('toggle',name,source),false)
 await client.change('refresh',undefined,source)
 assert.equal(await b.change('toggle',name),true)
 await pushed
 await a.change()
 assert.deepEqual(clientState(a).rendering.active,[])
 await a.change('toggle',name)
 await pushed
 writable = false
 assert.equal(await a.change('uninstall',name),false)
 assert.deepEqual(saved.enabled,[file])
 assert.ok((await readdir(dir)).includes(file))
 writable = true
 assert.equal(await a.change('uninstall',name),true)
 await pushed
 assert.deepEqual(saved.enabled,[])
 assert.deepEqual(clientState(b).rendering.active,[])
 const replacement = file.replace('a'.repeat(32),'b'.repeat(32))
 await writeFile(dir+'/'+replacement,wrapAddon(replacement,''))
 mount()
 assert.deepEqual(await (await api({},'owner','GET')).json(),[])
 await storage(resolve(dir,'data','streamdown-renderer','test')).install(name,{
   file:replacement,source:wrapAddon(replacement,'')
 })
 assert.equal((await api(headers)).status,409)
 assert.equal((await (await api({},'owner','GET')).json())[0].enabled,false)
})

test('a stale enable cannot retry after the host withdraws write access',async()=>{
 const app = await import('../src/addons.js?revoked')
 const [row] = rows
 let posts = 0
 const api = {load:source.load,request:async action=>{
   if (action) {
     posts++
     throw Error('stale')
   }
   return {rows:[row],readOnly:posts>0}
 }}
 await app.change(undefined,undefined,api)
 assert.equal(await app.change('toggle',row.name,api),false)
 assert.equal(posts,1)
 assert.equal(clientState(app).readOnly,true)
 assert.deepEqual(clientState(app).rendering.active,[])
})

test('polling a changed inventory keeps the same active providers until a manual reload',async()=>{
 const app = await import('../src/addons.js?stable')
 const enabled = {...rows[0],enabled:true}
 let inventory = [enabled]
 let loads = 0
 const api = {request:async()=>({rows:inventory}),load:async()=>{loads++;return source.load(enabled)}}
 await app.change(undefined,undefined,api)
 const initial = clientState(app).rendering.plugins
 inventory = [enabled,rows[1]]
 await app.change(undefined,undefined,api)
 assert.equal(clientState(app).rows.length,2)
 assert.equal(loads,1)
 assert.equal(clientState(app).rendering.plugins,initial)
 await app.change('refresh',undefined,api)
 assert.equal(loads,2)
})

test('another poll cannot vouch for unavailable files during slow restoration',async()=>{
 const app = await import('../src/addons.js?invalidated')
 const enabled = rows.slice(0,2).map(row=>({...row,enabled:true}))
 const poll = (rows,load=source.load)=>app.change(undefined,undefined,{request:async()=>({rows}),load})
 await poll(enabled)
 const gate = Promise.withResolvers()
 const started = Promise.withResolvers()
 const changed = [enabled[0],{...enabled[1],unavailable:true}]
 const slow = poll(changed,async row=>{
   started.resolve()
   await gate.promise
   return source.load(row)
 })
 await started.promise
 await poll(changed)
 gate.resolve()
 await slow
 assert.deepEqual(clientState(app).rendering.active,[enabled[0].file])
 assert.equal(clientState(app).rendering.failed[0].file,enabled[1].file)
})

test('a successful check resets connection retries without extending local confirmation',async t=>{
 t.mock.timers.enable({apis:['Date'],now:10000})
 const app = await import('../src/addons.js?reconnect')
 const offline = {request:async()=>{throw Error('offline')}}
 const empty = {request:async()=>({rows:[]})}
 await app.change('install','@streamdown/sample',offline)
 for (let i=0;i<4;i++) {
   t.mock.timers.tick(500)
   await app.change(undefined,undefined,empty)
   await app.change(undefined,undefined,offline)
   assert.equal(clientState(app).error,'reconnecting')
 }
 t.mock.timers.tick(1001)
 await app.change(undefined,undefined,empty)
 assert.equal(clientState(app).error,'installUnconfirmed')
})
