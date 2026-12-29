export const ID = "map-collection", HEX = "pf1e-hex-investigation", SCHEMA = 1;
export const sizes = ["Маленькая","Средняя","Большая"];
export const heights = ["Одноуровневая","Многоуровневая"];
export const grids = ["Без сетки","Квадратная","Гексы · нечётные ряды","Гексы · чётные ряды","Гексы · нечётные столбцы","Гексы · чётные столбцы"];
export const clean = s => String(s ?? "").normalize("NFC").trim().replace(/\s+/gu," ");
export const key = s => clean(s).toLocaleLowerCase("ru");
export const tags = list => [...new Set(list.map(key).filter(Boolean))];
export const collate = (a,b) => a.localeCompare(b,"ru",{numeric:true});
export function describe(s, levelsVersion) {
  const {width:w,height:h,grid:g} = s;
  if (![w,h,g?.size].every(n=>Number.isFinite(n)&&n>0) || !Number.isInteger(g.type) || !grids[g.type])
    throw Error("Не удалось определить размеры или PPI. Проверьте конфигурацию сетки сцены.");
  const ppi=g.size, step=g.type?ppi:100;
  let dx=step,dy=step;
  if(g.type>=2){
    // v11 HexagonalGrid.computeDimensions, шаг между центрами соседних рядов или колонок.
    const short=s.flags?.core?.legacyHex ? step*Math.sqrt(3)/2 : step;
    const long=short*Math.sqrt(3)/2;
    [dx,dy]=g.type>=4?[long,short]:[short,long];
  }
  const cw=w/dx,ch=h/dy, length=Math.max(cw,ch);
  const levels=s.flags?.levels?.sceneLevels;
  const bad=()=>{throw Error("Не распознаны этажи Levels. Откройте настройки этажей в Levels 4 для Foundry 11, проверьте границы и сохраните их.");};
  if(levels!=null && (!Array.isArray(levels) || (levels.length && levelsVersion && !/^4\./.test(levelsVersion)))) bad();
  const floors=levels?.length ? levels.map(row=>{
    if(!Array.isArray(row)||row.slice(0,2).some(v=>!clean(v))||![+row[0],+row[1]].every(Number.isFinite)||+row[1]<+row[0]) bad();
    return {lo:+row[0],hi:+row[1],name:clean(row[2])};
  }).sort((a,b)=>a.lo-b.lo) : [{name:"Основной этаж"}];
  return {w,h,cw,ch,ppi,step,grid:g.type,units:g.units,distance:g.distance,
    size:sizes[length<=25?0:length<=50?1:2],height:heights[Number(floors.length>1)],floors};
}
export function floorMatch(count,{mode="any",min="",max="",count:target=""}={}) {
  if(mode==="any") return true;
  if(mode==="equal") return count===Number(target);
  return count>=Number(min||1) && count<=(max===""?Infinity:Number(max));
}
export function search(entries,{name="",size=[],floors={},types=[],exact=false}={}) {
  const wanted=tags(types),title=key(name);
  return entries.filter(e=>
    (!title||(exact?key(e.name)===title:key(e.name).includes(title)))&&
    (!size.length||size.includes(e.info.size))&&floorMatch(e.info.floors?.length??1,floors))
    .map(e=>({e,n:wanted.filter(v=>e.types.includes(v)).length}))
    .filter(x=>!wanted.length||(exact?x.n===wanted.length:x.n>0))
    .sort((a,b)=>b.n-a.n||collate(a.e.name,b.e.name)||collate(a.e.id,b.e.id)).map(x=>x.e);
}
function distance(a,b){
  let row=Array.from({length:b.length+1},(_,i)=>i);
  for(const c of a){
    const next=[row[0]+1];
    for(let i=1;i<=b.length;i++) next[i]=Math.min(next[i-1]+1,row[i]+1,row[i-1]+Number(c!==b[i-1]));
    row=next;
  }
  return row[b.length];
}
export function suggest(list,query) {
  const q=key(query);
  return list.map(t=>{
    const v=key(t);
    const n=v===q?0:v.startsWith(q)?1:v.includes(q)?2:3+distance(v.slice(0,100),q.slice(0,100));
    return {t,n};
  }).filter(x=>x.n<=3+Math.max(1,Math.floor(q.length/3)))
    .sort((a,b)=>a.n-b.n||collate(a.t,b.t)).map(x=>x.t);
}
export function visible(tile,floor,bg=0) {
  if(tile.hidden) return false;
  if(floor.lo==null) return true;
  const f=tile.flags?.levels||{}, lo=f.rangeBottom??tile.elevation??-Infinity, hi=f.rangeTop??Infinity;
  if(!tile.overhead && f.rangeBottom==null && f.rangeTop==null) return floor.lo>=bg;
  if(f.isBasement && (floor.lo<lo || floor.lo>=hi)) return false;
  if(floor.lo<lo) return !!f.showIfAbove && floor.lo>=bg && lo-floor.lo<=(f.showAboveRange??Infinity);
  return floor.lo<hi || (!f.isBasement && !tile.roof && f.showIfAbove===true);
}
export function escapeHTML(s) {
  return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
export function walk(v,fn,path=[],depth=0){
  if(depth>100) throw Error("Слишком большая вложенность документа.");
  if(!v || typeof v!=="object") return fn(v,path);
  for(const k of Object.keys(v)){
    if(["__proto__","prototype","constructor"].includes(k)) throw Error("Недопустимый ключ документа.");
    v[k]=walk(v[k],fn,[...path,k],depth+1);
  }
  return fn(v,path);
}
