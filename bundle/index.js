import Schema from '@deepseek-ai/schemastery'
import {manager} from './addons.js'

export const Config = Schema.object({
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
  ctx.inject(['webServer'], web=>{
    web.effect(()=>web.webServer.register({
      kind:'exact', path:'/api/local-streamdown/addons', auth:'required',
      handler:manager(import.meta.dirname,undefined,switches)
    }))
  })
}
