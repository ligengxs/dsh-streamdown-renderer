import {manager} from './addons.js'

export function apply(ctx) {
  ctx.inject(['webServer'], web=>{
    web.effect(()=>web.webServer.register({
      kind:'exact', path:'/api/local-streamdown/addons', auth:'required',
      handler:manager(import.meta.dirname)
    }))
  })
}
