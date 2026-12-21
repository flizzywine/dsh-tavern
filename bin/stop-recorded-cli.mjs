// Entry point for bootstraps running before the downloaded app has dependencies.
import path from 'node:path'
import { stopRecordedService } from './service-stop.mjs'

try {
  if (process.argv.length !== 3 || !process.argv[2].trim()) throw new Error('缺少 CLI 安装目录。')
  await stopRecordedService({ home: path.resolve(process.argv[2]), host: 'cli' })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
