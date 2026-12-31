import { preparePlates as archive } from './archive.js'
import { preparePlates as tarot } from './tarot.js'
import { preparePlates as watch } from './watch.js'
import { preparePlates as receipt } from './receipt.js'
import { preparePlates as newspaper } from './newspaper.js'
import { preparePlates as phone } from './phone.js'
import { preparePlates as scroll } from './scroll.js'
import { preparePlates as vitals } from './vitals.js'
import { engravings } from './engravings.js'

// 只接收数据。印版离开线程后是只读位图，动画缓冲区仍由各自的组件管理。
const universal = { archive, tarot, watch, receipt, newspaper, phone, scroll, vitals }
self.onmessage = ({ data }) => {
  const template = data.block.item.template
  const plates = data.props ? universal[template](data.props) : engravings[template](null, data)
  data.photo?.close()
  const sizes = {}
  const transfers = []
  for (const [key, canvas] of Object.entries(plates)) {
    if (!(canvas instanceof OffscreenCanvas)) continue
    const { w, h, d } = canvas
    if (w) sizes[key] = { w, h, d }
    plates[key] = canvas.transferToImageBitmap()
    transfers.push(plates[key])
  }
  self.postMessage({ plates, sizes }, transfers)
}
