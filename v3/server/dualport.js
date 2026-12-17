// Un solo puerto para HTTP y HTTPS: se mira el primer byte de cada conexion.
// Un saludo TLS empieza con 0x16; cualquier otra cosa es HTTP en claro.
import net from 'node:net'

export function dualPort(secure, plain) {
  return net.createServer(socket => {
    socket.on('error', () => {})
    socket.setTimeout(15_000, () => socket.destroy()) // quien conecta y no dice nada no se queda colgado
    socket.once('readable', () => {
      const first = socket.read(1)
      if (!first) return socket.destroy()
      socket.unshift(first)
      socket.setTimeout(0)
      ;(first[0] === 0x16 ? secure : plain).emit('connection', socket)
    })
  })
}
