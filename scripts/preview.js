import {visible} from "./core.js";
import {url,readable} from "./storage.js";
function canvas2d(width,height){
  const c=document.createElement("canvas");
  c.width=Math.max(1,Math.round(width));c.height=Math.max(1,Math.round(height));
  return c.getContext("2d");
}
const blob=ctx=>new Promise((resolve,reject)=>ctx.canvas.toBlob(b=>b?resolve(b):reject(Error("Ошибка кодирования WebP.")),"image/webp",.9));
async function load(src){
  const video=/\.(mp4|webm|m4v|ogv)(?:[?#]|$)/i.test(src);
  const img=video?document.createElement("video"):new Image();
  img.crossOrigin="anonymous";
  if(video){img.muted=true;img.preload="auto";}
  await new Promise((ok,fail)=>{
    const error=()=>{clearTimeout(timer);fail(Error("Превью — не удалось открыть «"+readable(src)+"». Проверьте путь и формат файла."));};
    const timer=setTimeout(error,45000);
    img[video?"onloadeddata":"onload"]=()=>{clearTimeout(timer);ok();};
    img.onerror=error;
    img.src=/^(https?:|data:|blob:|\/)/i.test(src)?src:url(src);
  });
  return img;
}
function drawing(ctx,d){
  const {width:w,height:h,type,points=[]}=d.shape;
  ctx.save();ctx.translate(d.x+w/2,d.y+h/2);ctx.rotate(d.rotation*Math.PI/180);ctx.translate(-w/2,-h/2);
  ctx.beginPath();
  if(type==="e") ctx.ellipse(w/2,h/2,w/2,h/2,0,0,Math.PI*2);
  else if(points.length){for(let i=0;i<points.length;i+=2) ctx.lineTo(points[i],points[i+1]);}
  else ctx.rect(0,0,w,h);
  if(d.fillType){ctx.fillStyle=d.fillColor;ctx.globalAlpha=d.fillAlpha;ctx.fill();}
  if(d.strokeWidth){ctx.strokeStyle=d.strokeColor;ctx.lineWidth=d.strokeWidth;ctx.globalAlpha=d.strokeAlpha;ctx.stroke();}
  if(d.text){
    ctx.fillStyle=d.textColor;ctx.globalAlpha=d.textAlpha;ctx.font=d.fontSize+"px "+d.fontFamily;ctx.textAlign="center";
    ctx.fillText(d.text,w/2,h/2,w);
  }
  ctx.restore();
}
export async function renderFloors(scene,s,info,status){
  const {sceneX,sceneY}=scene.dimensions;
  const {w,h,floors}=info, scale=Math.min(1,2560/Math.max(w,h)), images=[];
  const bg=s.flags?.levels?.backgroundElevation??0;
  let thumb;
  for(const [i,f] of floors.entries()){
    status("Создание превью этажей",i,floors.length);
    const ctx=canvas2d(w*scale,h*scale);
    ctx.scale(scale,scale);
    ctx.fillStyle=s.backgroundColor||"#292826";ctx.fillRect(0,0,w,h);
    ctx.translate(-sceneX,-sceneY);
    async function paint(texture,x,y,width,height,rotation=0,alpha=1){
      if(!texture?.src)return;
      const img=await load(texture.src);
      ctx.save();
      ctx.translate(x+width/2,y+height/2);
      ctx.rotate((rotation+(texture.rotation||0))*Math.PI/180);
      ctx.scale(texture.scaleX??1,texture.scaleY??1);ctx.globalAlpha=alpha;
      ctx.drawImage(img,-width/2,-height/2,width,height);ctx.restore();
      if(img.tagName==="VIDEO"){img.removeAttribute("src");img.load();}
    }
    if(f.lo==null||f.lo>=bg)await paint(s.background,sceneX,sceneY,w,h);
    const tiles=s.tiles.filter(t=>visible(t,f,bg)).sort((a,b)=>(a.elevation??0)-(b.elevation??0)||a.sort-b.sort||a.z-b.z);
    const layer=async t=>paint(t.texture,t.x,t.y,t.width,t.height,t.rotation,t.alpha);
    for(const t of tiles.filter(t=>!t.overhead)) await layer(t);
    for(const t of tiles.filter(t=>t.overhead)) await layer(t);
    for(const d of s.drawings) if(visible({...d,overhead:true},f,bg)) drawing(ctx,d);
    for(const t of s.tokens){
      if(t.hidden||f.lo!=null&&(t.elevation<f.lo||t.elevation>f.hi))continue;
      await paint(t.texture,t.x,t.y,t.width*info.ppi,t.height*info.ppi,t.lockRotation?0:t.rotation,t.alpha);
    }
    if(s.foreground&&(f.lo==null||f.lo>=(s.foregroundElevation??bg)))
      await paint({src:s.foreground},sceneX,sceneY,w,h);
    images.push(await blob(ctx));
    if(!i){
      const size=Math.min(scale,420/Math.max(w,h)), small=canvas2d(w*size,h*size);
      small.drawImage(ctx.canvas,0,0,small.canvas.width,small.canvas.height);
      thumb=await blob(small);
    }
    ctx.canvas.width=1;
  }
  return {images,thumb};
}
