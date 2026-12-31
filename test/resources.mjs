import {test} from 'node:test'
import assert from 'node:assert/strict'
import React,{createElement} from 'react'
import {fileTarget,mediaUrl,protectDrives} from '../src/content.js'
import {client,ctx,View,setupClient,render,text} from './client-fixture.mjs'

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
