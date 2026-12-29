import {ID, SCHEMA, describe, tags, walk, clean} from "./core.js";
export const root="modules/"+ID+"/storage";
export const uid=()=>foundry.utils.randomID(16);
export const url=path=>foundry.utils.getRoute(path);
export const format=/\.(apng|avif|bmp|gif|jpe?g|png|tiff|webp|m4v|mp4|ogv|webm|aac|flac|m4a|mid|mp3|ogg|opus|wav|pdf)$/i;
const validId=s=>typeof s==="string"&&/^[a-zA-Z0-9]{16}$/.test(s);
const validFile=s=>validId(s?.split(".")[0])&&format.test(s)&&s.split(".").length===2;
const json=v=>new Blob([JSON.stringify(v)],{type:"application/json"});
export function readable(path){
  try{return decodeURIComponent(path);}catch{return path;}
}
export async function read(path){
  const res=await fetch(url(path),{cache:"no-store"});
  if(!res.ok||res.headers.get("content-type")?.includes("text/html")) throw Error("Не удалось открыть «"+readable(path)+"» (HTTP "+res.status+"). Проверьте путь к файлу.");
  const b=await res.blob();
  if(!b.size) throw Error("Пустой файл «"+readable(path)+"».");
  return b;
}
export async function upload(blob,name,dir=""){
  const file=new File([blob],name,{type:blob.type||CONST.UPLOADABLE_FILE_EXTENSIONS[name.split(".").at(-1)]});
  const result=dir?await FilePicker.upload("data",dir,file,{},{notify:false}):await FilePicker.uploadPersistent(ID,"",file,{},{notify:false});
  if(!result?.path || result.path!==(dir||root)+"/"+name) throw Error("Не удалось записать "+name+". Проверьте права загрузки и размер файла.");
  return result.path;
}
export async function folder(path){
  try{await FilePicker.browse("data",path);}
  catch{try{await FilePicker.createDirectory("data",path);}catch{await FilePicker.browse("data",path);}}
}
function validate(e){
  if(!validId(e.id)||!validId(e.rev)||!validFile(e.thumb)||!/^[a-zA-Z0-9]{16}\.json$/.test(e.body)||
    !clean(e.name)||!tags(e.types).length||!e.info?.floors?.length||e.previews.length!==e.info.floors.length||!e.previews.every(validFile))
    throw Error("Некорректная запись коллекции.");
}
export async function catalog(){
  if(!game.user.isGM) throw Error("Коллекция доступна только ведущему.");
  await folder(root);
  const list=await FilePicker.browse("data",root,{extensions:[".json"]});
  const files=list.files.filter(f=>/\/mc-[a-zA-Z0-9]{16}\.json$/.test(f));
  const history=[],removed=new Set();
  for(let i=0;i<files.length;i+=8){
    await Promise.all(files.slice(i,i+8).map(async f=>{
      const data=await (await read(f)).text();
      let batch;
      try{batch=JSON.parse(data);}
      catch(error){
        console.error("Map Collection",f,error);
        ui.notifications.warn("Пропущена повреждённая запись "+f.split("/").at(-1)+". Проверьте копию storage.");
        return;
      }
      if(batch.schema!==SCHEMA) throw Error("Неизвестная схема "+batch.schema+". Обновите модуль и сохраните копию storage.");
      for(const row of batch.entries){validate(row);history.push(row);}
      for(const row of batch.removed??[]){
        if(!validId(row.id)||!validId(row.rev))throw Error("Повреждена запись об удалении карты.");
        removed.add(row.id+":"+row.rev);
      }
    }));
  }
  // Разные авторы пишут независимые файлы. Конкурирующие ветви остаются доступными.
  const parents=new Set(history.map(e=>e.parent));
  // Исключаем удалённые версии только после подсчёта родителей, чтобы не открывать старый снимок.
  return buildCatalog(history.filter(e=>!parents.has(e.rev)&&!removed.has(e.id+":"+e.rev)));
}
function buildCatalog(entries){
  entries.sort((a,b)=>a.rev.localeCompare(b.rev));
  for(const e of entries) e.conflict=entries.some(t=>t!==e&&t.id===e.id);
  return {entries,types:tags(entries.flatMap(e=>e.types)).sort((a,b)=>a.localeCompare(b,"ru"))};
}
export async function commit(entries){
  entries.forEach(validate);
  const live=await catalog();
  for(const e of entries){
    if(e.parent?!live.entries.some(t=>t.rev===e.parent&&t.id===e.id):live.entries.some(t=>t.id===e.id))
      throw Error("Запись изменилась в другом окне. Обновите коллекцию и проверьте версии.");
  }
  await writeBatch({entries,tags:tags(entries.flatMap(e=>e.types))});
  // Запись уже прочитана и проверена. Сразу покажем её, даже если список файлов ещё не обновился.
  const replaced=new Set(entries.map(e=>e.parent));
  const db=buildCatalog([...live.entries.filter(e=>!replaced.has(e.rev)),...entries]);
  return {db,added:entries};
}
export async function removeEntries(entries){
  const removed=entries.map(({id,rev})=>({id,rev}));
  if(!removed.length||removed.some(e=>!validId(e.id)||!validId(e.rev))) throw Error("Неверный список карт.");
  const live=await catalog();
  const revisions=new Map(live.entries.map(e=>[e.rev,e.id]));
  if(removed.some(e=>revisions.get(e.rev)!==e.id))
    throw Error("Одна из карт уже удалена или изменена. Обновите коллекцию и проверьте выбор.");
  // Одна запись для всего списка. Параллельные версии и общие файлы сохраняются.
  await writeBatch({entries:[],tags:[],removed});
  const result=await catalog();
  const remaining=new Map(result.entries.map(e=>[e.rev,e.id]));
  if(removed.some(e=>remaining.get(e.rev)===e.id))
    throw Error("Сервер не подтвердил удаление. Обновите коллекцию.");
  return result;
}
async function writeBatch(batch){
  const bytes=json({schema:SCHEMA,...batch});
  const path=await upload(bytes,"mc-"+uid()+".json");
  if(await (await read(path)).text()!==await bytes.text()) throw Error("Не удалось подтвердить запись на сервере.");
}
export async function bodyOf(e){
  validate(e);
  const data=JSON.parse(await (await read(root+"/"+e.body)).text());
  checkBody(data,e);
  return data;
}
function checkBody(b,e){
  if(b.schema!==SCHEMA||!b.scene||!b.system?.id||!Array.isArray(b.playlists)||!Array.isArray(b.external)||!Array.isArray(b.deps)||!Array.isArray(b.files)||!b.files.every(validFile)||!Array.isArray(b.actors)||!Array.isArray(b.journals))
    throw Error("Повреждён снимок «"+e.name+"».");
  walk(b,v=>{
    if(typeof v==="string"&&/(?:<\s*(script|object|embed)\b|\son[a-z]+\s*=\s*["']|\bjavascript\s*:)/i.test(v))
      throw Error("Найден активный HTML в данных карты. Удалите скрипты перед переносом.");
    return v;
  });
  if(describe(b.scene).floors.length!==e.previews.length) throw Error("Не совпадают этажи и превью.");
}
export async function snapshot(base,body,previews,thumb,assets,status){
  const total=assets.size+previews.length+2;
  let n=0;
  async function put(blob,file){
    status("Сохранение файлов",n,total);
    const path=await upload(blob,file);
    if((await read(path)).size!==blob.size) throw Error("Не прошла проверка файла "+file);
    n++;return file;
  }
  // Отсутствующий ресурс не должен оставлять на сервере часть снимка.
  const sourceFiles=new Map();
  for(const [name,path] of assets){
    status("Проверка исходных файлов",sourceFiles.size,assets.size);
    sourceFiles.set(name,await read(path));
  }
  for(const [name,file] of sourceFiles){
    await put(file,name);
    sourceFiles.delete(name);
  }
  const images=[];
  for(const b of previews) images.push(await put(b,uid()+".webp"));
  const row={...base,previews:images,thumb:await put(thumb,uid()+".webp"),body:await put(json(body),uid()+".json")};
  await bodyOf(row);
  return commit([row]);
}
// Архив без путей файловой системы и без исполняемого содержимого.
// Первые 4 байта — размер JSON-оглавления, затем оглавление и последовательность Blob.
export async function pack(status){
  const {entries,types}=await catalog();
  const records=[],files=new Set();
  if(entries.some(e=>e.conflict)) throw Error("Есть параллельные версии. Сохраните резервную копию папки storage перед переносом.");
  for(const entry of entries){
    const body=await bodyOf(entry);
    records.push({entry,body});
    for(const f of [entry.thumb,...entry.previews,...body.files]) files.add(f);
  }
  const chunks=[],sizes=[];
  for(const f of files){
    status("Сборка архива",chunks.length,files.size);
    const b=await read(root+"/"+f);
    chunks.push(b);sizes.push([f,b.size]);
  }
  const header=json({kind:ID,schema:SCHEMA,records,types,sizes});
  const len=new DataView(new ArrayBuffer(4));len.setUint32(0,header.size);
  return new Blob([len,header,...chunks],{type:"application/octet-stream"});
}
export async function unpack(blob,status){
  const length=new DataView(await blob.slice(0,4).arrayBuffer()).getUint32(0);
  if(length>blob.size-4||length>256*1024*1024) throw Error("Повреждено оглавление архива.");
  const a=JSON.parse(await blob.slice(4,4+length).text());
  if(a.kind!==ID||a.schema!==SCHEMA||!Array.isArray(a.records)) throw Error("Архив другой версии или формата.");
  const live=await catalog(), ids=new Set(live.entries.map(e=>e.id)), rename=new Map(),parts=new Map();
  let start=4+length;
  for(const [name,size] of a.sizes){
    if(!validFile(name)||!Number.isSafeInteger(size)||size<=0||parts.has(name)) throw Error("Недопустимый ресурс архива.");
    parts.set(name,blob.slice(start,start+size,CONST.UPLOADABLE_FILE_EXTENSIONS[name.split(".").at(-1)]));
    start+=size;rename.set(name,uid()+name.slice(16));
  }
  if(start!==blob.size) throw Error("Архив неполный или повреждён.");
  const needed=new Set(),rows=[];
  let skipped=0;
  function change(f){
    if(!parts.has(f)) throw Error("В архиве отсутствует "+f);
    needed.add(f);return rename.get(f);
  }
  for(const {entry:e,body:b} of a.records){
    validate(e);checkBody(b,e);
    if(ids.has(e.id)){skipped++;continue;}
    ids.add(e.id);
    walk(b,v=>typeof v==="string"?v.replace(/mcfile:([A-Za-z0-9]{16}\.[a-z0-9]+)/g,(_,f)=>"mcfile:"+change(f)):v);
    b.files=b.files.map(change);
    rows.push({body:b,entry:{id:e.id,rev:uid(),name:clean(e.name),types:tags(e.types),info:describe(b.scene),previews:e.previews.map(change),thumb:change(e.thumb),body:uid()+".json",tokens:!!e.tokens}});
  }
  let n=0;
  for(const f of needed){
    status("Перенос архива",n++,needed.size);
    const path=await upload(parts.get(f),rename.get(f));
    if((await read(path)).size!==parts.get(f).size)throw Error("Не удалось проверить "+f);
  }
  for(const r of rows){
    await upload(json(r.body),r.entry.body);
    await bodyOf(r.entry);
  }
  const result=rows.length?await commit(rows.map(r=>r.entry)):{db:live,added:[]};
  return {...result,message:"Добавлено карт — "+rows.length+". Пропущено совпадений по ID — "+skipped+"."};
}
