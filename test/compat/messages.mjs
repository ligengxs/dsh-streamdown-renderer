import {createServer} from 'node:http'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {json} from 'node:stream/consumers'

function matchesPrompt(body,prompt) {
  if (!Array.isArray(body?.messages)) return false
  // rc.4 can append system updates after the user turn. Title requests quote
  // the prompt inside JSON, so only accept a complete user text block.
  const last = body.messages.findLast(message=>message?.role!=='system')
  if (last?.role!=='user') return false
  const {content} = last
  if (typeof content==='string') return content.trim()===prompt
  return Array.isArray(content) && content.some(block=>
    block?.type==='text' && typeof block.text==='string' && block.text.trim()===prompt)
}

export async function fixture() {
  let pending
  let count = 0
  const server = createServer(async (request,response)=>{
    if (request.url==='/models') {
      request.resume()
      response.writeHead(200,{'content-type':'application/json'})
      return response.end(JSON.stringify({data:[{id:'deepseek-flash'}]}))
    }
    if (!request.url.split('?')[0].endsWith('/messages') || request.method!=='POST') {
      request.resume()
      response.writeHead(404)
      return response.end()
    }
    const candidate = pending
    let body
    try { body = await json(request) }
    catch {
      response.writeHead(400)
      return response.end()
    }
    const match = candidate && candidate===pending && !candidate.complete &&
      !request.headers['x-deepseek-harness-compact'] && matchesPrompt(body,candidate.prompt)
    const id = ++count
    response.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'})
    function send(type,fields) {
      response.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n')
    }
    send('message_start',{message:{id:'msg_'+id,type:'message',role:'assistant',
      model:'deepseek-flash',content:[],stop_reason:null,usage:{input_tokens:5,output_tokens:0}}})
    send('content_block_start',{index:0,content_block:{type:'text',text:''}})
    const delta = text=>send('content_block_delta',{index:0,delta:{type:'text_delta',text}})
    delta(match ? '**Streamdown probe '+candidate.marker+'**' : 'Compatibility check')
    const complete = ()=>{
      if (match) delta('\n\n| Result |\n| --- |\n| Finished '+candidate.marker+' |')
      send('content_block_stop',{index:0})
      send('message_delta',{delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:16}})
      send('message_stop',{})
      response.end()
    }
    if (match) candidate.complete = complete
    else complete()
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return {
    origin:'http://127.0.0.1:'+server.address().port,
    arm(){
      if (pending) throw Error('Another probe is active')
      const prompt = 'Local compatibility probe '+randomUUID()
      const marker = randomUUID()
      const round = {prompt,marker}
      pending = round
      return {prompt,marker,finish(){
        if (pending!==round || !round.complete) throw Error('No matching synthetic request')
        pending = undefined
        round.complete()
      }}
    },
    get count(){return count},
    async close(){
      server.close()
      server.closeAllConnections()
      await once(server,'close')
    }
  }
}
