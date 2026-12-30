import {test} from 'node:test'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {h} from 'hastscript'
import React,{createElement,memo,forwardRef} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {fileTarget,mediaUrl,parts,protectDrives,visibleReasoning} from './src/content.js'
import spec from './bundle/package.json' with {type:'json'}
import zh from './bundle/locale/zh.json' with {type:'json'}
import en from './bundle/locale/en.json' with {type:'json'}

let entry, View, locales, settings, Options
const compiled = await build({stdin:{contents:"export * from './src/client.jsx'; export * from './src/addons.js'",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',
  packages:'external',loader:{'.css':'text'},write:false})
import {manager,compileAddon} from './bundle/addons.js'
import {apply as register} from './bundle/index.js'
import {storage,wrapAddon} from './bundle/storage.js'
import './test/storage.mjs'
import {mkdir,mkdtemp,rm,writeFile,unlink,readdir,copyFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
await mkdir('.tmp',{recursive:true})
const file = './.tmp/test-'+process.pid+'.mjs'
await writeFile(file,compiled.outputFiles[0].text,{flag:'wx'})
let client
try {client = await import(file)} finally {await unlink(file)}
const ctx = {
 effect(){},
 locale:{register(ns,m){if (ns==='local-streamdown') locales=m}},
 slots:{inject(key,fn){fn()},register(options,component){
   if (options.name==='plugins.bundle.config') {settings=options;Options=component}
   else {entry=options;View=component}
 }}
}
client.apply(ctx)
const messages = locales.zh
const text = text=>({kind:'text',text})
function render(blocks,status='settled',groupPart,openFile,Component=View,cwd='D:/agents') {
 return renderToStaticMarkup(createElement(Component,{
   node:{data:{blocks,status,finalNode:{messageId:'m'}}},cwd,groupPart,openFile,
   usePresentation:select=>select({}),useDisclosure:()=>({expanded:true}),t:key=>messages[key],
   useTheme:select=>select({active:{colorScheme:'light'}}),
   renderFactorySlot:(name,p)=>name+'-'+p.images.length
 }))
}
test('factory and registration',()=>{
 assert.equal(spec.dsh.client.platform,'web')
 assert.equal(entry.name,'conversation.chat.node')
 assert.equal(entry.key,'assistant-step')
 assert.ok(entry.priority<0)
 assert.equal(settings.key,spec.name)
})
const options = (labels=messages)=>renderToStaticMarkup(createElement(Options,{t:key=>labels[key]}))
test('the package owns the introduction in both languages',()=>{
 for (const [lang,{meta}] of Object.entries({zh,en})) {
   const labels = locales[lang]
   const html = options(labels)
   assert.ok(meta.description?.trim())
   assert.ok(!html.includes(meta.description))
   const text = html.replace(/<style[^>]*>.*?<\/style>|<[^>]+>/gs,'')
   assert.ok(text.startsWith(labels.options))
 }
})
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
test('reserved rows, custom install, independent switches and removal',async()=>{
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
 const name = '@streamdown/code'
 installed = [{name,file:'code.js',version:'2.0.2'}]
 await client.change('install',name,api)
 assert.equal(options().match(/<li>/g).length,4)
 assert.equal(options().match(/role="switch"/g).length,4)
 assert.match(options(),/title="@streamdown\/code · v2\.0\.2"/)
 assert.match(options(),/aria-label="卸载 @streamdown\/code"/)
 assert.match(options(),/aria-checked="false" aria-label="启用 @streamdown\/code"/)
 assert.doesNotMatch(options(),/aria-checked="true"/)
 await client.change('toggle',name,api)
 assert.match(options(),/aria-checked="true" aria-label="启用 @streamdown\/code"/)
 await client.change('toggle',name,api)
 assert.match(options(),/卸载 @streamdown\/code/)
 assert.doesNotMatch(options(),/aria-checked="true"/)
 installed = []
 await client.change('uninstall',name,api)
 assert.equal(options().match(/<li>/g).length,3)
 assert.equal(options().match(/role="switch" aria-checked="false" disabled=""/g).length,3)
})
test('recommended and custom extensions keep their names, order and actions in a mixed list',async()=>{
 const longName = '@streamdown/'+'a'.repeat(80)
 const installed = [longName,'@streamdown/math','@streamdown/code']
 const rows = installed.map(name=>({name,file:name+'.js'}))
 await client.change('refresh',undefined,{request:async()=>({rows})})
 assertExtensionRows(options(),[...client.recommended,longName,'@streamdown/code'],installed)
 await client.change('refresh',undefined,{request:async()=>({rows:[]})})
})
test('a fresh panel keeps the pending custom row without its input value',async()=>{
 const name = '@streamdown/code'
 const job = Promise.withResolvers()
 const api = {request:()=>job.promise}
 const pending = client.change('install',name,api)
 assert.equal(await client.change(undefined,undefined,api),false)
 for (let i=0;i<2;i++) {
   const panel = options()
   assert.match(panel,/<progress aria-label="安装中… @streamdown\/code"/)
   assert.equal(panel.match(/<li>/g).length,4)
 }
 job.resolve({rows:[{name,file:'code.js',version:'2.0.2'}]})
 await pending
 assert.match(options(),/卸载 @streamdown\/code/)
 assert.doesNotMatch(options(),/安装中/)
})
test('a returning client recovers progress from the host until completion',async t=>{
 const directory = await mkdtemp('.tmp/return-')
 t.after(()=>rm(directory,{recursive:true,force:true}))
 const job = Promise.withResolvers()
 const handler = manager(directory,()=>job.promise)
 const name = '@streamdown/math'
 async function call(method) {
   let status,headers,response
   const req = {method,headers:{'x-streamdown-action':'install','x-streamdown-package':name}}
   await handler(req,{
     writeHead(code,values){status=code;headers=values},
     end(body){response=new Response(body,{status,headers})}
   },{principal:{kind:'owner'}})
   return client.decodeList(response)
 }
 const api = {request:()=>call('GET')}
 const install = call('POST')
 await client.change(undefined,undefined,api)
 assert.match(options(),/安装中… @streamdown\/math/)
 assert.equal(options().match(/<li>/g).length,3)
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
 const remote = {pending:'install',target:'@streamdown/code'}
 const api = {request:async()=>({rows:[],remote})}
 await client.change(undefined,undefined,api)
 assert.match(options(),/安装中… @streamdown\/code/)
 await client.change(undefined,undefined,{request:async()=>({rows:[]})})
 const panel = options()
 assert.match(panel,/未确认安装结果/)
 assert.doesNotMatch(panel,/安装中/)
 assert.match(panel,/aria-busy="false"/)
 assert.equal(panel.match(/<li>/g).length,3)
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
test('host progress is visible while a previously enabled extension is still loading',async()=>{
 await client.change('refresh',undefined,source)
 await toggle('cjk')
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
 await toggle('cjk')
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
   await assert.rejects(client.decodeList(new Response('plain text',{status})),{message})
 await assert.rejects(client.decodeList(new Response('"notFound"',{status:500})),{message:'notFound'})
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
 const before = await import('./src/addons.js?before')
 const after = await import('./src/addons.js?after')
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
 assert.deepEqual(clientState(before).active,[rows[0].file])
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
function clientState(app) {
 let result
 renderToStaticMarkup(createElement(()=>{result=app.useAddons();return null}))
 return result
}
test('a slow retry after a disconnect keeps the host-reported progress',async()=>{
 const target = '@streamdown/retry'
 const app = await import('./src/addons.js?retry')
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
 assert.deepEqual(clientState(client).active,[])
 await client.change('refresh',undefined,source)
})
test('the latest host selection supersedes slow activation, not a concurrent install',async()=>{
 const app = await import('./src/addons.js?restoring')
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
   assert.deepEqual(clientState(app).active,revoke?[]:[rows[0].file])
   assert.deepEqual(clientState(app).selected,clientState(app).active)
 }
})
test('two clients enabling different packages reconcile a stale snapshot',async()=>{
 const a = await import('./src/addons.js?tabA')
 const b = await import('./src/addons.js?tabB')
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
 assert.deepEqual(clientState(a).active,[rows[0].file,rows[1].file])
 assert.deepEqual(clientState(b).active,clientState(a).active)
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
 assert.deepEqual(clientState(client).active,[rows[0].file])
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
 assert.deepEqual(clientState(client).active,[])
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
 assert.deepEqual(clientState(client).active,[row.file])
 row.unavailable=true
 await client.change(undefined,undefined,api)
 assert.deepEqual(clientState(client).active,[])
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
 const lazy=await client.activate([{...row,name:'@streamdown/mermaid'}],[row.file],api.load)
 assert.deepEqual(lazy.active,[])
 assert.equal(lazy.failed[0].reason,'loadFailed')
 assert.equal(loads,1)
 delete row.unavailable
 readOnly=false
 await client.change('refresh',undefined,api)
 assert.deepEqual(clientState(client).active,[row.file])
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
 const drawing = client.withTimeout(()=>new Promise(()=>{}))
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
 const result = await client.activate([row],[row.file],async()=>({math,createMathPlugin:()=>math}))
 assert.equal(result.plugins.math,math)
 assert.deepEqual(result.failed,[])
})
test('the lazy Mermaid adapter defers module loading until drawing',async()=>{
 const row = {name:'@streamdown/mermaid',file:'diagram.js'}
 let count = 0
 const {plugins} = await client.activate([row],[row.file],async()=>{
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
 const state = await client.activate(rows,['b','a','bad','unknown'],async row=>{
   if (row.name==='bad') throw Error()
   return row.name==='unknown'?{}:{cjk}
 })
 assert.deepEqual(state.active,['b'])
 assert.deepEqual(state.failed.map(f=>f.reason),['conflict','loadFailed','unsupported'])
 assert.equal(state.plugins.cjk,cjk)
})
function setupClient(t) {
 const view = {}
 const original = {window:globalThis.window,document:globalThis.document}
 globalThis.window = new EventTarget()
 globalThis.document = {baseURI:'https://example.test/',hidden:false}
 t.after(()=>{
   view.stop?.()
   for (const [key,value] of Object.entries(original)) {
     if (value===undefined) delete globalThis[key]
     else globalThis[key]=value
   }
 })
 return view
}
test('read-only clients catch up without storage, overlapping reads or background polling',async t=>{
 const app = await import('./src/addons.js?viewer')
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
 assert.deepEqual(clientState(app).active,[])
 document.hidden = true
 t.mock.timers.tick(5000)
 assert.equal(calls,1)
 document.hidden = false
 t.mock.timers.tick(5000)
 t.mock.timers.tick(10000)
 assert.equal(calls,2)
 gate.resolve()
 await flush()
 assert.deepEqual(clientState(app).active,[row.file])
 view.stop()
 view.stop = undefined
 t.mock.timers.tick(5000)
 assert.equal(calls,2)
})
test('shared extension settings survive host reactivation and reach other clients',async t=>{
 const dir = await mkdtemp(resolve('.tmp/shared-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 for (const file of ['index.js','addons.js','storage.js','catalog.js','package.json'])
   await copyFile(resolve('bundle',file),dir+'/'+file)
 const host = await import(pathToFileURL(dir+'/index.js').href)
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
 async function api(headers={},kind='owner',method='POST') {
   let status,meta,body
   await handler({headers,method},{writeHead(code,values){status=code;meta=values},end(data){body=data}},
     kind?{principal:{kind}}:undefined)
   return new Response(body,{status,headers:meta})
 }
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
 const a = await import('./src/addons.js?owner')
 const b = await import('./src/addons.js?window')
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
 assert.deepEqual(clientState(b).active,[file])
 mount()
 const viewer = await client.decodeList(await api({},'guest','GET'))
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
 assert.deepEqual(clientState(a).active,[])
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
 assert.deepEqual(clientState(b).active,[])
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
 async function call(action,name,kind='owner') {
   const req = {method:action?'POST':'GET',headers:{'x-streamdown-action':action,'x-streamdown-package':name}}
   let status,data
   await handler(req,{writeHead:s=>{status=s},end:s=>{data=JSON.parse(s)}},{principal:{kind}})
   return {status,data}
 }
 const name = '@streamdown/cjk'
 assert.equal((await call('install',name,'guest')).status,403)
 for (const bad of ['evil','@streamdown/..','@streamdown/a/b','@streamdown/a@latest','@streamdown/a&dir','https://test']) {
   assert.ok(!client.validName(bad))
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
 const old = await client.activate(fresh.data,[result.data[0].file])
 assert.deepEqual(old.active,[])
})
test('re-registering a host route retains progress and rejects duplicate installs',async t=>{
 const dir = await mkdtemp('.tmp/reload-')
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const gate = Promise.withResolvers()
 const first = manager(dir,()=>gate.promise)
 const fresh = (await import('./bundle/addons.js?replacement')).manager(resolve(dir),async()=>{throw Error('unexpected download')})
 const target = '@streamdown/cjk'
 async function call(handler,method) {
   const req = {method,headers:{'x-streamdown-action':'install','x-streamdown-package':target}}
   let status,headers,rows
   await handler(req,{writeHead:(s,h)=>{status=s;headers=h},end:s=>{rows=JSON.parse(s)}},{principal:{kind:'owner'}})
   return {status,headers,rows}
 }
 const started = call(first,'POST')
 const peek = await call(fresh,'GET')
 const retry = await call(fresh,'POST')
 gate.resolve({file:'client.addon-cjk_1.0.8_'+'a'.repeat(32)+'.js',source:''})
 await started
 assert.equal(peek.headers['X-Streamdown-Package'],target)
 assert.equal(retry.status,409)
 assert.equal((await call(fresh,'GET')).rows.length,1)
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
   const req = {method:action?'POST':'GET',headers:{'x-streamdown-action':action,'x-streamdown-package':name}}
   let rows
   await handler(req,{writeHead:status=>assert.equal(status,200),end:s=>{rows=JSON.parse(s)}},{principal:{kind:'owner'}})
   return rows
 }
 const rows = await call('install')
 assert.equal(rows[0].name,name)
 assert.equal(rows[0].version,'1.0.0')
 assert.deepEqual(await call(),rows)
 assert.deepEqual(await call('uninstall'),[])
})
test('uses DSH typography for chat, headings, tables, code and reasoning',()=>{
 const html = render([text('## Title\n\nBody')])
 const css = html.match(/<style[^>]*>([\s\S]*?)<\/style>/)[1]
 for (const token of ['base','h2','table','code-block'])
   assert.ok(css.includes('var(--dsw-font-markdown-'+token+')'),token)
 assert.match(css,/var\(--dsh-content-font-size-secondary/)
 assert.ok(html.includes('local-streamdown-'+spec.version))
})
test('callouts preserve formatting, language and native disclosure state',()=>{
 const html = render([text('> [!TIP]\n> 一条**提示**\n\n> [!WARNING]- 展开检查\n> 第二段\n\n> [!NOTE]+ 默认展开\n> 内容\n\n> 普通引用')])
 assert.match(html,/<aside[^>]*data-kind="tip"><strong>提示<\/strong>/)
 assert.match(html,/<strong>提示<\/strong><\/p>/)
 assert.match(html,/<details class="sdr-note" data-kind="warning"><summary>展开检查<\/summary>/)
 assert.match(html,/<details[^>]+ open="">/)
 assert.match(html,/<blockquote>\s*<p>普通引用/)
 assert.doesNotMatch(html,/\[!(TIP|NOTE|WARNING)\]/)
 assert.match(render([text('> [!TIP]\n> 内容')],'running'),/<aside/)
})
test('large callouts preserve sibling order beyond the JS argument limit',()=>{
 const body = Array.from({length:135000},(_,i)=>({type:'text',value:String(i)}))
 const note = h('blockquote',h('p','[!TIP]'),body)
 client.layout({t:key=>messages[key]})(note)
 assert.equal(note.tagName,'aside')
 assert.equal(note.children[0].children[0].value,'提示')
 assert.deepEqual(note.children.slice(1),body)
})
test('a pure image paragraph makes figures, preserving links and explicit captions',()=>{
 const html = render([text('![A](https://example.org/a.png "图一") [![B](https://example.org/b.png)](guide.md)\n\n正文 ![C](https://example.org/c.png) 段落')])
 assert.equal(html.match(/<figure>/g)?.length,2)
 assert.match(html,/<figcaption>图一<\/figcaption>/)
 assert.equal(html.match(/<a /g)?.length,2)
 assert.match(html,/<p>正文 /)
})
test('streamed galleries reserve space without requesting partial image URLs',()=>{
 const html=render([text('![图一](https://example.org/1.png) ![图二](https://example.org/2.png)')],'running')
 assert.equal(html.match(/class="sdr-pending"/g)?.length,2)
 assert.doesNotMatch(html,/<img /)
})
test('mixed paragraphs stay inline and gallery captions remain text',()=>{
 const html=render([text('![A](https://example.org/a.jpg) 正文\n\n![B](https://example.org/b.jpg "<b>B</b>")')])
 assert.equal(html.match(/<figure>/g)?.length,1)
 assert.match(html,/<\/a> 正文<\/p>/)
 assert.match(html,/<figcaption>&lt;b&gt;B&lt;\/b&gt;<\/figcaption>/)
})
test('paths, line ranges and URL restrictions',()=>{
 assert.deepEqual(fileTarget('./__sd_drive__/D:/a%20b#L12-L14'),{path:'D:/a b',line:12,endLine:14})
 assert.deepEqual(fileTarget('src/index.js:17','D:/agents'),
   {path:'D:/agents/src/index.js',relativePath:'src/index.js',line:17})
 for (const href of ['javascript:x','//test/x','data:x','file:///test','file:10','..%2Ftest','%00','%z'])
   assert.equal(fileTarget(href,'D:/a'),undefined)
 assert.equal(mediaUrl('https://test/sub/','D:/图.png'),'https://test/sub/api/file?path=D%3A%2F%E5%9B%BE.png')
})
function protectedUrl(url,type='link') {
 const node = {type,url}
 protectDrives()({type:'root',children:[node]})
 return node.url
}
test('local file URIs survive remark as native paths, with one decode at the destination',()=>{
 for (const type of ['link','image','definition']) {
   assert.equal(protectedUrl('FILE://LocalHost/D:/a%20b/中文.ts#L10',type),'./__sd_drive__/D:/a%20b/中文.ts#L10')
   assert.equal(protectedUrl('file:///home/user/app.ts#L12-L20',type),'/home/user/app.ts#L12-L20')
 }
 for (const [url,path,line,extra] of [
   ['file:///C:/a%20b/%E4%B8%AD.ts:10','C:/a b/中.ts',10],
   ['file://localhost/tmp/100%25%20%2520.ts:10-20','/tmp/100% %20.ts',10,{endLine:20}],
   ['file:///home/user/app.ts#L12-L20','/home/user/app.ts',12,{endLine:20}],
   ['file:///D:/a.ts#L10','D:/a.ts',10],
   ['file:///D:/a/././b/%2e/c.ts:10:3','D:/a/b/c.ts',10,{column:3}],
   ['file:///tmp/././app.ts#l10-20','/tmp/app.ts',10,{endLine:20}],
   ['file:///c:/a.ts#L9007199254740991','c:/a.ts',Number.MAX_SAFE_INTEGER],
 ]) assert.deepEqual(fileTarget(protectedUrl(url)),{path,line,...extra},url)
})
const invalidLocations = [
 '#L0','#L5-L2','#L5-2','#L20-L10','#L99999999999999999999','#L1-L9007199254740992','#l10-0',
 ':20-10',':0',':9007199254740992',':1-9007199254740992',':9:0',':12:0',':9:9007199254740992',
]
test('invalid lines, ranges and columns reject the entire target',()=>{
 assert.deepEqual(fileTarget('D:/app.ts'),{path:'D:/app.ts',line:undefined})
 for (const location of invalidLocations) {
   const url = 'file:///D:/app.ts'+location
   assert.equal(protectedUrl(url),url)
   for (const path of ['D:/app.ts','./__sd_drive__/D:/app.ts','src/app.ts','/tmp/app.ts'])
     assert.equal(fileTarget(path+location,'D:/agents'),undefined,path+location)
 }
 for (const path of ['C:10','/C:10','/','C:/','D:/.','/././','D:/dir/.','D:/x:10#L20'])
   assert.equal(fileTarget(path,'D:/agents'),undefined,path)
})
const rejectedFiles = [
 'file://evil.com/C:/a.ts','file://127.0.0.1/C:/a.ts','file://user@localhost/C:/a.ts',
 'file://localhost:80/C:/a.ts','file:////server/share/a.ts','file://///server/share/a.ts',
 'file:///\\server\\share\\a.ts','file:///%5C%5Cserver%5Cshare','file://localhost//server/share',
 'file:///%2fserver/share','file:///D://server/share','file:///C:/dir/../x','file:///../x',
 'file:///a/%2e%2E/b','file:///D:/a/..\\b','file:///tmp/..%5cb','file:///a%2f..%2fb',
 'file:///a?query','file:///a?','file:///a%ZZ','file:///a%E4%B8','file:///a%00','file:///a%1F',
 'file:///a%7f','file:///','file://','file://localhost/','file:foo','file:/foo',
 'file:///1:/a','file:///AA:/a','file:///C|/a','file:///C:foo','file:///a:b','file:///D:/x:bad',
 'file:///D:/x%3Abad','file:///a#L1?x','file:///a#L1%00',
 'file:///C:10','file:///c:10-20','file:///./C:10','file:///%2e/./d:10',
 'file:///D:/x:10#L20','file:///D:/x:10-20#l30',
 'file:///D:/x:10:2#L20','file:///C:/','file://LOCALHOST/d:/','file:///.','file:///C:/.',
 'file:///D:/dir/.','file:///D:/dir/%2E','file:///././','file:///D:/././','file:///./.:10',
 'file:///D:/a.ts#section','file:///D:/a.ts#Lfoo','file:///D:/a.ts#L','file:///D:/a.ts#L10-',
 'file:///D:/a//b.png','file:///D:/a\\b.png','file:///D:/a|b.png','file:///D:/a%7Cb.png',
 'file:///D:/a%2Fb.png','file:///D:/a%5cb.png','file:///D:/a%3A10','file:///D:/a%2',
 'file:///D:/a.png?x','file:///tmp/%2e%2e/a.png','file:///D:/a%00.png','file:///D:/a%ZZ.png',
 'file:///D:/a%C2%85b.ts','file:///D:/a%C2%85b.png','file:///a%C2%80b','file:///a%C2%9Fb',
 'file:///D:/a%EF%BF%BDb.ts','file:///D:/a%EF%BF%BDb.png',
 'file://evil.com/a.png','file://user@localhost/a.png','file://localhost:80/a.png',
]
test('untrusted file URIs are left intact for sanitizer rejection',()=>{
 for (const url of [...rejectedFiles,'file:///a\x00b','file:///a\x1fb','file:///a\x7fb','file:///a\nb']) {
   for (const type of ['link','image','definition']) assert.equal(protectedUrl(url,type),url,type+' '+url)
 }
})

// SSR omits handlers. Capture the registered React view's buttons before invoking them.
function captureResources(t) {
 const elements = t.mock.method(React,'createElement')
 return (md,Component=View,cwd,status)=>{
   elements.mock.resetCalls()
   const opened = []
   const html = render([text(md)],status,undefined,(...args)=>opened.push(args),Component,cwd)
   const buttons = []
   assert.deepEqual(opened,[],md)
   assert.doesNotMatch(html,/fileMention/)
   for (const {arguments:[tag,props]} of elements.mock.calls)
     if (tag==='button' && ['sdr-file','sdr-photo'].includes(props?.className)) buttons.push(props)
   return {html,opened,buttons}
 }
}
function renderAndClick(t) {
 const capture = captureResources(t)
 return md=>{
   const {html,opened,buttons} = capture(md)
   assert.ok(!html.includes('[blocked]'),md)
   for (const button of buttons) button.onClick({nativeEvent:new Event('click')})
   return {html,opened}
 }
}
function setImageBase(t) {
 const original = globalThis.document
 globalThis.document = {baseURI:'https://example.test/sub/'}
 t.after(()=>{
   if (original===undefined) delete globalThis.document
   else globalThis.document = original
 })
}
function assertNoResource(md,status='settled') {
 const opened = []
 const html = render([text(md)],status,undefined,(...args)=>opened.push(args))
 assert.deepEqual(opened,[],md)
 assert.ok(!/<(?:button|a|img)\b|<link\b[^>]*\bas="image"|\b(?:href|src)="file:/i.test(html),md)
 return html
}

function openerHost(effect=ctx.effect) {
 const host = {service:undefined,calls:[],lookups:[]}
 host.mount = (result=true)=>{
   host.service = {version:1,tryOpen(request,event) {
     host.calls.push({request,event})
     if (result instanceof Error) throw result
     return result
   }}
 }
 client.apply({
   locale:ctx.locale,effect,
   slots:{inject:ctx.slots.inject,register(slot,component){
     if (slot.name==='conversation.chat.node') host.View = component
   }},
   get(...args) {
     host.lookups.push(args)
     return host.service
   }
 })
 assert.ok(host.View)
 return host
}

function assertTaken(host,resources,request) {
 const {opened,buttons} = resources
 assert.deepEqual(buttons.map(b=>b.className),[request.kind==='image'?'sdr-photo':'sdr-file'],request.path)
 const nativeEvent = new Event('click')
 buttons[0].onClick({nativeEvent})
 assert.deepEqual(host.lookups.splice(0),[['dshLocalFileOpenerV1',false]])
 assert.equal(host.calls.length,1)
 const call = host.calls.pop()
 assert.deepEqual(call.request,request)
 assert.ok(call.event instanceof Event)
 assert.equal(call.event,nativeEvent)
 assert.deepEqual(opened,[])
}

test('V1 receives exact local targets, selections and the original native event',t=>{
 setImageBase(t)
 const capture = captureResources(t)
 const host = openerHost()
 host.mount()
 const cwd = 'D:/agents'
 for (const [url,path,position] of [
   ['file:///D:/pkg.tgz','D:/pkg.tgz'],
   ['D:/a.d.ts#L5','D:/a.d.ts',{line:5}],
   ['file:///D:/a.d.ts#L5-L42','D:/a.d.ts',{line:5,endLine:42}],
   ['D:/a.d.ts#L5-42','D:/a.d.ts',{line:5,endLine:42}],
   ['D:/a.d.ts:5','D:/a.d.ts',{line:5}],
   ['D:/a.d.ts:5-42','D:/a.d.ts',{line:5,endLine:42}],
   ['D:/a.d.ts:5:3','D:/a.d.ts',{line:5,column:3}],
   ['a.d.ts:5:3','a.d.ts',{line:5,column:3}],
   ['a.d.ts:5-42','a.d.ts',{line:5,endLine:42}],
   ['/tmp/a.d.ts#L5-L5','/tmp/a.d.ts',{line:5,endLine:5}],
   ['<file:///D:/中文 100%25/%2525%252F.ts>','D:/中文 100%/%25%2F.ts'],
 ]) {
   assertTaken(host,capture('[x]('+url+')',host.View),{path,kind:'file',cwd,...position})
 }
 const photo = capture('![图](file:///D:/图%20%2525.png#L5-L42)',host.View)
 assert.match(photo.html,/api\/file\?path=/)
 assertTaken(host,photo,{path:'D:/图 %25.png',kind:'image',cwd,line:5,endLine:42})
})

test('each click looks up V1 afresh and falls back exactly once unless it returns true',t=>{
 setImageBase(t)
 const capture = captureResources(t)
 for (const [md,path] of [['[x](src/a.d.ts:5:3)','D:/agents/src/a.d.ts'],['![x](src/a.png#L5-L42)','D:/agents/src/a.png']]) {
   const host = openerHost()
   const {buttons,opened} = capture(md,host.View)
   assert.equal(buttons.length,1)
   assert.deepEqual(host.lookups,[])
   function click(attempts,taken=false) {
     const nativeEvent = new Event('click')
     buttons[0].onClick({nativeEvent})
     assert.deepEqual(host.lookups.splice(0),[['dshLocalFileOpenerV1',false]])
     assert.equal(host.calls.length,attempts)
     if (attempts) assert.equal(host.calls.pop().event,nativeEvent)
     assert.deepEqual(opened.splice(0),taken ? [] : [[path,{line:5}]])
   }
   click(0)
   host.mount()
   buttons[0].onClick({})
   assert.deepEqual(opened.splice(0),[[path,{line:5}]])
   assert.deepEqual(host.calls,[])
   assert.deepEqual(host.lookups,[])
   click(1,true)
   host.service.version = 2
   click(0)
   host.service = {version:1,tryOpen:1}
   click(0)
   for (const result of [false,1,'true',Promise.resolve(true),new Error('bridge offline')]) {
     host.mount(result)
     click(1)
   }
   host.service = undefined
   click(0)
   host.mount()
   click(1,true)
   Object.defineProperty(host,'service',{get(){throw Error('lookup failed')}})
   click(0)
 }
})

test('separate renderer contexts keep their own opener and stop querying it on disposal',t=>{
 const view = setupClient(t)
 t.mock.method(globalThis,'fetch',async()=>Response.json([]))
 const disposers = []
 view.stop = ()=>{for (const dispose of disposers.splice(0)) dispose()}
 const capture = captureResources(t)
 const a = openerHost(fn=>disposers.push(fn()))
 const b = openerHost()
 a.mount()
 b.mount()
 const first = capture('[a](a.ts)',a.View,'D:/one')
 const second = capture('[b](b.ts)',b.View,'D:/two')
 assertTaken(a,first,{path:'a.ts',kind:'file',cwd:'D:/one'})
 view.stop()
 first.buttons[0].onClick({nativeEvent:new Event('click')})
 assert.deepEqual(first.opened,[['D:/one/a.ts',undefined]])
 assert.deepEqual(a.lookups,[])
 assert.deepEqual(a.calls,[])
 assertTaken(b,second,{path:'b.ts',kind:'file',cwd:'D:/two'})
})

test('relative targets follow the current node cwd and never borrow another workspace',t=>{
 setImageBase(t)
 const capture = captureResources(t)
 const host = openerHost()
 host.mount()
 for (const [directory,cwd] of [['D:\\one','D:/one'],['/home/two','/home/two'],['C:/','C:/']]) {
   for (const [kind,md,path] of [['file','[x](./src/./a.ts:5)','src/a.ts'],['image','![x](图%20a.png:5)','图 a.png']]) {
     const resources = capture(md,host.View,directory)
     assertTaken(host,resources,{path,cwd,kind,line:5})
     host.service = undefined
     resources.buttons[0].onClick({nativeEvent:new Event('click')})
     assert.deepEqual(resources.opened,[[cwd.replace(/\/$/,'')+'/'+path,{line:5}]])
     assert.deepEqual(host.lookups.splice(0),[['dshLocalFileOpenerV1',false]])
     host.mount()
   }
 }
 for (const cwd of [null,'','relative','D:','//server/share','D:/a/../b','/././/network','D:/bad\x00dir']) {
   const relative = capture('[x](a.ts) ![img](a.png)',host.View,cwd)
   assert.deepEqual(relative.buttons,[])
   assert.doesNotMatch(relative.html,/<img\b|<a\b/)
   assertTaken(host,capture('[x](/tmp/a.ts)',host.View,cwd),{path:'/tmp/a.ts',kind:'file'})
 }
})

test('linked images defer to the outer destination and streaming never dispatches',t=>{
 setImageBase(t)
 const capture = captureResources(t)
 const host = openerHost()
 host.mount()
 const cwd = 'D:/agents'
 const linked = '[![pic](file:///D:/other.png)](file:///D:/outer.tgz)'
 const photo = '![pic](file:///D:/other.png)'
 const running = capture(linked+' '+photo,host.View,cwd,'running')
 assert.deepEqual(running.buttons,[])
 assert.doesNotMatch(running.html,/<img\b|<a\b/)
 const web = capture('[![pic](a.png)](https://example.org/) [web](http://example.org/)',host.View)
 assert.deepEqual(web.buttons,[])
 assert.match(web.html,/href="https:\/\/example.org\/"/)
 assert.match(web.html,/href="http:\/\/example.org\/"/)
 assert.deepEqual(host.lookups,[])
 for (const status of ['interrupted','settled']) {
   assertTaken(host,capture(linked,host.View,cwd,status),{path:'D:/outer.tgz',kind:'file',cwd})
   assertTaken(host,capture(photo,host.View,cwd,status),{path:'D:/other.png',kind:'image',cwd})
 }
})

test('an image error renders only fallback text and never opens the image API URL',t=>{
 setImageBase(t)
 const host = openerHost()
 host.mount()
 const opened = []
 let errors = 0
 // Trigger a render-phase state update so SSR can render the failed image again.
 t.mock.method(React,'createElement',(tag,props,...children)=>{
   if (tag==='img' && props?.onError) {
     errors++
     props.onError({currentTarget:{src:'https://example.test/api/file?path=wrong.png'}})
   }
   return createElement(tag,props,...children)
 })
 const html = render([text('![diagram](file:///D:/a.png)')],'settled',undefined,path=>opened.push(path),host.View)
 assert.equal(errors,1)
 assert.match(html,/图片不可用 · diagram/)
 assert.doesNotMatch(html,/<(?:img|button|a)\b/)
 assert.deepEqual(host.lookups,[])
 assert.deepEqual(opened,[])
})

test('invalid positions leave files and images inert with or without the bridge',t=>{
 setImageBase(t)
 const capture = captureResources(t)
 const host = openerHost()
 host.mount()
 for (const location of invalidLocations) {
   for (const prefix of ['file:///D:/','D:/','src/','']) {
     const md = '[file]('+prefix+'a.d.ts'+location+') ![image]('+prefix+'a.png'+location+')'
     for (const component of [View,host.View]) {
       const {buttons,html} = capture(md,component)
       assert.deepEqual(buttons,[],md)
       assert.doesNotMatch(html,/<(?:img|button|a)\b/,md)
       if (prefix!=='file:///D:/') assert.match(html,/<span>file<\/span>/,md)
     }
   }
 }
 assert.deepEqual(host.lookups,[])
 assert.deepEqual(host.calls,[])
})

test('unsafe files and images cannot reach either opener',t=>{
 setImageBase(t)
 const capture = captureResources(t)
 const host = openerHost()
 host.mount()
 for (const url of [...rejectedFiles,'file:10','javascript:5','../x.png','%2e%2e/x.png','././/share/x.png','//server/share/x.png',
   './C:10','src/..%20/x.png','src/CON.png','src/a%2fb.png','a%5cb.png','a%3a5','a%7cb.png','x.ts:5#L9']) {
   const {buttons,html} = capture('[x](<'+url+'>) ![x](<'+url+'>)',host.View)
   assert.deepEqual(buttons,[],url)
   assert.doesNotMatch(html,/<(?:img|button|a)\b/,url)
 }
 assert.deepEqual(host.lookups,[])
 assert.deepEqual(host.calls,[])
})

test('Streamdown renders acp005 destinations and passes the first line to openFile',t=>{
 const js = 'C:/Users/LG/AppData/Roaming/npm/node_modules/@agentclientprotocol/codex-acp/dist/index.js'
 const repo = 'D:/agents/dsh-acp-adapter'
 const spec = repo+'/test/unit/host/empty-response-outcome.spec.ts'
 const archive = repo+'/.local/zaimokuza-dsh-acp-adapter-0.3.0-rc.4.6.local.7.tgz'
 const cases = [
   ['file:///'+js+'#L46284-L46314',js,46284],
   ['file:///'+js+'#L59422-L59431',js,59422],
   ['file:///'+spec+'#L577-L623',spec,577],
   ['file:///'+archive,archive],
   ['FILE://LocalHost/D:/a%20b/中文.ts#L10','D:/a b/中文.ts',10],
   ['file:///home/user/app.ts#L12-L20','/home/user/app.ts',12],
   ['file:///tmp/%E4%B8%AD.ts:10-20','/tmp/中.ts',10],
   ['file:///C:/dir/app.ts:10','C:/dir/app.ts',10],
   ['file:///c:/dir/././app.ts:10:3','c:/dir/app.ts',10],
   ['file://LOCALHOST/d:/app.ts#l10-20','d:/app.ts',10],
   ['<file:///D:/my dir/a.ts#L1-L2>','D:/my dir/a.ts',1],
   ['file:///D:/%2520/%252F/%252e%252e/x.ts','D:/%20/%2F/%2e%2e/x.ts'],
   ['C:/a.ts#L2','C:/a.ts',2],['D:\\dir\\b.ts','D:/dir/b.ts'],['src/a.ts','D:/agents/src/a.ts'],
 ]
 const click = renderAndClick(t)
 for (const [url,path,line] of cases) {
   const {html,opened} = click('[x]('+url+')')
   assert.ok(html.includes('class="sdr-file"') && html.includes('title="'+path+'"'),url)
   assert.deepEqual(opened,[[path,line===undefined ? undefined : {line}]],url)
 }
 const {html,opened} = click('[ref][src] [web](https://example.org/docs)\n\n[src]: <file:///D:/ref%20name.ts#L7>')
 assert.ok(html.includes('href="https://example.org/docs"'))
 assert.deepEqual(opened,[['D:/ref name.ts',{line:7}]])
})
test('Streamdown rejects each unsafe destination as both a link and an image',t=>{
 setImageBase(t)
 const unsafe = [...rejectedFiles,'javascript:alert(1)','data:text/html,hello','vbscript:msgbox(1)']
 for (const url of unsafe) {
   const html = assertNoResource('[unsafe](<'+url+'>)')
   assert.ok(html.includes('unsafe [blocked]'),url)
   assertNoResource('![unsafe](<'+url+'>)')
 }
 assertNoResource('[ref][bad] ![remote][bad]\n\n[bad]: file://evil.com/a.png')
})
test('NUL and encoded replacement characters cannot become local file targets',t=>{
 setImageBase(t)
 for (const prefix of ['D:/','./__sd_drive__/D:/']) {
   for (const char of ['\x00','%EF%BF%BD']) {
     const path = prefix+'a'+char+'b'
     assert.equal(fileTarget(path+'.ts','D:/agents'),undefined,path)
     assert.equal(fileTarget(path+'.png','D:/agents'),undefined,path)
     assertNoResource('[x]('+path+'.ts)')
     assertNoResource('![x]('+path+'.png)')
   }
 }
})
test('forged drive markers and dot segments cannot produce a network target',t=>{
 setImageBase(t)
 for (const prefix of [
   './__sd_drive__//././/server/share/','./__sd_drive__//server/share/',
   './__sd_drive__/foo/','./__sd_drive__/C%3A/','./__sd_drive__/D:%2F',
   './__sd_drive__/%2Fserver/share/','./__sd_drive__/D:/././/server/share/',
 ]) {
   const path = prefix+'x'
   assert.equal(fileTarget(path+'.ts','D:/agents'),undefined,prefix)
   assertNoResource('[x]('+path+'.ts)')
   assertNoResource('![x]('+path+'.png)')
 }
 for (const path of ['./__sd_drive__/foo','/.//server/share/x.ts','/././/server/share/x.png','D:/a%C2%85b.ts'])
   assert.equal(fileTarget(path,'D:/agents'),undefined,path)
 for (const cwd of ['/././/server/share','D:/a\x85b','D:/a/../b'])
   assert.equal(fileTarget('x.ts',cwd),undefined,cwd)
})
test('protected drive destinations reject ambiguous paths and fragments before decoding',t=>{
 setImageBase(t)
 const prefix = './__sd_drive__/D:/'
 for (const tail of [
   'a%2Fb.ts','a%5Cb.ts','a%3A10','a%7Cb.ts','a.png?%00',
   'a.ts#%ZZ','a.ts#section','a.ts#bad#L1','a//b.ts','a\\b.ts',
   'a%2fb.png','a%5cb.png','a.png%3a10','a%7cb.png','a.png#section',
   'a.png#bad#L1','a//b.png','a\\b.png','a.png#L1?x','a.png?x#L1',
 ]) {
   const url = prefix+tail
   assert.equal(fileTarget(url,'D:/agents'),undefined,url)
   assertNoResource('[x]('+url+')')
   assertNoResource('![x]('+url+')')
 }
 for (const url of ['#L1','src/x.ts?','src/x.ts#','a|b.ts','a\uFFFDb.ts','./%5F_sd_drive__/D:/a.ts'])
   assert.equal(fileTarget(url,'D:/agents'),undefined,url)
 assert.deepEqual(fileTarget(prefix+'a%2520%252F%252e%252e.ts#L12-L14'),
   {path:'D:/a%20%2F%2e%2e.ts',line:12,endLine:14})
})
test('Streamdown preserves literal percent escapes through the image API and openFile',t=>{
 setImageBase(t)
 const click = renderAndClick(t)
 for (const [md,path,options] of [
   ['![img](file:///D:/a.png#L1)','D:/a.png',{line:1}],
   ['![图](file:///D:/a%20b/图.png)','D:/a b/图.png'],
   ['![ref][pic]\n\n[pic]: file://localhost/tmp/a.png','/tmp/a.png'],
   ['![pic](file:///D:/%2520/%252F/%252e%252e/x.png)','D:/%20/%2F/%2e%2e/x.png'],
 ]) {
   const {html,opened} = click(md)
   const src = html.match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1]
   assert.equal(src,'https://example.test/sub/api/file?path='+encodeURIComponent(path),md)
   assert.equal(new URL(src).searchParams.get('path'),path,md)
   assert.deepEqual(opened,[[path,options]],md)
 }
})
test('streaming file links and images stay inert until the response settles',t=>{
 setImageBase(t)
 const click = renderAndClick(t)
 for (const partial of ['file:///C:/a','file:///C:/a%2','file:///C:/a.ts#L','file:///C:/a.ts#L10-']) {
   assertNoResource('[x]('+partial,'running')
   assertNoResource('[x]('+partial+')','running')
 }
 const link = '[x](file:///C:/a.ts#L10-L20)'
 assertNoResource(link,'running')
 assert.deepEqual(click(link).opened,[['C:/a.ts',{line:10}]])
 for (const partial of ['file:///D:/a%2','file:///D:/a%20b.p','file:///D:/a%20b.png'])
   assertNoResource('![pic]('+partial,'running')
 const image = '![pic](file:///D:/a%20b.png)'
 assertNoResource(image,'running')
 const {html,opened} = click(image)
 assert.ok(html.includes('src="https://example.test/sub/api/file?path=D%3A%2Fa%20b.png"'))
 assert.deepEqual(opened,[['D:/a b.png',undefined]])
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
test('linked images have one navigation target and failed images keep alt text',()=>{
 const html=render([text('[![示意图](https://example.org/p.png)](guide.md)')])
 assert.equal(html.match(/<(button|a) /g)?.length,1)
 assert.match(html,/<img /)
 assert.match(render([text('![备用描述](a.txt)')]),/图片不可用 · 备用描述/)
})
test('streaming, interruption and untrusted Markdown',()=>{
 assert.match(render([text('**正在生成')],'running'),/<strong/)
 assert.match(render([text('剩余')],'interrupted'),/已停止/)
 const html=render([text('<script>alert(1)</script>\n\n[no](javascript:alert)\n\n~~~html\n<img onerror="no">\n~~~')])
 assert.doesNotMatch(html,/<script|href="javascript:|<img onerror/)
})
test('reasoning, grouping, native attachment gallery and tool placement',()=>{
 const blocks=[{kind:'reasoning',text:'<signature>hidden</signature>thought'},text('answer'),{kind:'image'},{kind:'image'},{kind:'tool-call'}]
 assert.equal(visibleReasoning('<signature>incomplete'),'')
 assert.equal(parts(blocks,undefined,true).length,2)
 assert.doesNotMatch(render(blocks,'settled','response'),/thought/)
 const reason = render(blocks,'settled','reasoning')
 assert.match(reason,/thought/)
 assert.doesNotMatch(reason,/answer|signature/)
 assert.match(render(blocks),/conversation.images.content-2/)
})
