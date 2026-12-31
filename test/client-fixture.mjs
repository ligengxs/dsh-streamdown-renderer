import {mkdir,writeFile,unlink} from 'node:fs/promises'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {build} from 'esbuild'

const compiled = await build({
  stdin:{resolveDir:process.cwd(),contents:`
    export * from './src/client.jsx'
    export {layout} from './src/markdown.jsx'
    export * from './src/addons.js'
  `},
  bundle:true,format:'esm',platform:'node',packages:'external',loader:{'.css':'text'},write:false
})
await mkdir('.tmp',{recursive:true})
const file = '../.tmp/test-'+process.pid+'.mjs'
const url = new URL(file,import.meta.url)
await writeFile(url,compiled.outputFiles[0].text,{flag:'wx'})
let client
try {client = await import(file)} finally {await unlink(url)}

export function mountClient(app) {
 const slots = {}
 const ctx = {
   effect(){},
   locale:{register(ns,labels){if (ns==='local-streamdown') slots.locales=labels}},
   slots:{inject(key,fn){fn()},register(options,component){
     if (options.name==='plugins.bundle.config') {slots.settings=options;slots.Options=component}
     if (options.name==='conversation.chat.node') {slots.entry=options;slots.View=component}
   }}
 }
 app.apply(ctx)
 return {ctx,...slots}
}

const {ctx,entry,View,locales,settings,Options} = mountClient(client)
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
const options = (labels=messages)=>renderToStaticMarkup(createElement(Options,{t:key=>labels[key]}))

export {client,ctx,entry,View,locales,messages,settings,Options,text,render,options}

export function clientState(app) {
 let result
 renderToStaticMarkup(createElement(()=>{result=app.useAddons();return null}))
 return result
}

export function setupClient(t) {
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
