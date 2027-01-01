import {inflateSync, deflateSync, crc32} from 'node:zlib'
import {pngSize} from '../../packages/dsh-asset-library/lib/pack-v2/media.js'

function resampleAxis(src, sw, sh, dw, horizontal) {
  const n = horizontal ? sw : sh, lines = horizontal ? sh : sw, out = new Float32Array((horizontal ? dw * sh : sw * dw) * 4)
  const scale = n / dw, support = Math.max(1, scale)
  for (let i = 0; i < dw; i++) {
    const center = (i + 0.5) * scale - 0.5, lo = Math.max(0, Math.floor(center - support)), hi = Math.min(n - 1, Math.ceil(center + support))
    const weights = []
    let total = 0
    for (let j = lo; j <= hi; j++) {
      const w = Math.max(0, 1 - Math.abs(j - center) / support)
      weights.push(w); total += w
    }
    for (let line = 0; line < lines; line++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let j = lo, k = 0; j <= hi; j++, k++) {
        const w = weights[k]
        if (!w) continue
        const s = (horizontal ? line * sw + j : j * sw + line) * 4
        r += src[s] * w; g += src[s + 1] * w; b += src[s + 2] * w; a += src[s + 3] * w
      }
      const d = (horizontal ? line * dw + i : i * sw + line) * 4
      out[d] = r / total; out[d + 1] = g / total; out[d + 2] = b / total; out[d + 3] = a / total
    }
  }
  return out
}
function resizeImage(image, width, height) {
  if (image.width === width && image.height === height) return { width, height, data: new Uint8ClampedArray(image.data) }
  const pre = new Float32Array(image.data.length)
  for (let i = 0; i < pre.length; i += 4) { const a = image.data[i + 3] / 255; pre[i] = image.data[i] * a; pre[i + 1] = image.data[i + 1] * a; pre[i + 2] = image.data[i + 2] * a; pre[i + 3] = image.data[i + 3] }
  const tmp = resampleAxis(pre, image.width, image.height, width, true)
  const res = resampleAxis(tmp, width, image.height, height, false)
  const out = { width, height, data: new Uint8ClampedArray(width * height * 4) }
  for (let i = 0; i < res.length; i += 4) {
    const a = res[i + 3], k = a > 0 ? 255 / a : 0
    out.data[i] = res[i] * k; out.data[i + 1] = res[i + 1] * k; out.data[i + 2] = res[i + 2] * k; out.data[i + 3] = a
  }
  return out
}

