
type Row = Record<string, unknown>;
const row = (v: unknown): Row | undefined => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : undefined;
const num = (v: unknown) => (typeof v === 'number' || typeof v === 'string' && v.trim()) && Number.isFinite(Number(v)) ? Number(v) : undefined;
function structured(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  if (v.length > 32768) return;
  const candidates=[v];try{candidates.push(decodeURIComponent(v));}catch{}
  if (/^[A-Za-z0-9+/=]+$/.test(v)) candidates.push(Buffer.from(v,'base64').toString('utf8'));
  for(const text of candidates)try{return JSON.parse(text);}catch{}
}
function styleValue(v:unknown,keys:readonly string[],depth=0):unknown{const r=row(v);if(!r||depth>3)return;for(const k of keys)if(Object.hasOwn(r,k))return r[k];for(const c of Object.values(r)){const found=styleValue(c,keys,depth+1);if(found!==undefined)return found;}}
function stickerStyle(v:unknown){const parsed=structured(v);const color=(keys:readonly string[])=>{const x=styleValue(parsed,keys);return typeof x==='string'&&/^(?:#[a-f0-9]{3,8}|rgba?\([0-9.,% ]{1,50}\)|white|black|red|blue|yellow)$/i.test(x)?x:undefined;};const opacity=num(styleValue(parsed,['opacity'])),fontSize=num(styleValue(parsed,['fontSize','font_size']));return {color:color(['textColor','text_color','fontColor','font_color','color']),background:color(['backgroundColor','background_color','bgColor','bg_color','background']),opacity:opacity===undefined?undefined:Math.min(1,Math.max(0,opacity)),fontSize:fontSize&&fontSize>0&&fontSize<=512?fontSize:undefined};}
export interface ImageSticker { text:string; x:number; y:number; width:number; height:number; rotation:number; scale:number; style?: { color?:string; background?:string; opacity?:number; fontSize?:number } }
export function imageStickers(work:unknown,image:unknown,index:number):ImageSticker[]{
 const own=Array.isArray(image)?image:[],all=Array.isArray(work)?work:[];
 const out:ImageSticker[]=[],seen=new Set<string>();
 for(const v of [...own,...all.filter(v=>row(v)?.image_index===index)].slice(0,64)){
  const s=row(v),tag=row(s?.tag_interaction),custom=row(tag?.custom_tag);
  const text=typeof tag?.title==='string'?tag.title:custom?.name;
  if(typeof text!=='string'||!text.trim()||text.length>256||/[\p{Cc}\p{Cf}]/u.test(text))continue;
  const parsed=structured(s?.track_info),track=row(Array.isArray(parsed)?parsed[0]:parsed);if(!track)continue;
  const coordinate=(key:string,global:string,size:string)=>{const n=num(track[key])??num(track[global]),cap=num(track[size]);return n===undefined?undefined:cap&&Math.abs(n)>2?n/cap:n;};
  const x=coordinate('x','global_x','global_width'),y=coordinate('y','global_y','global_height'),width=coordinate('w','global_w','global_width'),height=coordinate('h','global_h','global_height');
  if(x===undefined||y===undefined||width===undefined||height===undefined||Math.abs(x)>2||Math.abs(y)>2||width<=0||width>2||height<=0||height>2)continue;
  const r=num(track.r)??0,scale=num(track.s)??1;if(Math.abs(r)>360||scale<=0||scale>8)continue;
  const sticker={text:text.trim(),x,y,width,height,rotation:Math.abs(r)<=2*Math.PI?r:r*Math.PI/180,scale,style:stickerStyle(s?.sticker_config)};
  const key=JSON.stringify(sticker);if(!seen.has(key)){seen.add(key);out.push(sticker);}
 }
 return out;
}
export async function composeImageStickers(bytes:Uint8Array,stickers:readonly ImageSticker[],signal?:AbortSignal,mode:'auto'|'gpu'='auto'){
 const [{loadImage},{renderPng},{builtinFontFallback,prepareBuiltinFonts}]=await Promise.all([import('skia-canvas'),import('@lotus-yunzai/skia'),import('../../../../packages/skia/builtin-fonts.ts')]);
 signal?.throwIfAborted();prepareBuiltinFonts();const image=await loadImage(Buffer.from(bytes));
 if(image.width*image.height>40000000)throw new Error('image_size_limit');
 const result=await renderPng(image.width,image.height,ctx=>{
  signal?.throwIfAborted();ctx.drawImage(image,0,0,image.width,image.height);
  for(const s of stickers){
   const w=s.width*image.width,h=s.height*image.height,dot=Math.max(9,h*.28),gap=Math.max(6,h*.22),pill=Math.max(1,w-dot-gap);
   ctx.save();ctx.translate((s.x+s.width/2)*image.width,(s.y+s.height/2)*image.height);ctx.rotate(s.rotation);ctx.scale(s.scale,s.scale);ctx.translate(-w/2,-h/2);
   ctx.fillStyle='#0009';ctx.beginPath();ctx.arc(dot/2,h/2,dot/2,0,Math.PI*2);ctx.fill();ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(dot/2,h/2,Math.max(3,h*.1),0,Math.PI*2);ctx.fill();
   ctx.globalAlpha=s.style?.opacity??1;ctx.fillStyle=s.style?.background??'#020617bf';ctx.beginPath();ctx.roundRect(dot+gap,h*.125,pill,h*.75,h*.375);ctx.fill();ctx.strokeStyle='#ffffff4d';ctx.lineWidth=2;ctx.stroke();
   let font=s.style?.fontSize===undefined?Math.min(h*.5,pill/Math.max(1,Array.from(s.text).length+2)):(s.style.fontSize<=2?s.style.fontSize*image.height:s.style.fontSize);ctx.font=`${Math.max(8,font)}px ${builtinFontFallback}`;ctx.fillStyle=s.style?.color??'#fff';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(s.text,dot+gap+pill/2,h/2,Math.max(1,pill-8));ctx.restore();
  }
 },mode,{renderScale:1,footer:false});signal?.throwIfAborted();return result;
}
