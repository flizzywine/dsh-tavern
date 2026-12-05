import {fork, spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'

// The one way to use sharp from this package. The host already loads its own, differently versioned sharp/libvips
// (both are named libvips-42.dll), and two versions in one process break the host's image saving. A worker thread
// would still share the DLLs, so native image operations run outside the host; never import sharp here.
// The thumbnail cache serializes requests. Keep sharp loaded across adjacent misses,
// but release its process once the burst is over.
export function createThumbnailEncoder() {
  let child, idle
  function close() { clearTimeout(idle); child?.kill(); child = null }
  async function encode(bytes, size) {
    clearTimeout(idle)
    const worker = child ||= fork(fileURLToPath(new URL('./thumbnail-encoder.js', import.meta.url)), ['thumbnails'], {
      execArgv: [], serialization: 'advanced', windowsHide: true, stdio: ['ignore','ignore','ignore','ipc'],
      env: {...process.env, ELECTRON_RUN_AS_NODE: '1'}
    })
    try {
      return await new Promise((resolve, reject) => {
        const finish = (error, value) => {
          clearTimeout(timeout); worker.off('message', message); worker.off('exit', exit); worker.off('error', fail)
          if (error) reject(error); else resolve(value)
        }
        const message = reply => finish(reply.error ? new Error(reply.error) : null, reply.bytes)
        const fail = error => finish(error), exit = code => fail(new Error('Thumbnail encoder exited: ' + code))
        const timeout = setTimeout(() => fail(new Error('Thumbnail encoder timed out')), 30000)
        worker.once('message', message).once('exit', exit).once('error', fail)
        worker.send({bytes, size}, error => { if (error) fail(error) })
      })
    } catch (error) { close(); throw error }
    finally { if (child) idle = setTimeout(close, 10000).unref() }
  }
  return {encode, close}
}

export function runMediaEncoder(args, bytes, timeout) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./thumbnail-encoder.js', import.meta.url)), ...args.map(String)], {
      windowsHide:true, stdio:['pipe','pipe','pipe'], env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}, timeout
    })
    const output = [], errors = []
    child.stdout.on('data', chunk => output.push(chunk))
    child.stderr.on('data', chunk => errors.push(chunk))
    child.on('error', reject)
    child.stdin.on('error', reject)
    child.on('close', code => code === 0 ? resolve(Buffer.concat(output)) : reject(new Error(Buffer.concat(errors).toString() || 'Media encoder exited: ' + code)))
    child.stdin.end(bytes)
  })
}
