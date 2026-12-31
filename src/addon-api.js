import {isPackageAction,validName} from '../bundle/catalog.js'

export function addonURL() {
  return new URL('api/local-streamdown/addons',document.baseURI)
}

export async function request(action,name,file,selected) {
  const url = addonURL()
  const options = action ? {method:'POST',headers:{
    'X-Streamdown-Action':action,'X-Streamdown-Package':name,
    ...(file && {'X-Streamdown-File':file,'X-Streamdown-Selection':selected.join(',')})
  }} : {}
  let response
  try {
    response = await fetch(url,{...options,signal:AbortSignal.timeout(action?210000:15000)})
  } catch (error) {
    // The host can finish a job after a browser or proxy drops the POST.
    if (action) return request()
    throw error
  }
  return decodeList(response)
}

export async function decodeList(response) {
  if (response.status===401) throw Error('signIn')
  if (response.status===403) throw Error('forbidden')
  if (response.status===404) throw Error('noRoute')
  const data = await response.json()
  if (!response.ok) throw Error(data)
  if (!Array.isArray(data)) throw Error('offline')
  const pending = response.headers.get('X-Streamdown-Action')
  const target = response.headers.get('X-Streamdown-Package')
  const remote = isPackageAction(pending) && validName(target) ? {pending,target} : null
  return {rows:data,remote,readOnly:response.headers.get('X-Streamdown-Access')!=='write'}
}
