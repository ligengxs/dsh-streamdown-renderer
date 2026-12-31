import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createRequire} from 'node:module'
import {h} from 'hastscript'
import {parts,visibleReasoning} from './src/content.js'
import {client,mountClient,setupClient,entry,locales,messages,settings,text,render,options} from './test/client-fixture.mjs'
import spec from './bundle/package.json' with {type:'json'}
import zh from './bundle/locale/zh.json' with {type:'json'}
import en from './bundle/locale/en.json' with {type:'json'}

test('factory and registration',()=>{
 assert.equal(spec.dsh.client.platform,'web')
 assert.equal(entry.name,'conversation.chat.node')
 assert.equal(entry.key,'assistant-step')
 assert.ok(entry.priority<0)
 assert.equal(settings.key,spec.name)
})
test('the shipped factory mounts the same slots and renders the same Markdown as the source',async t=>{
 setupClient(t)
 // The browser entity decoder creates its scratch element when the module loads.
 document.createElement = ()=>({})
 let bundle
 window.__ModuleLoader__ = {load(value){bundle=value}}
 await import('./bundle/client.js')
 assert.equal(bundle.id,spec.name)
 const app = bundle.factory(createRequire(import.meta.url))
 assert.deepEqual(app.inject,client.inject)
 const shipped = mountClient(app)
 assert.equal(typeof shipped.View,'function')
 assert.deepEqual(shipped.entry,entry)
 assert.deepEqual(shipped.settings,settings)
 assert.deepEqual(shipped.locales,locales)
 assert.equal(renderToStaticMarkup(createElement(shipped.Options,{t:key=>messages[key]})),options())
 const blocks = [text('> [!TIP]\n> **内容**\n\n[文件](main.js#L5)\n\n~~~js\nconst a = 1\n~~~')]
 for (const status of ['running','settled']) {
   const html = render(blocks,status)
   assert.match(html,/<aside[^>]*data-kind="tip">/)
   assert.match(html,/<aside[^>]*data-kind="tip">[^]*?<strong>内容<\/strong>[^]*?<\/aside>/)
   assert.match(html,/<div class="sdr-bar"[^>]*><span>js<\/span>/)
   if (status==='settled') assert.match(html,/<button class="sdr-file"[^>]*main\.js[^>]*>文件<\/button>/)
   else {
     assert.match(html,/<span>文件<\/span>/)
     assert.doesNotMatch(html,/<a\b|class="sdr-file"/)
   }
   assert.equal(render(blocks,status,undefined,undefined,shipped.View),html)
 }
})
test('both client locales cover the same controls and diagram description',()=>{
 assert.deepEqual(Object.keys(locales.zh).sort(),Object.keys(locales.en).sort())
 for (const labels of Object.values(locales)) assert.ok(labels.mermaid?.trim())
})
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
