import {test,expect} from 'bun:test';
import {imageStickers,imageStickerLayout} from '../services/douyin/image-stickers.ts';
import {normalizeDouyinWork} from '../services/douyin/model.ts';
const sticker=(text:string,index=0)=>({image_index:index,tag_interaction:{title:text},track_info:JSON.stringify([{x:.1,y:.2,w:.5,h:.08,r:0,s:1}])});
test('image sticker indexes, encoding and per-image deduplication preserve the correct target',()=>{
 const a=sticker('甲'),b=sticker('乙',1);
 expect(imageStickers([a,b],[a],0).map(s=>s.text)).toEqual(['甲']);
 expect(imageStickers([a,b],[],1).map(s=>s.text)).toEqual(['乙']);
 expect(imageStickers([],[{...a,track_info:Buffer.from(a.track_info).toString('base64')}],0)[0]?.x).toBe(.1);
 expect(imageStickers([],[{...a,track_info:encodeURIComponent(a.track_info)}],0)[0]?.y).toBe(.2);
 const pixel={...a,track_info:JSON.stringify([{global_x:100,global_y:200,global_w:500,global_h:80,global_width:1000,global_height:1000}])};
 expect(imageStickers([],[pixel],0)[0]).toMatchObject({x:.1,y:.2,width:.5,height:.08});
});
test('malformed and oversized sticker geometry is ignored without losing source media',()=>{
 const a=sticker('甲');
 expect(imageStickers([],[{...a,track_info:'bad'},{...a,tag_interaction:{title:'x'.repeat(257)}},{...a,track_info:'[{"x":0,"y":0,"w":99,"h":1}]'}],0)).toEqual([]);
 const info=normalizeDouyinWork({aweme_id:'123',images:[{url_list:['https://p3-dy.byteimg.com/a.jpg']},{url_list:['https://p3-dy.byteimg.com/b.jpg']}],interaction_stickers:[a]});
 expect(info.media[0]?.stickers?.[0]?.text).toBe('甲');expect(info.media[1]?.stickers).toBeUndefined();expect(info.media).toHaveLength(2);
});

test('tag anchor orientation and indicator color survive parsing',()=>{
 const parsed=imageStickers([],[{...sticker('定位'),tag_interaction:{title:'定位',orientation:1},sticker_config:JSON.stringify({indicator_color:'#ff0022',opacity:.6})}],0)[0];
 expect(parsed).toMatchObject({orientation:1,style:{indicatorColor:'#ff0022',opacity:.6}});
});

test('sticker geometry rotates around the indicator and expands to the selected side',()=>{
 const base={text:'定位',x:.5,y:.5,width:.4,height:.13,rotation:.5,scale:1};
 expect(imageStickerLayout(base,1000,1000)).toEqual({x:500,y:500,height:130,unit:5,dot:55,pill:330,pillX:55});
 expect(imageStickerLayout({...base,orientation:1},1000,1000).pillX).toBe(-385);
 expect(imageStickerLayout({...base,x:.5019,y:.5029,width:.01},1000,1000)).toMatchObject({x:501,y:502,pill:130});
});
