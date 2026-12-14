// 分层光照 (stage-relight.md): the picture lit by its depth, normal and glow maps (asset relight) under a light the scene
// names (lease-scene.cjs leaseLightOf). One pass over the background sprite; the maps are sampled in the sprite's own texture
// coordinates (filterMatrix, as Pixi's displacement filter does). uMaps: x the maps' share (0 flat until they arrive, then
// 1), y the glow map's, z how much of the lit picture shows (0 the picture as it is), w the picture's aspect.
const RELIGHT_VERT = `attribute vec2 aVertexPosition;
uniform mat3 projectionMatrix;
uniform mat3 filterMatrix;
uniform vec4 inputSize;
uniform vec4 outputFrame;
varying vec2 vTextureCoord;
varying vec2 vFilterCoord;
void main(void) {
    vec2 position = aVertexPosition * max(outputFrame.zw, vec2(0.0)) + outputFrame.xy;
    gl_Position = vec4((projectionMatrix * vec3(position, 1.0)).xy, 0.0, 1.0);
    vTextureCoord = aVertexPosition * (outputFrame.zw * inputSize.zw);
    vFilterCoord = (filterMatrix * vec3(vTextureCoord, 1.0)).xy;
}`;
const RELIGHT_FRAG = `precision highp float;
varying vec2 vTextureCoord;
varying vec2 vFilterCoord;
uniform sampler2D uSampler;
uniform sampler2D uDepth;
uniform sampler2D uNormal;
uniform sampler2D uGlow;
uniform vec4 uMaps;
uniform vec4 uBase;
uniform vec3 uSun;
uniform vec4 uPoint;
uniform vec4 uPointColor;
uniform vec3 uVignetteColor;
void main(void) {
    vec4 src = texture2D(uSampler, vTextureCoord);
    if (src.a <= 0.0) { gl_FragColor = src; return; }
    vec3 base = src.rgb / src.a;
    vec2 st = clamp(vFilterCoord, 0.0, 1.0);
    vec3 c = texture2D(uNormal, st).rgb;
    vec3 n = normalize(mix(vec3(0.0, 0.0, 1.0), vec3(1.0 - 2.0 * c.r, 2.0 * c.g - 1.0, 2.0 * c.b - 1.0), uMaps.x));
    float near = mix(0.5, texture2D(uDepth, st).r, uMaps.x);
    vec3 col = base * uBase.x;
    vec3 sun = normalize(vec3(uSun.xy, 0.6));
    col *= 1.0 + uSun.z * (max(dot(n, sun), 0.0) - 0.5);
    col *= uBase.y >= 0.0 ? mix(vec3(1.0), vec3(1.12, 0.98, 0.78), uBase.y) : mix(vec3(1.0), vec3(0.82, 0.93, 1.15), -uBase.y);
    if (uPoint.w > 0.0) {
        vec3 p = vec3(st.x * uMaps.w, -st.y, near * 1.5), lp = vec3(uPoint.x * uMaps.w, -uPoint.y, uPoint.z * 1.5);
        vec3 lv = lp - p;
        float d2 = dot(lv, lv);
        float facing = mix(1.0, max(dot(n, lv * inversesqrt(max(d2, 1e-6))), 0.0), uMaps.x);
        col += (base * 0.75 + 0.12) * uPointColor.rgb * uPoint.w * facing / (1.0 + d2 / (uPointColor.a * uPointColor.a));
    }
    col += vec3(1.0, 0.72, 0.38) * texture2D(uGlow, st).r * uBase.z * uMaps.y * 0.9;
    float r = length((st - 0.5) * vec2(1.0, 0.8));
    col = mix(col, uVignetteColor, uBase.w * smoothstep(0.35, 0.85, r));
    col = col / (1.0 + max(col - 1.0, 0.0));
    col = mix(base, col, uMaps.z);
    gl_FragColor = vec4(col * src.a, src.a);
}`;
function createStageBackgroundLayers({matrix,ease,clamp,cover,transitionFrame,wipeRect,irisSize}) {
let disposed=false;const layers=new Set();
// The relight pass of one layer: set(light, maps, shown) each frame it may change; null light shows the picture as it is.
function relightFilter(PIXI,sprite,tune) {
    const white=PIXI.Texture.WHITE,spriteMatrix=new PIXI.Matrix();
    const filter=tune(new PIXI.Filter(RELIGHT_VERT,RELIGHT_FRAG,{filterMatrix:new PIXI.Matrix(),uDepth:white,uNormal:white,uGlow:white,
        uMaps:new Float32Array([0,0,0,1]),uBase:new Float32Array([1,0,0,0]),uSun:new Float32Array([0,1,0]),uPoint:new Float32Array([0.5,0.5,0.5,0]),
        uPointColor:new Float32Array([1,1,1,0.4]),uVignetteColor:new Float32Array([0,0,0])}));
    filter.apply=function(filterManager,input,output,clearMode){
        this.uniforms.filterMatrix=filterManager.calculateSpriteMatrix(spriteMatrix,sprite);
        filterManager.applyFilter(this,input,output,clearMode);
    };
    return {filter,set(light,maps,mapsShare,shown){
        const u=filter.uniforms,t=sprite.texture;
        u.uDepth=maps?.depth||white;u.uNormal=maps?.normal||white;u.uGlow=maps?.glow||white;
        u.uMaps[0]=maps?mapsShare:0;u.uMaps[1]=maps?.glow?mapsShare:0;u.uMaps[2]=shown;u.uMaps[3]=t.width/Math.max(1,t.height);
        u.uBase[0]=light.ambient;u.uBase[1]=light.warmth;u.uBase[2]=light.glow;u.uBase[3]=light.vignette;
        u.uSun[0]=light.sunX;u.uSun[1]=light.sunY;u.uSun[2]=light.sun;
        u.uPoint[0]=light.pointX;u.uPoint[1]=light.pointY;u.uPoint[2]=light.pointNear;u.uPoint[3]=light.point*(light.beat??1);
        u.uPointColor[0]=light.pointColor[0];u.uPointColor[1]=light.pointColor[1];u.uPointColor[2]=light.pointColor[2];u.uPointColor[3]=light.pointRadius*u.uMaps[3];
        u.uVignetteColor[0]=light.vignetteColor[0];u.uVignetteColor[1]=light.vignetteColor[1];u.uVignetteColor[2]=light.vignetteColor[2];
    },destroy(){filter.destroy();}};
}
function create({PIXI,screen,container,generated,tune,url,texture,plan,identity,scene,time,now,correction,grade,version}) {
    if(disposed)throw new Error('Background layers disposed');
    const sprite=new PIXI.Sprite(texture);
    const layer={identity,url,scene,time,texture,sprite,plan,start:now,mask:null,owned:url!=='',standIn:null,correction:null,relight:null,maps:null,mapsAt:0};
    let closed=false;
    // the layer's passes in order: its light, then its time correction
    function attach(){const list=[layer.relight?.filter,layer.correction].filter(Boolean);layer.sprite.filters=list.length?list:null;}
    // maps: {depth, normal, glow?} textures of this picture once they arrive (fading in over 400 ms), null none.
    // light: the stage's light this frame (backgrounds.cjs), null for the picture as it is.
    function setLight(light,maps,now){
        if(closed)return;
        if(maps!==layer.maps){layer.maps=maps;layer.mapsAt=now;}
        if(!light){if(layer.relight){layer.relight.destroy();layer.relight=null;attach();}return;}
        if(!layer.relight){layer.relight=relightFilter(PIXI,sprite,tune);attach();}
        layer.relight.set(light,layer.maps,clamp((now-layer.mapsAt)/400),1);
    }
    function setCorrection(to,grade,version,now,duration) {
        if(closed)return;
        const from=layer.standIn?layer.standIn.current:to;
        layer.standIn={grade,from,to,start:now,duration,current:from,settled:false,version};
    }
    function paintStandIn(layer, now) {
        const s = layer.standIn;
        if (s.settled) return;
        const t = s.duration > 0 ? clamp((now - s.start) / s.duration) : 1;
        s.current = matrix.mix(s.from, s.to, ease.inOutSine(t));
        s.settled = t >= 1;
        if (matrix.isIdentity(s.current)) { if (layer.correction) { layer.correction.destroy(); layer.correction = null; attach(); } return; }
        if (!layer.correction) { layer.correction = tune(new PIXI.filters.ColorMatrixFilter()); attach(); }
        layer.correction.matrix = s.current.slice();
    }
    function paintLayer(layer, now) {
        const W = screen.width, H = screen.height;
        paintStandIn(layer, now);
        const texture = layer.sprite.texture;
        const settle = 1 + 0.03 * (1 - ease.outCubic(clamp((now - layer.start) / 8000)));
        const fit = cover(texture.width, texture.height, W, H, 1.04 * settle);
        layer.sprite.scale.set(fit.scale); layer.sprite.position.set(fit.x, fit.y);
        let frame = null;
        if (layer.plan) {
            frame = transitionFrame(layer.plan, layer.plan.duration ? (now - layer.start) / layer.plan.duration : 1);
            layer.sprite.alpha = frame.incoming;
            if (layer.mask && frame.mask >= 0) {
                if (layer.plan.kind === "wipe") {
                    const rect = wipeRect(frame.mask, W, 0.25, layer.plan.direction);
                    layer.mask.position.set(rect.x, -H * 0.1);
                    layer.mask.scale.set(rect.flip * rect.width / generated.wipe.width, H * 1.2 / generated.wipe.height);
                } else {
                    const cx = W / 2, cy = H * 0.42, size = Math.max(1, irisSize(frame.mask, W, H, cx, cy, 0.78));
                    layer.mask.position.set(cx, cy); layer.mask.width = size; layer.mask.height = size;
                }
            }
        } else layer.sprite.alpha = 1;
        return frame;
    }

    function finish(){if(closed)return;layer.plan=null;if(layer.mask){layer.sprite.mask=null;layer.mask.destroy();layer.mask=null;}}
    function destroy(){
        if(closed)return;closed=true;layers.delete(layer);const errors=[];
        for(const release of [()=>layer.mask?.destroy(),()=>layer.correction?.destroy(),()=>layer.relight?.destroy(),()=>layer.sprite.destroy()])try{release();}catch(error){errors.push(error);}
        layer.mask=null;layer.correction=null;layer.relight=null;layer.maps=null;
        if(errors.length)throw new AggregateError(errors,'Background layer cleanup failed');
    }
    Object.assign(layer,{setCorrection,setLight,paint:now=>closed?null:paintLayer(layer,now),finish,destroy});
    try {
        setCorrection(correction,grade,version,now,0);
        if(plan.kind==='wipe'||plan.kind==='iris'){
            layer.mask=new PIXI.Sprite(plan.kind==='wipe'?generated.wipe:generated.iris);
            if(plan.kind==='iris')layer.mask.anchor.set(.5);
            container.addChild(layer.mask);sprite.mask=layer.mask;
        }
        container.addChild(sprite);layers.add(layer);return layer;
    }catch(error){try{destroy();}catch(cleanup){throw new AggregateError([error,cleanup],'Background layer setup failed');}throw error;}
}
return {create,dispose(){if(disposed)return;disposed=true;const errors=[];for(const layer of [...layers])try{layer.destroy();}catch(error){errors.push(error);}if(errors.length)throw new AggregateError(errors,'Background layers cleanup failed');}};
}
if(typeof module!=='undefined'&&typeof window==='undefined')module.exports={createStageBackgroundLayers};
