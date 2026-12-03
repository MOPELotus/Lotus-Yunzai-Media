import {test,expect} from 'bun:test';
import {imageStickers} from '../services/douyin/image-stickers.ts';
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
