import {HEX,SCHEMA,walk,describe,escapeHTML as esc} from "./core.js";
import {root,uid,url,bodyOf,read,upload,folder,format,snapshot,commit} from "./storage.js";
import {renderFloors} from "./preview.js";
const copy=v=>JSON.parse(JSON.stringify(v));
const aliases={"pf1e-animated-water":"animated-water","v11-animated-doors":"universal-animated-doors"};
const titles={levels:"Этажи и видимость", "animated-water":"Вода и погружение", "universal-animated-doors":"Окна и анимация дверей",
  [HEX]:"Регионы, гексы и травы","pf1e-ru-improvements":"Погода и настройки PF1","dd-import":"Настройки импорта"};
function cleanDocs(v){
  return walk(v,(value,path)=>{
    const k=path.at(-1);
    if(/^(password|apiKey|accessToken|refreshToken|secretKey)$/i.test(k))return undefined;
    if(!path.includes("flags") && !path.includes("system")){
      if(["_stats","permission","ownership"].includes(k))return undefined;
      if(k==="author"||k==="user"&&typeof value==="string"&&game.users.has(value))return undefined;
    }
    return value;
  });
}
function related(collection,ids,label){
  return [...new Set(ids.filter(Boolean))].map(id=>{
    const doc=collection.get(id);
    if(!doc) throw Error("Нет документа «"+label+"» с ID "+id+". Проверьте связи сцены.");
    return {...doc.toObject(),folder:null};
  });
}
async function captureHex(scene){
  const legacy=scene.flags?.[HEX]?.cells;
  const pack=game.packs.get("world."+HEX+"-gm");
  let state,custom=[];
  if(pack){
    const idx=await pack.getIndex();
    const get=async name=>{
      const row=idx.find(r=>r.name===name);
      if(!row)return;
      const doc=await pack.getDocument(row._id);
      const data=doc?.flags?.[HEX]?.state?.[0];
      if(!data) throw Error("Не удалось прочитать закрытые данные гексов "+name+".");
      return copy(data);
    };
    state=await get(scene._id);
    if(state||legacy)custom=(await get("custom-herbs"))?.entries??[];
  }
  if(!state&&legacy)state={cells:legacy};
  if(!state){
    if(scene.flags?.[HEX]?.view?.length) throw Error("Есть только открытые гексы. Восстановите библиотеку "+HEX+"-gm перед сохранением.");
    return null;
  }
  if(!Array.isArray(state.cells)) throw Error("Неподдерживаемый формат Hex-Investigation.");
  const ids=new Set(state.cells.flatMap(c=>(c.herbs||[]).map(h=>h.id)).filter(id=>id?.startsWith("custom-")));
  const herbs=custom.filter(h=>ids.has(h.id));
  if(herbs.length!==ids.size) throw Error("Не найдены шаблоны пользовательских трав в библиотеке ведущего.");
  return {state,herbs};
}
function resources(data){
  const deps=new Map(),assets=new Map(),paths=new Map(),external=new Set();
  function use(code,feature){
    const id=Object.hasOwn(aliases,code)?aliases[code]:code;
    if(["core","world","exportSource",game.system.id,"map-collection"].includes(id))return;
    const mod=game.modules.get(id);
    if(!deps.has(id)) deps.set(id,{id,title:mod?.title??id,version:mod?.version??null,features:[]});
    const arr=deps.get(id).features;
    if(!arr.includes(feature))arr.push(feature);
  }
  if(data.hex){
    use(HEX,titles[HEX]);use("perevod-pod-pyvo","Справочник трав");
    if(data.hex.state.cells.some(c=>c.herbs?.some(h=>h.source==="sc")))use("foundryvtt-simple-calendar","Сроки восстановления трав");
  }
  function local(src){
    if(/^(data:|mcfile:)/i.test(src))return src;
    if(!format.test(src)&&!/.+\.svg$/i.test(src)){
      if(/\.(?:png|webp|jpg|gif|webm|mp4|ogg|mp3|svg)[?#]/i.test(src)) throw Error("Сохраните ресурс локально без параметров ссылки — "+src.split(/[?#]/)[0]);
      return src;
    }
    let path=src.replace(/^\/+/,"");
    if(/^https?:\/\//i.test(src)){
      const u=new URL(src);
      if(u.origin!==location.origin) throw Error("Скопируйте внешний ресурс на сервер Foundry — "+u.pathname);
      path=u.pathname.slice(1);
    }
    const prefix=game.data.options?.routePrefix;
    if(prefix&&path.startsWith(prefix+"/"))path=path.slice(prefix.length+1);
    const [kind,pkg]=path.split("/");
    if(kind==="modules"&&pkg!=="map-collection"||kind==="systems"||kind==="icons"||kind==="ui"||kind==="sounds"){
      if(kind==="modules")use(pkg,"Файлы пакета");
      external.add(path); return path;
    }
    if(!format.test(path)||/[:*?]|(^|\/)\.\.(\/|$)/.test(path))throw Error("Замените неподдерживаемый путь или SVG на локальный ресурс — "+path);
    if(!paths.has(path)){
      const file=uid()+path.slice(path.lastIndexOf(".")).toLowerCase();
      assets.set(file,path);paths.set(path,file);
    }
    return "mcfile:"+paths.get(path);
  }
  walk(data,(v,p)=>{
    if(p.at(-1)==="flags"&&v) for(const id of Object.keys(v))use(id,titles[id]||"Данные документа "+p[0]);
    if(typeof v!=="string")return v;
    // Image Hover использует это значение для выбора стандартного портрета.
    if(v==="path/image.png"&&p.slice(-3).join(".")==="flags.image-hover.specificArt")return v;
    if(v.includes("<"))return v.replace(/\b(src|href|poster)=(["'])([^"']+)\2/gi,(_,attr,q,src)=>attr+"="+q+local(src)+q);
    return local(v);
  });
  data.external=[...external];data.files=[...assets.keys()];data.deps=[...deps.values()];
  return assets;
}
export async function collect(scene,tokens){
  const s=scene.toObject();
  if(!tokens)s.tokens=[];
  s.active=false;s.navigation=false;s.thumb=null;s.folder=null;
  const actors=related(game.actors,s.tokens.map(t=>t.actorId),"Актёр");
  const journals=related(game.journal,[s.journal,...s.notes.map(n=>n.entryId)],"Журнал");
  const playlists=related(game.playlists,[s.playlist],"Плейлист");
  for(const p of playlists){
    if(s.playlistSound)p.sounds=p.sounds.filter(x=>x._id===s.playlistSound);
    for(const sound of p.sounds)sound.playing=false;
  }
  const hex=await captureHex(s);
  const data=cleanDocs({schema:SCHEMA,scene:copy(s),actors,journals,playlists,hex,system:{id:game.system.id,version:game.system.version}});
  const assets=resources(data);
  return {s,data,assets};
}
export async function save({prev,name,types,scene,tokens},status){
  const base={id:prev?.id??uid(),rev:uid(),parent:prev?.rev,name,types};
  if(!scene)return commit([{...prev,...base}]);
  status("Проверка связанных документов");
  const {s,data,assets}=await collect(scene,tokens);
  if(data.external.some(p=>p.startsWith("modules/"))){
    const packages=[...new Set(data.external.filter(p=>p.startsWith("modules/")).map(p=>p.split("/")[1]))];
    const message="Файлы следующих пакетов останутся ссылками. На другом сервере потребуются эти пакеты.";
    if(!await Dialog.confirm({title:"Внешние ресурсы",content:"<p>"+message+"</p><p>"+esc(packages.join(", "))+"</p><b>Сохранить карту?</b>",defaultYes:false}))return false;
  }
  const info=describe(s,game.modules.get("levels")?.version);
  const {images,thumb}=await renderFloors(scene,s,info,status);
  if(scene._stats?.modifiedTime!==s._stats?.modifiedTime)throw Error("Сцена изменилась во время сохранения. Повторите попытку.");
  return snapshot({...base,info,tokens},data,images,thumb,assets,status);
}
// Hex-Investigation build 0.0.9 was released on GitHub as 0.6.1.
const supportedHexVersions=new Set(["0.0.9","0.6.1"]);
function warnings(data){
  const messages=[];
  for(const dep of data.deps){
    const mod=game.modules.get(dep.id);
    if(mod?.active&&mod.version===dep.version&&dep.version)continue;
    if(dep.id===HEX&&mod?.active&&supportedHexVersions.has(mod.version)&&supportedHexVersions.has(dep.version))continue;
    messages.push(dep.title+" ("+dep.id+"), исходная версия "+(dep.version||"неизвестна")+
      ", здесь "+(mod?mod.version+(mod.active?" — версия отличается":" — отключён"):"не установлен")+". Под вопросом — "+dep.features.join(", ")+".");
  }
  const system=data.system;
  if(system.id!==game.system.id||system.version!==game.system.version){
    const msg="Исходная система "+system.id+" "+system.version+", здесь "+game.system.id+" "+game.system.version+".";
    if(data.actors.length||data.scene.tokens.length) throw Error(msg+" Импорт с токенами остановлен. Используйте тот же выпуск системы или снимок без токенов.");
    messages.push(msg);
  }
  return messages;
}
async function prepareHex(data){
  if(!data.hex)return null;
  const mod=game.modules.get(HEX);
  if(!mod?.active||!supportedHexVersions.has(mod.version)||game.system.id!=="pf1"||!game.modules.get("perevod-pod-pyvo")?.active)return null;
  const adapter=await import(url("modules/"+HEX+"/scripts/vault.mjs"));
  await adapter.loadVault();adapter.requireLeader();
  const existing=adapter.read("custom-herbs")?.entries??[];
  const add=[];
  for(const h of data.hex.herbs){
    const old=existing.find(v=>v.id===h.id||v.source===h.source||v.name.toLowerCase()===h.name.toLowerCase());
    if(!old)add.push(h);
    else if(old.id!==h.id||old.source!==h.source||old.name!==h.name)throw Error("Конфликт пользовательской травы «"+h.name+"». Согласуйте справочники трав до импорта.");
  }
  return async scene=>{
    if(add.length)await adapter.storeHerbs(add,new Map(add.map(h=>[h.id,h])));
    await adapter.saveScene(scene,data.hex.state.cells,data.hex.state);
    if(JSON.stringify(adapter.read(scene.id)?.cells)!==JSON.stringify(data.hex.state.cells))
      throw Error("Не подтверждена запись гексов.");
  };
}
async function recoverFiles(data,status,thumb){
  const dest="map-collection-assets";
  await folder(dest);
  const localThumb=await upload(await read(root+"/"+thumb),uid()+".webp",dest);
  let i=0;
  const resources=new Map();
  for(const path of [...data.files,...data.external]){
    status("Проверка и перенос файлов",i++,data.files.length+data.external.length);
    if(data.files.includes(path)){
      const b=await read(root+"/"+path);
      const target=await upload(b,uid()+path.slice(16),dest);
      if((await read(target)).size!==b.size)throw Error("Файл записан не полностью — "+target);
      resources.set(path,target);
    }else{
      if(!/^(icons|sounds|ui|modules|systems)\/[^:?#]+$/i.test(path)||path.includes("..")||(!format.test(path)&&!path.endsWith(".svg")))throw Error("Недопустимый внешний путь — "+path);
      await read(path);
    }
  }
  walk(data,v=>typeof v==="string"?v.replace(/mcfile:([A-Za-z0-9]{16}\.[a-z0-9]+)/g,(_,name)=>{
    if(!resources.has(name))throw Error("Нет ресурса "+name);
    return resources.get(name);
  }):v);
  return localThumb;
}
function remap(data){
  const s=data.scene, map=new Map();
  const records=[["Scene",s],...data.actors.map(x=>["Actor",x]),...data.journals.map(x=>["JournalEntry",x]),...data.playlists.map(x=>["Playlist",x])];
  for(const [type,doc] of records){
    const old=doc._id;
    if(!/^[a-zA-Z0-9]{16}$/.test(old))throw Error("Неверный ID документа "+type);
    doc._id=uid();doc.folder=null;doc.ownership={default:0};
    map.set(type+"."+old,doc._id);
  }
  function link(type,id){
    if(!id)return null;
    const value=map.get(type+"."+id);
    if(!value)throw Error("Не восстановлена ссылка "+type+"."+id);
    return value;
  }
  s.journal=link("JournalEntry",s.journal);s.playlist=link("Playlist",s.playlist);
  for(const t of s.tokens){t.actorId=link("Actor",t.actorId);if(t.delta)t.delta._id=t._id;}
  for(const n of s.notes)n.entryId=link("JournalEntry",n.entryId);
  walk(data,v=>typeof v==="string"?v.replace(/\b(Scene|Actor|JournalEntry|Playlist)\.([a-zA-Z0-9]{16})\b/g,(old,type)=>map.has(old)?type+"."+map.get(old):old):v);
}
export async function restore(e,folderId,status){
  status("Проверка зависимостей");
  const data=cleanDocs(await bodyOf(e)), s=data.scene;
  const issues=warnings(data);
  const hex=await prepareHex(data);
  if(data.hex&&!hex) issues.push("Закрытые данные гексов останутся в коллекции. Для их восстановления нужен PF1 и Hex-Investigation 0.0.9 (на GitHub: 0.6.1) с его справочником.");
  if(issues.length&&!await Dialog.confirm({title:"Ограничения импорта",content:issues.map(i=>"<p>"+esc(i)+"</p>").join("")+"<b>Продолжить с ограничениями?</b>",defaultYes:false})) return;
  if(folderId&&game.folders.get(folderId)?.type!=="Scene")throw Error("Папка сцен недоступна.");
  remap(data);
  s.thumb=await recoverFiles(data,status,e.thumb);
  s.active=false;s.navigation=false;s.name=e.name;s.folder=folderId||null;
  const created=[];
  let hexStarted=false;
  try{
    async function create(type,source){
      const cls=CONFIG[type].documentClass;
      if(game.collections.get(type).has(source._id)) throw Error("Совпадение ID. Повторите импорт.");
      const doc=await cls.create(source,{keepId:true,keepEmbeddedIds:true,renderSheet:false});
      if(!doc)throw Error("Создание документа отменено — "+source.name);
      created.push(doc);
      if(doc.id!==source._id)throw Error("Изменился идентификатор документа "+source.name);
      return doc;
    }
    status("Создание связанных документов");
    for(const [type,docs] of [["Actor",data.actors],["JournalEntry",data.journals],["Playlist",data.playlists]])
      for(const doc of docs)await create(type,doc);
    status("Создание сцены и восстановление ссылок");
    const scene=await create("Scene",s);
    status("Проверка сцены");
    const out=scene.toObject();
    for(const k of ["walls","tiles","lights","notes","sounds","drawings","templates","tokens"]){
      if(out[k].length!==s[k].length||s[k].some(d=>!out[k].some(t=>t._id===d._id)))throw Error("Не совпадают объекты сцены — "+k);
    }
    for(const n of s.notes){
      const note=scene.notes.get(n._id);
      if(note.entryId!==n.entryId||n.pageId&&!game.journal.get(n.entryId)?.pages.has(n.pageId))throw Error("Не восстановлена страница журнала заметки "+n._id);
    }
    for(const t of s.tokens){
      const tok=scene.tokens.get(t._id);
      if(tok.actorId!==t.actorId||tok.x!==t.x||tok.y!==t.y||tok.actorLink!==t.actorLink||t.actorId&&!game.actors.has(t.actorId))
        throw Error("Проверьте токен «"+t.name+"».");
    }
    if(out.grid.size!==s.grid.size||out.grid.type!==s.grid.type||out.background.offsetX!==s.background.offsetX||out.background.offsetY!==s.background.offsetY)
      throw Error("Сетка сцены изменилась при импорте.");
    if(hex){status("Восстановление регионов и гексов");hexStarted=true;await hex(scene);}
    return {scene,limited:!!issues.length};
  }catch(err){
    const partial=[];
    if(!hexStarted){
      for(const doc of created.reverse())try{await doc.delete();}catch{partial.push(doc.name);}
    }else partial.push(...created.map(d=>d.name),"данные гексов");
    throw Error(err.message+(partial.length?" Частичный импорт — "+partial.join(", ")+". Проверьте созданные документы.": " Исходная сцена сохранена."),{cause:err});
  }
}
