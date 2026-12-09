// Serializable SHA-256 state for the existing scene-key JSON prefix. This is
// a storage index, not an authentication primitive. Keeping the exact byte
// stream preserves every legacy image key while allowing bounded appends.
const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2])
const W = new Uint32Array(64)
const rotate=(x,n)=>(x>>>n)|(x<<(32-n))
export class ScenePrefixHash {
 constructor(state){
  this.h=state?Uint32Array.from(state.h):new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19])
  this.tail=state?(Buffer.isBuffer(state.tail)?Buffer.from(state.tail):Buffer.from(state.tail,'base64')):Buffer.alloc(0)
  this.bytes=state?.bytes??0
 }
 clone(){
  const next=Object.create(ScenePrefixHash.prototype)
  next.h=new Uint32Array(this.h)
  next.tail=this.tail
  next.bytes=this.bytes
  return next
 }
 update(value){
  const input=Buffer.isBuffer(value)?value:Buffer.from(value)
  this.bytes+=input.length
  const bytes=this.tail.length?Buffer.concat([this.tail,input]):input
  const hArr=this.h
  let offset=0
  for(;offset+64<=bytes.length;offset+=64){
   for(let i=0;i<16;i++)W[i]=bytes.readUInt32BE(offset+i*4)
   for(let i=16;i<64;i++){
    const x=W[i-15],y=W[i-2]
    W[i]=(W[i-16]+(rotate(x,7)^rotate(x,18)^(x>>>3))+W[i-7]+(rotate(y,17)^rotate(y,19)^(y>>>10)))>>>0
   }
   let a=hArr[0],b=hArr[1],c=hArr[2],d=hArr[3],e=hArr[4],f=hArr[5],g=hArr[6],h=hArr[7]
   for(let i=0;i<64;i++){
    const t1=(h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+K[i]+W[i])>>>0
    const t2=((rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c)))>>>0
    h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0
   }
   hArr[0]=(hArr[0]+a)>>>0;hArr[1]=(hArr[1]+b)>>>0;hArr[2]=(hArr[2]+c)>>>0;hArr[3]=(hArr[3]+d)>>>0
   hArr[4]=(hArr[4]+e)>>>0;hArr[5]=(hArr[5]+f)>>>0;hArr[6]=(hArr[6]+g)>>>0;hArr[7]=(hArr[7]+h)>>>0
  }
  this.tail=offset===bytes.length?Buffer.alloc(0):Buffer.from(bytes.subarray(offset));return this
 }
 state(){return {h:Array.from(this.h),tail:this.tail.toString('base64'),bytes:this.bytes}}
 digest(suffix=''){
  const next=this.clone().update(suffix),length=next.bytes
  const padding=Buffer.alloc((64-((length+9)%64))%64+9)
  padding[0]=0x80;padding.writeBigUInt64BE(BigInt(length)*8n,padding.length-8)
  next.update(padding)
  let out=''
  for(let i=0;i<8;i++)out+=next.h[i].toString(16).padStart(8,'0')
  return out
 }
}
