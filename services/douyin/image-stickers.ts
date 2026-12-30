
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
function stickerStyle(v:unknown){const parsed=structured(v);const color=(keys:readonly string[])=>{const x=styleValue(parsed,keys);return typeof x==='string'&&/^(?:#[a-f0-9]{3,8}|rgba?\([0-9.,% ]{1,50}\)|white|black|red|blue|yellow)$/i.test(x)?x:undefined;};const opacity=num(styleValue(parsed,['opacity'])),fontSize=num(styleValue(parsed,['fontSize','font_size']));return {color:color(['textColor','text_color','fontColor','font_color','color']),background:color(['backgroundColor','background_color','bgColor','bg_color','background']),indicatorColor:color(['indicatorColor','indicator_color','dotColor','dot_color']),opacity:opacity===undefined?undefined:Math.min(1,Math.max(0,opacity)),fontSize:fontSize&&fontSize>0&&fontSize<=512?fontSize:undefined};}
export interface ImageSticker { text:string; x:number; y:number; width:number; height:number; rotation:number; scale:number; orientation?:number; style?: { color?:string; background?:string; indicatorColor?:string; opacity?:number; fontSize?:number } }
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
  const sticker={text:text.trim(),x,y,width,height,rotation:Math.abs(r)<=2*Math.PI?r:r*Math.PI/180,scale,orientation:num(tag?.orientation)===1?1:0,style:stickerStyle(s?.sticker_config)};
  const key=JSON.stringify(sticker);if(!seen.has(key)){seen.add(key);out.push(sticker);}
 }
 return out;
}
export function imageStickerLayout(sticker:ImageSticker,width:number,height:number){
 const h=sticker.height*height,unit=h/26,dot=11*unit,pill=Math.max(h,sticker.width*width-14*unit);
 return {x:Math.floor(sticker.x*width),y:Math.floor(sticker.y*height),height:h,unit,dot,pill,
  pillX:sticker.orientation===1?-dot-pill:dot};
}
export async function composeImageStickers(bytes:Uint8Array,stickers:readonly ImageSticker[],signal?:AbortSignal,mode:'auto'|'gpu'='auto'){
 const [{loadImage},{renderPng},{builtinFontFallback,prepareBuiltinFonts}]=await Promise.all([import('skia-canvas'),import('@lotus-yunzai/skia'),import('../../../../packages/skia/builtin-fonts.ts')]);
 signal?.throwIfAborted();prepareBuiltinFonts();const image=await loadImage(Buffer.from(bytes));
 if(image.width*image.height>40000000)throw new Error('image_size_limit');
 const result=await renderPng(image.width,image.height,ctx=>{
  signal?.throwIfAborted();ctx.drawImage(image,0,0,image.width,image.height);
  for(const s of stickers){
   const {x,y,height:h,unit,dot,pill,pillX}=imageStickerLayout(s,image.width,image.height);
   ctx.save();ctx.translate(x,y);ctx.rotate(s.rotation);ctx.scale(s.scale,s.scale);ctx.globalAlpha=s.style?.opacity??1;
   ctx.fillStyle='#0005';ctx.beginPath();ctx.arc(0,0,dot/2,0,Math.PI*2);ctx.fill();
   ctx.fillStyle=s.style?.indicatorColor??'#fff';ctx.beginPath();ctx.arc(0,0,3*unit,0,Math.PI*2);ctx.fill();
   ctx.fillStyle=s.style?.background??'#0009';ctx.beginPath();ctx.roundRect(pillX,-h/2,pill,h,h/2);ctx.fill();
   ctx.strokeStyle='#ffffff33';ctx.lineWidth=unit;ctx.stroke();
   const font=s.style?.fontSize===undefined?h*.45:(s.style.fontSize<=2?s.style.fontSize*image.height:s.style.fontSize);
   ctx.save();ctx.beginPath();ctx.rect(pillX+4*unit,-h/2,pill-8*unit,h);ctx.clip();
   ctx.font=`${Math.max(8,font)}px ${builtinFontFallback}`;ctx.fillStyle=s.style?.color??'#fff';ctx.textAlign='center';ctx.textBaseline='middle';
   ctx.fillText(s.text,pillX+pill/2,-unit);ctx.restore();ctx.restore();
  }
 },mode,{renderScale:1,footer:false});signal?.throwIfAborted();return result;
}
