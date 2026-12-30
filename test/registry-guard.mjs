import {Socket} from 'node:net'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'

// npm goes through Socket.connect before lookup. Pass approved calls through unchanged.
export function loopback(connect,port,deny) {
  return function(...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0]
    if (options?.host!=='127.0.0.1' || Number(options.port)!==port || options.path) {
      deny()
      throw Error('Unexpected connection')
    }
    return connect.apply(this,args)
  }
}

const port = new URL(import.meta.url).searchParams.get('port')
if (port) {
  const mark = file=>writeFileSync(join(process.env.HOME,file),'1')
  Socket.prototype.connect = loopback(Socket.prototype.connect,Number(port),()=>mark('blocked'))
  // A launch must consume its own marker before the next npm process starts.
  writeFileSync(join(process.env.HOME,'loaded'),process.argv[2],{flag:'wx'})
}
