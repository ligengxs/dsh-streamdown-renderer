import test from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {decodeList} from '../src/addon-api.js'
import {change,useAddons} from '../src/addons.js'

function snapshot() {
  let state
  function Probe() {
    state = useAddons()
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return state
}

test('install errors stay with each package and a retry only clears its own issue',async()=>{
  const old = {name:'@streamdown/old',file:'old.js',enabled:true}
  const rows = [old]
  const plugin = {type:'cjk',remarkPlugins:[]}
  const source = {request:async()=>({rows:[...rows]}),load:async()=>plugin}
  await change(undefined,undefined,source)
  assert.equal(snapshot().rendering.plugins.cjk,plugin)
  const errors = ['downloadTimeout','npmUnavailable','compileFailed','invalidRegistry','notFound']
  const jobs = errors.map((error,i)=>({pending:'install',target:'@streamdown/sample'+i,error}))
  for (const job of jobs) {
    const failed = {request:async()=>decodeList(new Response(JSON.stringify(job.error),{status:500}))}
    assert.equal(await change('install',job.target,failed),false)
    const state = snapshot()
    assert.equal(state.pending,'')
    assert.equal(state.target,job.target)
    assert.equal(state.error,job.error)
    assert.deepEqual(state.issues[0],job)
    assert.deepEqual(state.rendering.active,[old.file])
    assert.equal(state.rendering.plugins.cjk,plugin)
  }
  for (const [i,job] of jobs.entries()) {
    rows.push({name:job.target,enabled:false})
    assert.equal(await change('install',job.target,source),true)
    assert.deepEqual(snapshot().issues,jobs.slice(i+1).reverse())
    assert.equal(snapshot().rendering.plugins.cjk,plugin)
  }
  assert.equal(snapshot().error,'')
})

test('unexpected responses do not become user-visible diagnostics',async()=>{
  const secret = 'https://user:secret@registry.invalid'
  const source = {request:async()=>{throw Error(secret)}}
  await change('install','@streamdown/unknown',source)
  assert.equal(snapshot().error,'reconnecting')
  for (let i=0;i<3;i++) await change(undefined,undefined,source)
  assert.equal(snapshot().error,'offline')
  assert.deepEqual(snapshot().issues,[])
  assert.ok(!JSON.stringify(snapshot()).includes(secret))
})
