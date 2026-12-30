import Schema from '@deepseek-ai/schemastery'
import {download,manager} from './addons.js'
import {storage} from './storage.js'
import spec from './package.json' with {type:'json'}

export const Config = Schema.object({
  registry: Schema.string().default(''),
  enabled: Schema.array(Schema.string()).default([]).volatile()
})

export function apply(ctx,config) {
  const switches = {
    read:()=>config.enabled.get(),
    async save(enabled) {
      const editor = ctx.get('configEditor')
      const entry = ctx.fiber.entry
      if (!editor || !entry) throw Error('saveFailed')
      await editor.edit(entry,current=>({...current,enabled}))
    }
  }
  ctx.inject(['webServer','profileContext','dshPath'], web=>{
    const directory = web.dshPath('data','streamdown-renderer',web.profileContext.name)
    const store = storage(directory,import.meta.dirname,switches)
    // DSH resolves require.async relative to this package. Leave its other resources
    // with the built-in /plugins responder and its normal admission policy.
    const path = '/plugins/'+spec.name
    const addon = url=>url.pathname.startsWith(path+'/client.addon-')
    web.effect(()=>web.webServer.register({
      kind:'prefix', path,
      auth:({url})=>addon(url)?'required':'anonymous',
      async resource(request,peer) {
        const url = new URL(request.url)
        const missing = ()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
        if (!addon(url)) return web.get('clientModules')?.fetchBundle(request) ?? missing()
        if (!peer?.principal) return new Response(null,{status:403})
        const file = url.pathname.slice(path.length+1)
        const source = await store.module(file).catch(()=>null)
        if (!source) return missing()
        return new Response(source,{headers:{
          'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'private, no-store',
          'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'
        }})
      }
    }))
    web.effect(()=>web.webServer.register({
      kind:'exact', path:'/api/local-streamdown/addons', auth:'required',
      handler:manager(directory,name=>download(name,config.registry),switches,store)
    }))
  })
}
