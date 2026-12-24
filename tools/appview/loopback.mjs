import net from 'node:net'

// The upstream test servers default to all interfaces. Restrict this process to loopback.
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof options === 'object' ? options.host : args[1]
  if (
    !options.path &&
    host &&
    typeof host === 'string' &&
    !['127.0.0.1', 'localhost', '::1'].includes(host)
  )
    throw Error('nonlocal ' + host)
  return connect.apply(this, args)
}
const listen = net.Server.prototype.listen
net.Server.prototype.listen = function (...args) {
  if (typeof args[0] === 'number') {
    if (typeof args[1] === 'string') args[1] = '127.0.0.1'
    else args.splice(1, 0, '127.0.0.1')
  } else if (args[0]?.port !== undefined)
    args[0] = { ...args[0], host: '127.0.0.1' }
  else throw Error('unexpected listener')
  return listen.apply(this, args)
}
