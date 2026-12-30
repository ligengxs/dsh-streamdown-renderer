// Restrict outbound TCP in the disposable Web process. Keep local IPC available.
import {Socket} from 'node:net'
const connect = Socket.prototype.connect
Socket.prototype.connect = function (...args) {
  const [address,host] = Array.isArray(args[0]) ? args[0] : args
  const target = typeof address==='object' ? address.host : host
  if (typeof target==='string' && !['127.0.0.1','::1','localhost'].includes(target)) {
    throw Error('Only loopback connections are permitted in this test')
  }
  return connect.apply(this,args)
}
