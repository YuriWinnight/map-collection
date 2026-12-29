import {ID,clean,key,tags,grids,sizes,describe,search,suggest,collate,escapeHTML as h} from "./core.js";
import {catalog,root,url,pack,unpack,bodyOf,removeEntries} from "./storage.js";
import {save,restore} from "./transfer.js";

const icon=n=>'<i class="fas fa-'+n+'" aria-hidden="true"></i>';
const btn=(a,t,i="",cls="",attrs="")=>'<button type="button" class="'+cls+'" data-act="'+a+'" '+attrs+'>'+(i?icon(i):"")+t+'</button>';
const chip=t=>'<span class="mc-chip">'+h(t)+'</span>';
const fmt=n=>n.toLocaleString("ru",{maximumFractionDigits:2});
const src=f=>h(url(root+"/"+f));
const floorText=n=>n+" "+(n%10===1&&n%100!==11?"этаж":[2,3,4].includes(n%10)&&![12,13,14].includes(n%100)?"этажа":"этажей");
const chips=e=>[e.info.size,floorText(e.info.floors.length),...e.types].map(chip).join("");
const initialFilters=()=>({name:"",size:[],floors:{mode:"any",min:"",max:"",count:"1"},types:[],exact:false});
const floorLabel=(f,i)=>{
  const title=f.name||"Этаж "+(i+1);
  const number=/(^|\s)\d+\s*(этаж|уровень)|этаж\s*\d+/i.test(title)?"":(i+1)+". ";
  return h(number+title+(f.lo!=null?" · "+f.lo+" … "+f.hi:""));
};
function specs(info){
  const {w,h:height,cw,ch,grid,ppi,step,distance,units,floors}=info;
  return '<div class="mc-spec">'+
    '<div>'+w+' × '+height+' px</div><div>≈ '+fmt(cw)+' × '+fmt(ch)+' кл.'+(!grid?' (условно)':'')+'</div>'+
    '<div>PPI сетки: '+ppi+' px</div><div>'+h(grids[grid])+' · '+step+' px'+(!grid?' условно':' за клетку')+'</div>'+
    (units&&distance?'<div>≈ '+fmt(cw*distance)+' × '+fmt(ch*distance)+' '+h(units)+'</div>':'')+
    '<div>Этажей: '+floors.length+'</div></div>';
}
const tip="Файлы коллекции доступны по прямой ссылке, включая журналы, закрытые гексы и выбранные листы актёров. Сохраняйте только то, что разрешено передавать.";
const err=e=>{console.error("Map Collection",e);ui.notifications.error(h(e.message||"Не удалось выполнить операцию."));};
function confirmRemoval(entries){
  const many=entries.length>1,entry=entries[0];
  const heading=many?"Удалить выбранные карты ("+entries.length+")?":"Удалить «"+h(entry.name)+"»?";
  const names=many?'<ol>'+entries.map(e=>'<li>'+h(e.name)+(e.conflict?' · версия '+h(e.rev.slice(-5)):'')+'</li>').join("")+'</ol>':"";
  const what=many?"Отмеченные карты исчезнут из общей коллекции во всех мирах и не попадут в новые архивы.":
    (entry.conflict?"Выбранная версия карты":"Карта")+" исчезнет из общей коллекции во всех мирах и не попадёт в новые архивы.";
  return new Promise(resolve=>{
    new Dialog({
      title:"Удаление из коллекции",
      content:'<h2>'+icon("exclamation-triangle")+' '+heading+'</h2>'+names+
        '<p>'+what+'</p><p>Исходные сцены, импортированные копии и файлы на сервере останутся на месте.</p>'+
        '<p><b>Отменить удаление в меню нельзя.</b> Для восстановления понадобится исходная сцена или ранее сохранённый архив.</p>',
      buttons:{
        cancel:{label:"Отмена",icon:icon("times")},
        remove:{label:many?"Удалить ("+entries.length+")":"Удалить из коллекции",icon:icon("trash-alt"),callback:()=>resolve(true)}
      },
      default:"cancel",
      close:()=>resolve(false)
    },{classes:["dialog","mc-delete-dialog"],width:Math.min(innerWidth-30,465),minimizable:false}).render(true);
  });
}
class Collection extends Application {
  static get defaultOptions(){
    return foundry.utils.mergeObject(super.defaultOptions,{id:ID,classes:["mc-window"],title:"Map Collection",
      template:"modules/"+ID+"/templates/app.html",width:Math.min(innerWidth-36,1080),height:Math.min(innerHeight-48,760),resizable:true});
  }
  constructor(scene){
    super();
    this.initial=scene;
    this.filters=initialFilters();
    this.selected=new Set();
    this.tagQuery="";this.opened={size:true,floors:true,types:true};
    this.status=(label,n,total)=>{
      this.stage=label;
      const box=this.node.querySelector(".mc-progress");
      box.hidden=false;
      box.innerHTML='<span>'+h(label)+(total?' · '+n+' / '+total:'')+'</span><progress '+(total?'value="'+n+'" max="'+total+'"':'')+'></progress>';
    };
  }
  activateListeners(html){
    super.activateListeners(html);
    this.node=html[0].matches(".mc-root")?html[0]:html[0].querySelector(".mc-root");
    this.node.innerHTML='<main></main><div class="mc-progress" role="status" hidden></div>';
    this.main=this.node.querySelector("main");
    this.node.onclick=ev=>{
      const b=ev.target.closest("[data-act]");
      if(b&&!this.busy)this.action(b.dataset.act,b.dataset,b);
    };
    this.node.ondragover=ev=>{
      if(!ev.dataTransfer.types.includes("text/plain"))return;
      ev.preventDefault();ev.stopPropagation();
      ev.dataTransfer.dropEffect="copy";
      if(!this.busy&&this.main.querySelector(".mc-browse"))this.node.classList.add("mc-dropping");
    };
    this.node.ondragleave=ev=>{
      if(!this.node.contains(ev.relatedTarget))this.node.classList.remove("mc-dropping");
    };
    this.node.ondrop=ev=>{
      ev.preventDefault();ev.stopPropagation();
      this.node.classList.remove("mc-dropping");
      const data=TextEditor.getDragEventData(ev);
      if(!game.user.isGM||data?.type!=="Scene"||data.pack)return;
      const id=data.uuid?/^Scene\.([a-zA-Z0-9]+)$/.exec(data.uuid)?.[1]:data.id;
      const scene=id&&game.scenes.get(id);
      if(!scene)return ui.notifications.warn("Перетащите сцену из этого мира.");
      if(this.busy||!this.main.querySelector(".mc-browse"))return ui.notifications.warn("Сначала вернитесь к списку карт.");
      this.node.querySelector(".mc-context")?.remove();
      this.scroll=this.main.querySelector("article").scrollTop;
      this.bringToTop();this.edit(null,scene);
    };
    this.node.oncontextmenu=ev=>{
      const card=ev.target.closest("[data-rev]");
      if(!card||this.busy)return;
      ev.preventDefault();ev.stopPropagation();
      this.node.querySelector(".mc-context")?.remove();
      const menu=document.createElement("div");menu.className="mc-context";
      const group=this.selected.size>1&&this.selected.has(card.dataset.rev);
      menu.innerHTML=btn("edit","Изменить","pen","","data-key="+card.dataset.rev)+
        (group?btn("delete-selected","Удалить ("+this.selected.size+")","trash-alt","mc-danger"):
          btn("delete","Удалить","trash-alt","mc-danger","data-key="+card.dataset.rev));
      this.node.append(menu);
      const rect=this.node.getBoundingClientRect();
      const place=(value,space,size)=>Math.max(4,Math.min(space-size-5,value))+"px";
      menu.style.left=place(ev.clientX-rect.x,rect.width,menu.offsetWidth);
      menu.style.top=place(ev.clientY-rect.y,rect.height,menu.offsetHeight);
      setTimeout(()=>document.addEventListener("pointerdown",e=>{if(!menu.contains(e.target))menu.remove();},{once:true}));
    };
    this.run(async()=>{
      await this.refresh();
      if(this.initial){this.edit(null,this.initial);this.initial=null;}
      else this.list();
    });
  }
  async close(opts){
    if(this.busy)return;
    this.closeTask=super.close(opts);
    await this.closeTask;
    if(app===this)app=null;
  }
  async run(fn){
    if(this.busy)return;
    this.busy=true;this.main.inert=true;this.status("Чтение коллекции");
    try{await fn();}
    catch(e){
      const reason=this.stage+" — "+(e.message||"неизвестная ошибка");
      console.error("Map Collection",e);
      if(!this.main.childElementCount)this.main.innerHTML=btn("refresh","Повторить","rotate");
      this.main.querySelector(".mc-error")?.remove();
      this.main.insertAdjacentHTML("afterbegin",'<div class="mc-error">'+h(reason)+btn("dismiss","×")+'</div>');
    }finally{this.busy=false;this.main.inert=false;this.node.querySelector(".mc-progress").hidden=true;}
  }
  async refresh(){this.db=await catalog();}
  row(id){return this.db.entries.find(e=>e.rev===id);}
  showSaved({db,added,message="Карта сохранена."}){
    this.db=db;
    const entry=added[0];
    if(entry){
      const f=this.filters,defaults=initialFilters();
      let cleared=false;
      for(const field of ["name","size","floors","types"]){
        const invalid=field==="floors"&&f.floors.mode==="range"&&[f.floors.min,f.floors.max].some(v=>v!==""&&(!Number.isSafeInteger(+v)||+v<1));
        if(invalid||!search([entry],{[field]:f[field],exact:f.exact}).length){
          f[field]=defaults[field];cleared=true;
        }
      }
      if(cleared)message+=" Сняты фильтры, скрывавшие карту.";
    }
    this.list();
    if(entry){
      const item=this.main.querySelector('.mc-item[data-rev="'+entry.rev+'"]');
      item?.scrollIntoView({block:"center"});
      item?.classList.add("mc-saved");
    }
    ui.notifications.info(message);
  }
  list(){
    this.filters.types=this.filters.types.filter(t=>this.db.types.includes(t));
    this.main.innerHTML='<header class="mc-bar"><h1>'+icon("map")+' Коллекция карт</h1>'+btn("refresh","Обновить","rotate")+
      btn("export","Экспорт","file-export","",'title="Скачать всю коллекцию в файл .mapcollection"')+
      btn("archive","Открыть архив","file-import","",'title="Добавить карты из файла .mapcollection без замены существующих"')+
      '<input type="file" accept=".mapcollection" hidden></header>'+
      '<div class="mc-search" role="search" aria-label="Поиск карт">'+
      btn("exact","Точный поиск","check-double",this.filters.exact?"primary":"",'aria-pressed="'+this.filters.exact+'" title="Полное название, один из выбранных размеров, заданная этажность и все выбранные теги. Пустые условия не учитываются."')+
      '<label>'+icon("search")+'<input type="search" class="mc-name-query" maxlength="160" placeholder="Поиск по названию карты" aria-label="Поиск по названию карты"></label></div>'+
      '<section class="mc-browse"><aside>'+
      '<div class="mc-groups"></div>'+btn("clear-tags","Очистить теги","eraser","",'title="Очистить поиск и снять выбор тегов"')+
      btn("reset","Сбросить фильтры","rotate-left")+'</aside>'+
      '<article><div class="mc-tools"><div class="mc-summary" aria-live="polite"></div><div class="mc-selection"></div></div><div class="mc-grid"></div></article></section><footer class="mc-bottom">ЛКМ — открыть карту <span>◆</span> ПКМ — изменить или удалить <span>◆</span> Перетащите сюда сцену для добавления</footer>';
    const name=this.main.querySelector(".mc-name-query");
    name.value=this.filters.name;
    name.oninput=()=>{
      this.filters.name=name.value;
      this.main.querySelector("article").scrollTop=0;
      this.results();
    };
    this.main.querySelector(".mc-grid").onchange=ev=>{
      const box=ev.target;
      if(!box.matches("[data-select]"))return;
      if(box.checked)this.selected.add(box.dataset.select);
      else this.selected.delete(box.dataset.select);
      this.selectionBar();
    };
    this.main.querySelector('[type=file]').onchange=ev=>{
      const file=ev.target.files[0];ev.target.value="";
      if(!file)return;
      this.run(async()=>{
        if(!await Dialog.confirm({title:"Импорт коллекции",content:"<p>Карты из архива добавятся в коллекцию. Совпадающие ID будут пропущены. Сцены в мире не создаются.</p><p>Открывайте только архивы от доверенных авторов. Файлы станут доступны по ссылке. Продолжить?</p>",defaultYes:false}))return;
        this.status("Проверка архива");
        this.showSaved(await unpack(file,this.status));
      });
    };
    this.groups();this.results();
    this.main.querySelector("article").scrollTop=this.scroll||0;
  }
  groups(){
    const area=this.main.querySelector(".mc-groups");
    const top=area.scrollTop;
    area.innerHTML='<details data-group="size" '+(this.opened.size?"open":"")+'><summary>Размер</summary>'+
      sizes.map(t=>'<label><input type="checkbox" value="'+h(t)+'" '+(this.filters.size.includes(t)?"checked":"")+'>'+h(t)+'</label>').join("")+
      btn("clear-size","Без ограничений","","mc-link",'title="Снять ограничения размера"')+'</details>'+
      this.floorInputs()+
      '<details data-group="types" '+(this.opened.types?"open":"")+'><summary>Теги<span class="mc-tag-count"></span></summary>'+
      '<input class="mc-query" type="search" maxlength="100" placeholder="Поиск по тегам" aria-label="Поиск по тегам" title="Enter — выбрать первый найденный тег">'+
      '<div class="mc-tags"></div></details>';
    for(const d of area.querySelectorAll("details"))d.ontoggle=()=>{this.opened[d.dataset.group]=d.open;};
    const q=area.querySelector(".mc-query");q.value=this.tagQuery;
    q.oninput=()=>{this.tagQuery=q.value;this.tagButtons();};
    q.onkeydown=ev=>{
      if(ev.key!=="Enter"||!key(q.value)||!this.tagMatches.length||ev.isComposing)return;
      ev.preventDefault();
      if(!this.filters.types.includes(this.tagMatches[0]))this.filters.types.push(this.tagMatches[0]);
      q.value="";q.oninput();this.results();
    };
    this.tagButtons();
    area.scrollTop=top;
    const mode=area.querySelector(".mc-mode");
    mode.onchange=ev=>{
      ev.stopPropagation();
      const filter=this.filters.floors;
      if(mode.value==="equal"&&filter.mode==="range")filter.count=filter.min||filter.max||"1";
      filter.mode=mode.value;
      this.groups();this.results();
    };
    for(const input of area.querySelectorAll("[data-floor]")){
      input.oninput=()=>{
        this.filters.floors[input.dataset.floor]=input.value;
        this.results();
      };
    }
    area.onchange=ev=>{
      if(ev.target.type!=="checkbox")return;
      const {value,checked}=ev.target;
      const sizes=this.filters.size;
      this.filters.size=checked?[...sizes,value]:sizes.filter(t=>t!==value);
      this.results();
    };
  }
  tagButtons(){
    const q=key(this.tagQuery);
    this.tagMatches=q?suggest(this.db.types,q):this.db.types;
    this.main.querySelector(".mc-tags").innerHTML=this.tagMatches.map(t=>
      btn("toggle-tag",h(t),"","mc-tag",'data-tag="'+h(t)+'" aria-pressed="'+this.filters.types.includes(t)+'"')
    ).join("")||'<small>'+(q?"Теги не найдены":"Добавьте карту с тегом")+'</small>';
  }
  floorInputs(){
    const f=this.filters.floors;
    const max=this.db.entries.reduce((n,e)=>Math.max(n,e.info.floors.length),1);
    const field=(k,label,hint)=>'<label>'+label+'<input type="number" step="1" min="1" inputmode="numeric" data-floor="'+k+'" placeholder="'+hint+'" value="'+h(f[k])+'"></label>';
    return '<details data-group="floors" '+(this.opened.floors?"open":"")+'><summary>Этажность</summary>'+
      '<select aria-label="Количество этажей" class="mc-mode">'+[["any","Любое количество"],["range","От и до"],["equal","Ровно"]].map(([value,label])=>
        '<option value="'+value+'" '+(f.mode===value?"selected":"")+'>'+label+'</option>').join("")+'</select>'+
      '<div class="mc-floor">'+(f.mode==="range"?field("min","От",1)+field("max","До",max):f.mode==="equal"?field("count","Этажей",1):"")+'</div>'+
      (f.mode==="any"?"":'<small>Максимум в коллекции — '+max+'</small>')+'</details>';
  }
  selectionBar(){
    const n=this.selected.size,all=this.visible.length;
    const bar=this.main.querySelector(".mc-selection");
    bar.innerHTML=(all>n?btn("select-all","Выбрать все","check-square","",'title="Выбрать все карты из текущих результатов"'):"")+
      (n?btn("clear-selection","Снять выделение")+btn("delete-selected","Удалить ("+n+")","trash-alt","mc-danger"):"");
    this.main.querySelector(".mc-summary").textContent=n?"Выбрано "+n+" из "+all:"Найдено "+all+" из "+this.db.entries.length;
  }
  results(){
    const selected=this.filters.types.length;
    this.main.querySelector(".mc-tag-count").textContent=selected?"· "+selected:"";
    const f=this.filters.floors;
    const invalid=[...this.main.querySelectorAll("[data-floor]")].some(n=>!n.validity.valid||n.value&&!Number.isSafeInteger(+n.value));
    if(invalid || (f.mode==="equal"&&!f.count) || (f.mode==="range"&&f.max!==""&&+f.min>+f.max)){
      this.main.querySelector(".mc-summary").textContent=invalid||f.mode==="equal"?"Укажите целое число этажей от 1.":"Значение «До» должно быть не меньше «От».";
      this.visible=[];this.selected.clear();
      this.main.querySelector(".mc-selection").replaceChildren();
      this.main.querySelector(".mc-grid").replaceChildren();return;
    }
    const results=search(this.db.entries,this.filters);
    this.visible=results;
    this.selected=new Set(results.filter(e=>this.selected.has(e.rev)).map(e=>e.rev));
    this.selectionBar();
    this.main.querySelector(".mc-grid").innerHTML=results.map(e=>
      '<div class="mc-item" data-rev="'+e.rev+'"><label class="mc-mark" title="Выбрать карту">'+
      '<input type="checkbox" data-select="'+e.rev+'" aria-label="Выбрать «'+h(e.name)+'»" '+(this.selected.has(e.rev)?"checked":"")+'></label>'+
      '<button class="mc-card" data-act="view" data-rev="'+e.rev+'" title="Открыть карту · ПКМ для действий">'+
      '<img loading="lazy" decoding="async" src="'+src(e.thumb)+'" alt=""><strong>'+h(e.name)+'</strong>'+
      (e.conflict?'<small>Параллельная версия</small>':'')+
      '<div>'+chips(e)+'</div><small>PPI сетки: '+e.info.ppi+' px · '+e.info.w+' × '+e.info.h+' px</small></button></div>').join("")||
      '<div class="mc-empty">'+icon("map")+'<h2>'+(this.db.entries.length?"Совпадений нет":"Здесь пока нет карт")+'</h2>'+
      (this.db.entries.length?"Проверьте название, измените фильтры или отключите точный поиск.":"Перетащите сюда карту из вкладки «Сцены» или выберите «Добавить в Map Collection» в меню ПКМ по сцене.")+'</div>';
  }
  detail(){
    const e=this.current,f=e.info.floors[this.index];
    this.main.innerHTML='<header class="mc-bar">'+btn("back","Коллекция","arrow-left")+'<h1>'+h(e.name)+'</h1>'+
      btn("edit","Изменить","pen","","data-key="+e.rev)+'</header><section class="mc-detail">'+
      '<div class="mc-gallery"><img data-act="zoom" src="'+src(e.previews[this.index])+'" alt="Увеличить превью"><footer>'+
      (e.previews.length>1?btn("prev","","chevron-left"):"")+'<b>'+floorLabel(f,this.index)+'</b>'+
      (e.previews.length>1?btn("next","","chevron-right"):"")+'</footer></div>'+
      '<aside><h3>Параметры карты</h3><div>'+chips(e)+'</div>'+specs(e.info)+'<p>'+(e.tokens?"С токенами":"Без токенов")+'</p>'+
      btn("import","Импортировать в мир","download","primary")+'<div class="mc-deps"></div></aside></section>';
    const box=this.main.querySelector(".mc-deps");
    bodyOf(e).then(data=>{
      box.innerHTML='<h3>Зависимости</h3><b>'+h(data.system.id+" "+data.system.version)+"</b>"+data.deps.map(d=>"<p>"+h(d.title)+" <span>"+h(d.version||"версия неизвестна")+"</span></p>").join("")+
        (data.external.some(p=>p.startsWith("modules/"))?"<small>Ресурсы модулей требуют исходных пакетов.</small>":"");
    }).catch(err);
  }
  edit(prev,scene){
    const choices=game.scenes.contents.slice().sort((a,b)=>collate(a.name,b.name));
    this.draft={prev,scene,types:[...(prev?.types||[])]};
    this.main.innerHTML='<header class="mc-bar"><h1>'+icon("map")+(prev?" Изменить карту":" Добавить в Map Collection")+'</h1></header>'+
      '<section class="mc-edit"><div><label>Название карты<input class="mc-name" maxlength="160" value="'+h(prev?.name||scene?.name)+'"></label>'+
      (prev?'<label>Источник снимка<select class="mc-source"><option value="">Оставить сохранённый снимок</option>'+
        choices.map(s=>'<option value="'+s.id+'">'+h((s.folder?.name||"Корень")+" / "+s.name+" · "+s.id.slice(-4))+'</option>').join("")+'</select></label>':"")+
      '<label>Теги · хотя бы один</label><div class="mc-selected"></div><div class="mc-inline"><input class="mc-input" maxlength="90" placeholder="Введите тег и нажмите Enter">'+btn("tag","Добавить","plus")+'</div>'+
      '<div class="mc-suggest"></div><label><input type="checkbox" class="mc-tokens" '+(prev?.tokens?"checked":"")+'> Сохранить вместе с токенами</label>'+
      '<p class="mc-note">Превью каждого этажа создаются автоматически при сохранении.</p></div><aside class="mc-info"></aside></section>'+
      '<footer class="mc-bar"><small>'+tip+' Файлы других модулей остаются зависимостями.</small>'+btn("back","Отмена")+btn("save","Сохранить","check","primary")+'</footer>';
    const input=this.main.querySelector(".mc-input");
    input.onkeydown=e=>{if(e.key==="Enter"||e.key===","){e.preventDefault();this.addTag(input.value);}};
    input.oninput=()=>this.suggestions();
    if(prev)this.main.querySelector(".mc-source").onchange=ev=>{this.draft.scene=game.scenes.get(ev.target.value);this.info();};
    this.suggestions();this.info();
  }
  info(){
    const {prev,scene}=this.draft;
    const container=this.main.querySelector(".mc-info");
    this.main.querySelector(".mc-tokens").disabled=!scene;
    if(!scene)this.main.querySelector(".mc-tokens").checked=!!prev?.tokens;
    try{
      const info=scene?describe(scene,game.modules.get("levels")?.version):prev.info;
      container.innerHTML='<h3>Параметры карты</h3>'+chip(info.size)+chip(floorText(info.floors.length))+specs(info)+info.floors.map((f,i)=>'<p>'+floorLabel(f,i)+'</p>').join("");
    }catch(e){container.textContent=e.message;}
  }
  addTag(value){
    this.draft.types=tags([...this.draft.types,...value.split(",")]);
    this.main.querySelector(".mc-input").value="";this.suggestions();
  }
  suggestions(){
    const q=this.main.querySelector(".mc-input").value;
    const choice=(t,a)=>btn(a,h(t)+(a==="remove"?" ×":""),"","mc-pill",'data-tag="'+h(t)+'"');
    this.main.querySelector(".mc-selected").innerHTML=this.draft.types.map(t=>choice(t,"remove")).join("");
    this.main.querySelector(".mc-suggest").innerHTML=suggest(this.db.types,q).filter(t=>!this.draft.types.includes(t)).slice(0,12).map(t=>choice(t,"choose")).join("");
  }
  zoom(){
    const modal=document.createElement("div");modal.className="mc-zoom";
    modal.innerHTML='<img draggable="false" src="'+src(this.current.previews[this.index])+'"><div>'+btn("minus","−")+btn("plus","+")+btn("unzoom","Закрыть","xmark")+'</div>';
    this.node.append(modal);
    let z=1,x=0,y=0;
    const img=modal.querySelector("img");
    const draw=()=>img.style.transform="translate("+x+"px,"+y+"px) scale("+z+")";
    this.scale=d=>{z=Math.min(12,Math.max(1,z*d));if(z===1)x=y=0;draw();};
    modal.onwheel=e=>{e.preventDefault();this.scale(e.deltaY<0?1.2:1/1.2);};
    img.onpointerdown=e=>img.setPointerCapture(e.pointerId);
    img.onpointermove=e=>{if(img.hasPointerCapture(e.pointerId)){x+=e.movementX;y+=e.movementY;draw();}};
  }
  target(tree=false){
    const build=parent=>game.folders.filter(f=>f.type==="Scene"&&(f.folder?.id??null)===parent)
      .sort((a,b)=>collate(a.name,b.name)).map(f=>'<li>'+btn("into",h(f.name),"folder","","data-id="+f.id)+'<ul>'+build(f.id)+'</ul></li>').join("");
    const list=tree?build(null):"";
    this.main.innerHTML='<header class="mc-bar">'+btn("detail","Назад","arrow-left")+'<h1>'+h(this.current.name)+'</h1></header>'+
      '<div class="mc-dest"><h2>'+(tree?"Выберите папку":"Куда добавить сцену?")+'</h2>'+
      (tree?'<ul>'+(list||"В этом мире нет папок сцен.")+'</ul>'+btn("import","Назад"):
      '<p>Будет создана новая сцена. Существующие сцены останутся без изменений.</p>'+btn("into","Импортировать","download","primary")+' в корень мира<br><br>'+btn("folders","Выбрать папку","folder-tree"))+'</div>';
  }
  action(a,d,button){
    const q=k=>this.main.querySelector(k);
    if(a==="dismiss")return q(".mc-error").remove();
    if(a==="exact"){
      this.filters.exact=!this.filters.exact;
      button.classList.toggle("primary",this.filters.exact);
      button.setAttribute("aria-pressed",this.filters.exact);
      return this.results();
    }
    if(a==="reset"){this.tagQuery="";this.filters=initialFilters();return this.list();}
    if(a==="clear-size"){
      this.filters.size=[];
      for(const box of this.main.querySelectorAll('[data-group="size"] input'))box.checked=false;
      return this.results();
    }
    if(a==="clear-tags"){
      this.filters.types=[];this.tagQuery=q(".mc-query").value="";
      this.tagButtons();return this.results();
    }
    if(a==="toggle-tag"){
      const tags=this.filters.types,pressed=!tags.includes(d.tag);
      this.filters.types=pressed?[...tags,d.tag]:tags.filter(t=>t!==d.tag);
      button.setAttribute("aria-pressed",pressed);
      return this.results();
    }
    if(a==="view"){this.scroll=q("article").scrollTop;this.current=this.row(d.rev);this.index=0;return this.detail();}
    if(a==="back")return this.list();
    if(a==="detail")return this.detail();
    if(a==="edit"){this.node.querySelector(".mc-context")?.remove();return this.edit(this.row(d.key));}
    if(a==="select-all"||a==="clear-selection"){
      this.selected=new Set(a==="select-all"?this.visible.map(e=>e.rev):[]);
      for(const box of this.main.querySelectorAll("[data-select]"))box.checked=this.selected.has(box.dataset.select);
      return this.selectionBar();
    }
    if(a==="delete"||a==="delete-selected"){
      this.node.querySelector(".mc-context")?.remove();
      const entries=this.visible.filter(e=>a==="delete"?e.rev===d.key:this.selected.has(e.rev));
      if(!entries.length)return;
      return this.run(async()=>{
        this.node.querySelector(".mc-progress").hidden=true;
        if(!await confirmRemoval(entries))return;
        this.status("Удаление из коллекции");
        this.db=await removeEntries(entries);
        if(key(this.tagQuery)&&!suggest(this.db.types,this.tagQuery).length)this.tagQuery="";
        this.scroll=q("article").scrollTop;
        this.list();
        ui.notifications.info(entries.length>1?"Из коллекции удалено карт — "+entries.length:
          "Из коллекции удалена "+(entries[0].conflict?"версия карты":"карта")+" «"+h(entries[0].name)+"».");
      });
    }
    if(a==="tag"||a==="choose")return this.addTag(d.tag||q(".mc-input").value);
    if(a==="remove"){this.draft.types=this.draft.types.filter(t=>t!==d.tag);return this.suggestions();}
    if(a==="prev"||a==="next"){
      const n=this.current.previews.length;this.index=(this.index+n+(a==="prev"?-1:1))%n;return this.detail();
    }
    if(a==="zoom")return this.zoom();
    if(a==="unzoom")return this.node.querySelector(".mc-zoom").remove();
    if(a==="plus"||a==="minus")return this.scale(a==="plus"?1.3:1/1.3);
    if(a==="archive")return q("[type=file]").click();
    if(a==="import"||a==="folders")return this.target(a==="folders");
    this.run(async()=>{
      if(a==="save"){
        this.status("Проверка карты");
        const name=clean(q(".mc-name").value);
        this.addTag(q(".mc-input").value);
        if(!name||!this.draft.types.length)throw Error("Укажите название и хотя бы один тег.");
        const saved=await save({...this.draft,name,tokens:q(".mc-tokens").checked},this.status);
        if(saved)this.showSaved(saved);
        return;
      }
      if(a==="into"){
        const result=await restore(this.current,d.id,this.status);
        if(result){
          const msg=(result.limited?"Импорт с ограничениями":"Импорт завершён")+" — «"+result.scene.name+"», "+(result.scene.folder?.name||"корень мира");
          ui.notifications[result.limited?"warn":"info"](h(msg));this.detail();
        }
        return;
      }
      if(a==="export"){
        if(!await Dialog.confirm({title:"Экспорт коллекции",content:"<p>"+tip+"</p><p>Скачать все карты коллекции одним файлом .mapcollection? Файлы сторонних пакетов не включаются.</p>",defaultYes:false}))return;
        const file=await pack(this.status),link=document.createElement("a");
        link.href=URL.createObjectURL(file);link.download="Map-Collection-"+new Date().toISOString().slice(0,10)+".mapcollection";link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),60000);return;
      }
      await this.refresh();this.list();
    });
  }
}
let app;
function open(scene){
  if(!game.user.isGM)return;
  if(app?.closeTask)return app.closeTask.then(()=>open(scene));
  if(app?.rendered){
    app.bringToTop();
    if(!app.busy&&app.main?.querySelector(".mc-browse")){
      app.scroll=app.main.querySelector("article").scrollTop;
      if(!scene)return app.action("refresh");
    }
    if(scene&&!app.busy&&!app.main.querySelector(".mc-edit"))app.edit(null,scene);
    return;
  }
  app=new Collection(scene);app.render(true);
}
Hooks.on("getSceneDirectoryEntryContext",(_html,options)=>{
  if(game.user.isGM)options.push({name:"Добавить в Map Collection",icon:icon("map"),callback:li=>open(game.scenes.get(li.data("documentId")))});
});
Hooks.on("renderSidebarTab",(tab,html)=>{
  if(!(tab instanceof SceneDirectory)||!game.user.isGM)return;
  queueMicrotask(()=>{
    const footer=html[0].querySelector(".directory-footer");if(!footer)return;
    let row=footer.querySelector(".mc-row");
    if(!row){
      row=document.createElement("div");row.className="mc-row";
      row.innerHTML=btn("open","Коллекция карт","map");row.firstChild.onclick=()=>open();footer.append(row);
    }
    const buttons=[...footer.querySelectorAll("button.import-dd")];
    if(game.modules.get("dd-import")?.active&&buttons.length){
      const [ubi,...copies]=buttons;copies.forEach(b=>b.remove());
      ubi.title="Universal Battlemap Importer";ubi.innerHTML=icon("file-import")+" UBI";row.prepend(ubi);
    }
  });
});
