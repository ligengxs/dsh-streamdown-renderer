import {copyFile,mkdir,mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import spec from '../bundle/package.json' with {type:'json'}

// The host imports legacy addons from its own directory. Never use a developer's
// installed scripts as test inputs. Keep the copy under the repo for node_modules.
export async function isolatedHost(t) {
  await mkdir('.tmp',{recursive:true})
  const dir = await mkdtemp(resolve('.tmp/host-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const scripts = spec.files.filter(file=>file.endsWith('.js') && './'+file!==spec.exports['./client'])
  for (const file of ['package.json',...scripts])
    await copyFile(resolve('bundle',file),join(dir,file))
  const host = await import(pathToFileURL(join(dir,spec.exports['.'])).href)
  return {dir,host}
}

export async function requestHost(handler,headers={},kind='owner',method='POST') {
  let status,meta,body
  const peer = kind ? {principal:{kind}} : undefined
  await handler({headers,method},{
    writeHead(code,values) {status=code; meta=values},
    end(data) {body=data}
  },peer)
  return new Response(body,{status,headers:meta})
}

export async function callAction(handler,action,name,extra={},kind='owner') {
  const response = await requestHost(handler,{
    'x-streamdown-action':action,'x-streamdown-package':name,...extra
  },kind,action?'POST':'GET')
  return {status:response.status,data:await response.json()}
}
