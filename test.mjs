import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {h} from 'hastscript'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {fileTarget,mediaUrl,parts,visibleReasoning} from './src/content.js'
import spec from './bundle/package.json' with {type:'json'}

let entry, View, messages, settings, Options
const compiled = await build({stdin:{contents:"export * from './src/client.jsx'; export * from './src/addons.js'",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',
  packages:'external',loader:{'.css':'text'},write:false})
import {manager,compileAddon} from './bundle/addons.js'
import {apply as register} from './bundle/index.js'
import {mkdir,mkdtemp,rm,writeFile,unlink,readdir} from 'node:fs/promises'
await mkdir('.tmp',{recursive:true})
const file = './.tmp/test-'+process.pid+'.mjs'
await writeFile(file,compiled.outputFiles[0].text,{flag:'wx'})
let client
try {client = await import(file)} finally {await unlink(file)}
const ctx = {
 effect(){},
 locale:{register(ns,m){if (ns==='local-streamdown') messages=m.zh}},
 slots:{inject(key,fn){fn()},register(options,component){
   if (options.name==='plugins.bundle.config') {settings=options;Options=component}
   else {entry=options;View=component}
 }}
}
client.apply(ctx)
const text = text=>({kind:'text',text})
function render(blocks,status='settled',groupPart) {
 return renderToStaticMarkup(createElement(View,{
   node:{data:{blocks,status,finalNode:{messageId:'m'}}},cwd:'D:/agents',groupPart,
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
const options = ()=>renderToStaticMarkup(createElement(Options,{t:key=>messages[key]}))
const rows = client.recommended.map(name=>({name,version:'1.0.0',file:name+'.js'}))
const source = {request:async()=>({rows}),load:row=>import(row.name)}
const toggle = id=>client.change('toggle','@streamdown/'+id,source)
test('reserved rows, custom install, independent switches and removal',async()=>{
 let installed = []
 const code = {type:'code-highlighter',highlight(){},supportsLanguage(){},getThemes(){}}
 const api = {request:async()=>({rows:installed}),load:async()=>({code})}
 await client.change(undefined,undefined,api)
 const html = options()
 assert.equal(html.match(/role="switch"/g)?.length,3)
 for(const word of ['中文排版','数学公式','Mermaid 图表','自定义包']) assert.ok(html.includes(word))
 assert.deepEqual(client.inject,['slots','locale'])
 const name = '@streamdown/code'
 installed = [{name,file:'code.js',version:'2.0.2'}]
 await client.change('install',name,api)
 assert.equal(options().match(/role="switch"/g).length,4)
 assert.doesNotMatch(options(),/aria-checked="true"/)
 await client.change('toggle',name,api)
 assert.match(options(),/aria-checked="true"/)
 await client.change('toggle',name,api)
 assert.match(options(),/卸载 @streamdown\/code/)
 assert.doesNotMatch(options(),/aria-checked="true"/)
 installed = []
 await client.change('uninstall',name,api)
 assert.equal(options().match(/role="switch"/g).length,3)
})
test('a fresh panel keeps the pending custom row without its input value',async()=>{
 const name = '@streamdown/code'
 const job = Promise.withResolvers()
 const api = {request:()=>job.promise}
 const pending = client.change('install',name,api)
 assert.equal(await client.change(undefined,undefined,api),false)
 for (let i=0;i<2;i++) {
   const panel = options()
   assert.match(panel,/安装中… @streamdown\/code/)
   assert.equal(panel.match(/role="switch"/g).length,4)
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
 assert.equal(options().match(/role="switch"/g).length,3)
 await client.change(undefined,undefined,api)
 assert.match(options(),/安装中… @streamdown\/math/)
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
 assert.match(panel,/安装失败/)
 assert.doesNotMatch(panel,/安装中/)
 assert.match(panel,/aria-busy="false"/)
 assert.equal(panel.match(/role="switch"/g).length,3)
})
test('Mermaid loads on demand only, with code fallback when off',async()=>{
 await client.change(undefined,undefined,source)
 const block=text('~~~mermaid\nflowchart TD\nA --> B\n~~~')
 assert.match(render([block]),/<code>flowchart TD/)
 await toggle('mermaid')
 assert.match(render([block],'running'),/<pre/)
 assert.match(render([block]),/正在绘制图表/)
 await toggle('mermaid')
 assert.match(render([block]),/<code>flowchart TD/)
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
test('host registers an authenticated route and only accepts owner requests for scoped npm names',async t=>{
 let route
 register({inject(keys,fn){fn({effect:fn=>fn(),webServer:{register:r=>{route=r}}})}})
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
 assert.match(result.data[0].file,/^client\.addon-cjk\.1\.0\.8\./)
 assert.deepEqual(await call('install',name),result)
 assert.deepEqual(await call(),result)
 assert.deepEqual((await call('uninstall',name)).data,[])
 assert.deepEqual(await readdir(dir),[])
 const fresh = await call('install',name)
 assert.notEqual(fresh.data[0].file,result.data[0].file)
 const old = await client.activate(fresh.data,[result.data[0].file])
 assert.deepEqual(old.active,[])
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
 assert.deepEqual(fileTarget('./__sd_drive__/D:/a%20b#L12-L14'),{path:'D:/a b',line:12})
 assert.equal(fileTarget('src/index.js:17','D:/agents').line,17)
 for (const href of ['javascript:x','//test/x','data:x','file:///test','..%2Ftest','%00','%z'])
   assert.equal(fileTarget(href,'D:/a'),undefined)
 assert.equal(mediaUrl('https://test/sub/','D:/图.png'),'https://test/sub/api/file?path=D%3A%2F%E5%9B%BE.png')
})
test('CJK, table, drive path, code, math',async()=>{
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
