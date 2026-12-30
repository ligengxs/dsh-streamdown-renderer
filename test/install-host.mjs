import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import spec from '../bundle/package.json' with {type:'json'}

export async function start(work) {
  const home = join(work,'dsh')
  const dir = join(home,'profiles','smoke')
  const installAnchor = join(process.env.DSH_INSTALL_DIR,'package.json')
  const app = createRequire(installAnchor)('@deepseek-ai/dsh-app-boot')
  const root = join(dir,'cordis.yml')
  const overlay = join(work,'manager.yml')
  await writeFile(root,'[]\n')
  await writeFile(overlay,`- insert:
      - id: plugin-manager
        name: '@deepseek-ai/dsh-plugin-manager'
        config:
          registry: https://registry.npmjs.org/
          fallbackRegistries: []
      - id: timer
        name: '@deepseek-ai/cordis-plugin-timer'
      - id: hmr
        name: '@deepseek-ai/dsh-hmr'
        config:
          root: []
  `)
  const profile = app.loadProfileDirectory('dsh',dir,installAnchor)
  const context = {
    name:'smoke', dir, home, installAnchor, cwd:work, startedBundles:profile.layers.map(layer=>layer.packageName),
    patchPath:profile.patchPath, overlayPaths:[overlay], telemetryDisabledEnv:'1'
  }
  const resolution = await app.createRuntimeResolution({installAnchor,profile,home})
  const ready = new Set()
  const routes = new Set()
  const ctx = await app.boot('dsh',root,app.readProfilePatches('dsh',context,profile),async host=>{
    host.provide('profileContext',context)
    assert.equal(host.dshPath('data','streamdown-renderer',context.name),join(home,'data','streamdown-renderer','smoke'))
    host.provide('appReady',{onReady(fn){ready.add(fn); return ()=>ready.delete(fn)}})
    host.provide('webServer',{register(route){
      routes.add(route)
      return ()=>{routes.delete(route)}
    }})
    await host.plugin(app.PluginPackages,{resolution})
  })
  for (const fn of ready) fn()
  // DSH 0.3.0-rc.4 projects Cordis's compile-time FiberState through the public inventory.
  async function observe() {
    const states = (await ctx.pluginManager.listPlugins()).filter(row=>row.moduleName===spec.name).map(row=>row.fiberPhase)
    const endpoints = [...routes].filter(route=>route.kind==='exact' && route.path==='/api/local-streamdown/addons')
    let status = null, body
    const route = endpoints[0]
    if (route) {
      try {
        await route.handler({method:'GET',headers:{}},{
          writeHead(code){status=code},
          end(data){body=JSON.parse(data)}
        },{principal:{kind:'owner'}})
      } catch {status='handler-error'}
    }
    return {states,routes:endpoints.length,auth:route?.auth,status,body}
  }
  return {ctx,observe,close:()=>ctx.fiber.dispose()}
}
