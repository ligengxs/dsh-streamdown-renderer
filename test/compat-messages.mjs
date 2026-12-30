import assert from 'node:assert/strict'
import test from 'node:test'
import {fixture} from './compat/messages.mjs'

const user = content=>({role:'user',content})
const text = value=>({type:'text',text:value})

test('only the current prompt releases its own streaming reply',async t=>{
  const source = await fixture()
  t.after(()=>source.close())
  function post(messages,headers={}) {
    return fetch(source.origin+'/v1/messages',{
      method:'POST',body:JSON.stringify({messages}),headers,signal:AbortSignal.timeout(3000)
    })
  }
  async function auxiliary(messages,headers) {
    const result = await (await post(messages,headers)).text()
    assert(result.includes('message_stop'))
    assert(!result.includes('Streamdown probe') && !result.includes('Finished'))
  }

  const first = source.arm()
  await auxiliary([user('unrelated')])
  await auxiliary([user([text('Generate the session title from this JSON array of human messages:\n'+
    JSON.stringify([{text:first.prompt}]))])])
  await auxiliary([user(first.prompt),{role:'assistant',content:'old'},user('new request')])
  await auxiliary([user('other'),{role:'system',content:first.prompt}])
  await auxiliary([user([{type:'tool_result',content:first.prompt}])])
  await auxiliary([user(first.prompt)],{'x-deepseek-harness-compact':'1'})
  assert.throws(first.finish,/No matching/)

  const stream = await post([user([text(first.prompt)]),{role:'system',content:'update'}])
  await auxiliary([user(first.prompt)])
  first.finish()
  const body = await stream.text()
  assert(body.includes('**Streamdown probe '+first.marker+'**'))
  assert(body.includes('| Finished '+first.marker+' |'))

  const second = source.arm()
  assert(first.prompt!==second.prompt && first.marker!==second.marker)
  await auxiliary([user(first.prompt)])
  assert.throws(second.finish,/No matching/)
  const next = await post([user(second.prompt)])
  assert.throws(first.finish,/No matching/)
  second.finish()
  const reply = await next.text()
  assert(!reply.includes(first.marker))
  assert(reply.includes('**Streamdown probe '+second.marker+'**'))
  assert(reply.includes('| Finished '+second.marker+' |'))
})
