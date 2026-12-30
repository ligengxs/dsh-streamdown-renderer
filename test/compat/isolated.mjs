import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from './messages.mjs'

function start(bin,args,cwd,env) {
  const proc = spawn(process.execPath,[bin,...args],{
    cwd,env,detached:true,stdio:['ignore','pipe','pipe']
  })
  const exit = once(proc,'exit').then(([code])=>code)
  const stop = async()=>{
    const signal = name=>{
      try { process.kill(-proc.pid,name) }
      catch (error) { if (error.code!=='ESRCH') throw error }
    }
    if (!proc.pid) return
    signal('SIGTERM')
    await Promise.race([exit,delay(4000,null,{ref:false})])
    signal('SIGKILL')
    await exit
  }
  return {proc,exit,stop}
}

async function install(bin,cwd,env,archive,root,manifest) {
  const task = start(bin,['plugin','--profile','web','add',archive,'--ignore-scripts',
    '--store-dir='+join(root,'store'),'--registry=https://registry.npmjs.org/',
    '--config.fetch-retries=0'],cwd,env)
  let log = ''
  for (const stream of [task.proc.stdout,task.proc.stderr]) {
    stream.on('data',chunk=>{log=(log+chunk).slice(-4096)})
  }
  try {
    const code = await Promise.race([task.exit,delay(120000,'timeout',{ref:false})])
    if (code!==0) {
      const reason = log.match(/ERR_PNPM_[A-Z_]+|EAI_AGAIN|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|EACCES|EPERM/)?.[0]
      throw Error('DSH install failed ('+code+'): '+(reason || log.trim().slice(-600)))
    }
  } finally { await task.stop() }
  const pkg = join(env.DSH_HOME,'profiles/web/node_modules',manifest.name,'package.json')
  assert.deepEqual(JSON.parse(await readFile(pkg,'utf8')),manifest)
  console.log('PASS isolated Web profile installation')
}

async function checkHost(url) {
  const options = {redirect:'manual',signal:AbortSignal.timeout(10000)}
  const login = await fetch(url,options)
  const cookie = login.headers.get('set-cookie')?.split(';')[0]
  assert(cookie,'Test profile did not issue a browser cookie')
  const response = await fetch(new URL('/api/local-streamdown/addons',url),{
    ...options,headers:{cookie,origin:url.origin}
  })
  assert.equal(response.status,200,'Streamdown Host endpoint')
  assert.equal(response.headers.get('x-streamdown-access'),'write')
  assert(Array.isArray(await response.json()))
  console.log('PASS authenticated Host extensions list')
}

async function web(bin,cwd,env,patch,check) {
  const task = start(bin,['--profile','web','--patch',patch,
    '--host','127.0.0.1','--port','0','--no-open'],cwd,env)
  // The launch URL is private. Never relay CLI output or errors containing URLs.
  let stage = 'Web startup'
  task.proc.stderr.resume()
  try {
    const ready = new Promise(resolve=>{
      createInterface({input:task.proc.stdout}).on('line',line=>{
        const match = /^dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)$/.exec(line)
        if (match) resolve(new URL(match[1]))
      })
    })
    const url = await Promise.race([ready,task.exit,delay(60000,'timeout',{ref:false})])
    if (!(url instanceof URL)) throw Error('Web startup exit or timeout: '+url)
    stage = 'Host authentication'
    await checkHost(url)
    stage = 'browser'
    await check?.(url)
  } catch (error) {
    const reason = String(error.message).split('\n')[0]
    throw Error(stage+': '+(/https?:|token|cookie=/i.test(reason)?error.name:reason))
  } finally { await task.stop() }
}

export async function run({values,bin,manifest,bytes}) {
  const root = await mkdtemp(join(values.tmp,'streamdown-'))
  const cwd = join(root,'cwd')
  const env = {
    PATH:process.env.PATH, LANG:'C.UTF-8', CI:'true', NO_COLOR:'1', DSH_TELEMETRY_DISABLED:'1',
    HOME:join(root,'home'), DSH_HOME:join(root,'dsh'), TMPDIR:join(root,'tmp'),
    XDG_CACHE_HOME:join(root,'cache'), XDG_CONFIG_HOME:join(root,'config'),
    XDG_DATA_HOME:join(root,'data'), XDG_STATE_HOME:join(root,'state'), npm_config_cache:join(root,'npm'),
    npm_config_userconfig:'/dev/null', PNPM_HOME:join(root,'pnpm')
  }
  let source
  try {
    for (const dir of [cwd,env.HOME,env.TMPDIR]) await mkdir(dir)
    const archive = join(root,'bundle.tgz')
    await writeFile(archive,bytes)
    await install(bin,cwd,env,archive,root,manifest)
    // A fresh Web profile needs a workspace before the composer accepts input.
    // Keep it under this run even on hosts without xdg-user-dir.
    const patch = join(root,'workspace.yml')
    await writeFile(patch,JSON.stringify([{
      id:'workspace-controller',name:'@deepseek-ai/dsh-api-workspace-controller',
      config:{documentsDirectory:join(root,'Documents')}
    }]),{flag:'wx'})
    source = await fixture()
    const runtime = {...env, DEEPSEEK_BASE_URL:source.origin, DEEPSEEK_SEARCH_BASE_URL:source.origin,
      DEEPSEEK_API_KEY:'local-test-placeholder', NODE_OPTIONS:'--import='+new URL('./loopback.mjs',import.meta.url).href}
    const browser = values['host-only'] ? null : await import('./web.mjs')
    for (let pass=1;pass<=2;pass++) {
      console.log('Web boot '+pass)
      await web(bin,cwd,runtime,patch,browser && (url=>browser.check(url,source,values.browser,env)))
    }
    console.log(browser?'PASS Web restart and synthetic chat':'PASS Host restart. Browser skipped.')
  } finally {
    await source?.close()
    await rm(root,{recursive:true,force:true,maxRetries:3})
  }
}