const unsupported = () => { throw Object.assign(new Error('此图片需要非交错、8/16 bit PNG；请先通过普通图片导入转换'), {code:'UNSUPPORTED_IMAGE'}) }
const paeth = (a,b,c) => { const p = a+b-c, x = Math.abs(p-a), y = Math.abs(p-b), z = Math.abs(p-c); return x <= y && x <= z ? a : y <= z ? b : c }
function chunk(type, bytes) {
  const result = Buffer.alloc(bytes.length + 12)
  result.writeUInt32BE(bytes.length); result.write(type,4); bytes.copy(result,8)
  result.writeUInt32BE(crc32(result.subarray(4,-4)),result.length-4)
  return result
}
/** Byte-aligned PNG pixels, no resampling/model/dependency. Candidate ingress checks structure. */
function decode(bytes) {
  pngSize(bytes)
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20), depth = bytes[24], color = bytes[25]
  const channels = {0:1,2:3,4:2,6:4}[color]
  if (![8,16].includes(depth) || !channels || bytes[28] !== 0) unsupported()
  const bpp = channels * depth / 8, stride = width*bpp, blocks = [], ancillary = []
  for (let p = 8; p < bytes.length;) {
    const n = bytes.readUInt32BE(p), type = bytes.toString('ascii',p+4,p+8)
    if (type === 'IDAT') blocks.push(bytes.subarray(p+8,p+8+n))
    if (['gAMA','cHRM','iCCP','sRGB','tRNS'].includes(type)) ancillary.push(bytes.subarray(p,p+n+12))
    p += n+12
  }
  const raw = inflateSync(Buffer.concat(blocks),{maxOutputLength:(stride+1)*height})
  if (raw.length !== (stride+1)*height) unsupported()
  const pixels = Buffer.alloc(stride*height)
  for (let y = 0; y < height; y++) {
    const offset = y*(stride+1), filter = raw[offset]
    if (filter > 4) unsupported()
    for (let x = 0; x < stride; x++) {
      const pos = y*stride+x, a = x >= bpp ? pixels[pos-bpp] : 0, b = y ? pixels[pos-stride] : 0, c = y && x >= bpp ? pixels[pos-stride-bpp] : 0
      pixels[pos] = (raw[offset+1+x] + (filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? Math.floor((a+b)/2) : paeth(a,b,c))) & 255
    }
  }
  return {pixels,width,height,depth,color,bpp,stride,ancillary,header:bytes.subarray(16,29)}
}
function encodeRect(image,x,y,width,height) {
  const stride = width*image.bpp, raw = Buffer.alloc((stride+1)*height)
  for (let row = 0; row < height; row++) image.pixels.copy(raw,row*(stride+1)+1,(y+row)*image.stride+x*image.bpp,(y+row)*image.stride+(x+width)*image.bpp)
  const header = Buffer.from(image.header); header.writeUInt32BE(width); header.writeUInt32BE(height,4)
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),...image.ancillary,chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
}
export function cropAssetBackground(bytes) {
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20), unit = Math.floor(Math.min(width/16,height/9))
  if (!unit) unsupported()
  const w = unit*16, h = unit*9
  return w === width && h === height ? bytes : encodeRect(decode(bytes),Math.floor((width-w)/2),Math.floor((height-h)/2),w,h)
}
// A native-alpha close-up can fill more than half the border. Keep edge warnings,
// but require real clear space and no haze. Keyed pictures still need a clean border.
export function validAvatarCutout(result, keyed) {
  return keyed ? result.valid : result.clearBackground
}
export function sliceAssetAvatarSheet(bytes, emotionIds, {checks = {}, checkCutout = false, keyed = false} = {}) {
  const rows=Math.ceil(emotionIds.length/4),image = decode(bytes), width = Math.floor(image.width/4), height = Math.floor(image.height/rows)
  if (!width || !height || !rows || emotionIds.length>256 || image.width%4) unsupported()
  const side = Math.max(width,height), cells = [], dx = Math.floor((side-width)/2), dy = Math.floor((side-height)/2)
  const header = Buffer.from(image.header); header[8] = 8; header[9] = 6
  const square = pixels => ({...image,pixels,width:side,height:side,stride:side*4,bpp:4,header,ancillary:image.ancillary.filter(c => c.toString('ascii',4,8) !== 'tRNS')})
  for (const [index,id] of emotionIds.entries()) {
    if (!id) continue
    const pixels = Buffer.alloc(side*side*4)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const src = (Math.floor(index/4)*height+y)*image.stride+(index%4*width+x)*image.bpp, dst = ((dy+y)*side+dx+x)*4, step = image.depth/8
      const gray = [0,4].includes(image.color)
      pixels[dst] = image.pixels[src]; pixels[dst+1] = image.pixels[src+(gray ? 0 : step)]; pixels[dst+2] = image.pixels[src+(gray ? 0 : 2*step)]
      pixels[dst+3] = [4,6].includes(image.color) ? image.pixels[src+image.bpp-step] : 255
    }
    const raw = encodeRect(square(pixels),0,0,side,side)
    // Inspect the ORIGINAL cell: subsequent translation/padding must not hide clipped hair.
    const source = checkAssetImage(raw,'avatar',{slice:true,cellWidth:width,cellHeight:height})
    if (checkCutout && source.hasTransparency && !validAvatarCutout(cutout(pixels,width,height,side,dy*side+dx),keyed)) {
      source.hasTransparency = false
      source.warnings.push({code:'NO_TRANSPARENCY',severity:'warning',message:'头像原格仍带有背景，请重画或下载处理后单独导入'})
    }
    cells.push({id,pixels,raw,source})
  }
  // Grid slicing preserves pixels. Face positioning belongs exclusively to the
  // offline detector at avatar ingress, not an alpha-bounds silhouette proxy.
  return Object.fromEntries(cells.map(({id,raw,source})=>{checks[id]=source;return [id,raw]}))
}
// Whether a 立绘 has a transparent background, judged on the picture as it arrived (before alignment adds transparent
// padding). A background covers the canvas border; a figure covers a part of it where it reaches an edge (hair, feet, an
// elbow, or a half-length 立绘 cut off along the bottom), so the border must be at least half clear and the picture at
// least 5% clear. A haze (the translucent fog some channels leave above the head) is half see-through all along one side,
// where a figure is solid: no side may be mostly translucent. Contact with an edge is not a background: checkAssetImage
// reports it as EDGE_CONTACT.
export function checkSpriteCutout(bytes) {
  const {width,height,data} = decodeAssetRgba(bytes)
  return cutout(data,width,height,width,0)
}
function cutout(data,width,height,stride,offset) {
  const ring = Math.min(4,Math.ceil(Math.min(width,height)/2)), sides = [[0,0],[0,0],[0,0],[0,0]]
  let transparent = 0, border = 0, clearBorder = 0
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const alpha = data[(offset+y*stride+x)*4+3], clear = alpha <= VISIBLE_ALPHA_THRESHOLD
    if (clear) transparent++
    if (x<ring||y<ring||x>=width-ring||y>=height-ring) { border++; if (clear) clearBorder++ }
    ;[y<ring,y>=height-ring,x<ring,x>=width-ring].forEach((on,side) => { if (on) { sides[side][0]++; if (!clear && alpha < 200) sides[side][1]++ } })
  }
  const transparentFraction=transparent/(width*height), borderTransparentFraction=clearBorder/border
  const haze=sides.some(([all,translucent]) => translucent/all >= 0.5)
  const clearBackground = !haze && transparentFraction >= 0.05
  return {transparentFraction,borderTransparentFraction,haze,clearBackground,valid:clearBackground && borderTransparentFraction>=0.5}
}
// Places an adopted 立绘 on its canvas. The ruler (the default 差分's adopted 立绘) gives the canvas, the head-to-feet
// height and the feet line (a PNG: the caller converts another format); without one the picture keeps its own canvas, centred, feet at 0.99H. It never crops and
// never refuses: a figure that would leave the canvas is moved back in, and one too large for it is shrunk until it fits.
// Alpha bounds stand in for head and feet (no anatomy); the 编辑 tab's 「重新裁切…」 re-frames an adopted picture by hand.
export function alignAssetSprite(bytes, anchorBytes) {
  const box = checkAssetImage(bytes,'sprite').bbox
  if (!box) throw Object.assign(new Error('这张立绘是全透明的，里面没有人物，不能采用；请重画'),{code:'EMPTY_IMAGE'})
  const ruler = anchorBytes ? checkAssetImage(anchorBytes,'sprite') : null, image = decodeAssetRgba(bytes)
  const width = ruler?.width ?? image.width, height = ruler?.height ?? image.height, r = ruler?.bbox
  const scale = Math.min(r ? r.h/box.h : 1, width/box.w, height/box.h), within = (v,lo,hi) => Math.min(Math.max(v,lo),hi)
  const feet = within(r ? r.y+r.h : height*0.99, box.h*scale, height), centre = within(r ? r.x+r.w/2 : width/2, box.w*scale/2, width-box.w*scale/2)
  const dx = Math.round(centre-(box.x+box.w/2)*scale), dy = Math.round(feet-(box.y+box.h)*scale)
  if (scale === 1 && !dx && !dy && width === image.width && height === image.height) return bytes
  return encodeAssetRgba({width,height,data:placeSprite(image,scale,dx,dy,width,height).data})
}
// The picture scaled and moved onto a width × height canvas; `clipped` counts the visible pixels that fell outside it.
function placeSprite(image, scale, dx, dy, width, height) {
  const scaled = resizeImage(image,Math.max(1,Math.round(image.width*scale)),Math.max(1,Math.round(image.height*scale)))
  const data = new Uint8ClampedArray(width*height*4)
  let clipped = 0
  for (let y=0;y<scaled.height;y++) for (let x=0;x<scaled.width;x++) {
    const s=(y*scaled.width+x)*4,xx=x+dx,yy=y+dy
    if (xx<0||yy<0||xx>=width||yy>=height) { if (scaled.data[s+3]>VISIBLE_ALPHA_THRESHOLD) clipped++; continue }
    data.set(scaled.data.subarray(s,s+4),(yy*width+xx)*4)
  }
  return {data,clipped}
}
export function checkAssetImage(bytes,kind,{sheet = false, slice = false, cellWidth, cellHeight} = {}) {
  const warnings = [], warn = (code,message) => warnings.push({code,message,severity:'warning'})
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  const ratio = kind === 'background' && Math.abs(width/height-16/9)<0.06 ? 16/9 : sheet || ['background','settei','cg'].includes(kind) ? 1.5 : kind === 'sprite' ? 2/3 : 1
  // composed colour boards have character-specific dimensions, not a fixed generation aspect.
  if (!['identity-settei','settei'].includes(kind) && Math.abs(width/height-ratio) > 0.06) warn('ASPECT_MISMATCH','图片比例与请求不符')
  if (width < (slice ? 256 : 512) || height < (kind === 'sprite' ? 800 : slice ? 256 : 512)) warn('LOW_RESOLUTION','图片分辨率偏低')
  let image
  try { image = decode(bytes) } catch { warn('CHECK_UNAVAILABLE','此 PNG 编码不支持像素检查，请人工检查'); return {warnings,width,height} }
  const alphaOffset = [4,6].includes(image.color) ? image.bpp-image.depth/8 : -1
  const dx = Math.floor((width-cellWidth)/2), dy = Math.floor((height-cellHeight)/2)
  let transparent = 0, visible = 0, min = 255, max = 0, left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = y*image.stride+x*image.bpp, alpha = alphaOffset < 0 ? 255 : image.pixels[offset+alphaOffset]
    const insideCell = !slice || !cellWidth || x >= dx && x < dx+cellWidth && y >= dy && y < dy+cellHeight
    if (alpha < 250 && insideCell) transparent++
    if (alpha > VISIBLE_ALPHA_THRESHOLD) { visible++; left = Math.min(left,x); top = Math.min(top,y); right = Math.max(right,x); bottom = Math.max(bottom,y); min = Math.min(min,image.pixels[offset]); max = Math.max(max,image.pixels[offset]) }
  }
  if (!visible || !transparent && min === max) warn('EMPTY_IMAGE','图片为空或近似纯色，请检查')
  if (['sprite','avatar'].includes(kind)) {
    if (!transparent) warn('NO_TRANSPARENCY','未检测到有效透明背景；画出的棋盘格不算透明')
    // Avatar shoulders intentionally meet the bottom edge; hair and side edges should not.
    if (transparent && visible && (left <= 1 || top <= 1 || right >= width-2 || kind === 'sprite' && bottom >= height-2)) warn('EDGE_CONTACT','人物轮廓接触画布边缘，可能截断；采用前请检查')
  }
  if (slice && visible && cellWidth && cellHeight) {
    if (left <= dx+1 || top <= dy+1 || right >= dx+cellWidth-2 || bottom >= dy+cellHeight-2) warn('CELL_EDGE_CONTACT','头像触及原网格边缘，可能被切断；请人工检查')
  }
  return {warnings,width,height,hasTransparency:transparent > 0,visiblePixels:visible,bbox:visible ? {x:left,y:top,w:right-left+1,h:bottom-top+1} : null}
}

// one PNG codec for deterministic offline and in-app processing.
export function decodeAssetRgba(bytes) {
  const image = decode(bytes), data = new Uint8ClampedArray(image.width*image.height*4), step = image.depth/8
  for (let p=0; p<image.width*image.height; p++) {
    const s=p*image.bpp,d=p*4,gray=[0,4].includes(image.color)
    data[d]=image.pixels[s]; data[d+1]=image.pixels[s+(gray?0:step)]; data[d+2]=image.pixels[s+(gray?0:2*step)]
    data[d+3]=[4,6].includes(image.color)?image.pixels[s+image.bpp-step]:255
  }
  return {width:image.width,height:image.height,data}
}
export function encodeAssetRgba({width,height,data}) {
  const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6
  return encodeRect({width,height,pixels:Buffer.from(data),stride:width*4,bpp:4,header,ancillary:[]},0,0,width,height)
}

export const VISIBLE_ALPHA_THRESHOLD = 8
