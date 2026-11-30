import {createExam,answerExam,nextQuestion,examResult,restoreExam,normalizeAnswer} from './quiz.js';
import {parseScope,serializeScope,scopeFilename} from './scope-io.js';
import {AcupointScene} from './scene.js';
import {registerPwa,offlineStatus} from './pwa.js';
import {searchOverviewPoints} from './overview-search.js';
import {createPageTransition} from './page-transition.js';
const $=selector=>document.querySelector(selector),panel=$('#content'),main=$('#main');
const SESSION_KEY='acupoint-quiz-active-v1',SCOPE_KEY='acupoint-quiz-recent-v1';
const THEME_KEY='acupoint-quiz-theme-v1',overview={id:null,query:'',meridian:'',matches:[],active:-1};
const transitionPage=createPageTransition(document,()=>matchMedia('(prefers-reduced-motion:reduce)').matches);
let data,geometry,points,eligible,scene,exam=null,config=null,suspended=null,route='home',selected=null,meridianHint=false,ready=false,rebuilding=false,composing=false,compositionEnded=-Infinity,lastFeedback='',confirming=false;
function element(tag,attrs={},...children){const node=document.createElement(tag);for(const [key,value] of Object.entries(attrs)){if(value===null||value===undefined)continue;if(key==='class')node.className=value;else if(key==='text')node.textContent=value;else if(key.startsWith('on'))node.addEventListener(key.slice(2),value);else if(key in node&&!key.startsWith('aria')&&!key.startsWith('data-'))node[key]=value;else node.setAttribute(key,String(value));}for(const child of children.flat())if(child!==null&&child!==undefined)node.append(typeof child==='string'?document.createTextNode(child):child);return node;}
const button=(text,handler,kind='')=>element('button',{type:'button',class:kind,onclick:handler},text);
function announce(message){$('#announcer').textContent='';requestAnimationFrame(()=>{$('#announcer').textContent=message;});}
function notice(message){$('#notice').hidden=!message;$('#notice').textContent=message;}
function store(kind,key,value){try{const storage=kind==='session'?sessionStorage:localStorage;if(value===null)storage.removeItem(key);else storage.setItem(key,value);return true;}catch{notice('瀏覽器暫不允許儲存。離開或重新整理後，設定與進度可能無法保留。');return false;}}
function readStore(kind,key){try{return(kind==='session'?sessionStorage:localStorage).getItem(key);}catch{return null;}}
function saveExam(){const active=exam?.status==='active'?exam:suspended?.status==='active'?suspended:null;store('session',SESSION_KEY,active?JSON.stringify(active):null);}
function resolveRoute(next){return ['home','overview'].includes(next)||next==='setup'&&config||next==='quiz'&&exam?.status==='active'||next==='results'&&exam?.status==='complete'?next:'home';}
function changeRoute(next,{focus=true,historyMode='push',animate=true}={}){
 next=resolveRoute(next);const previous=route;route=next;toggleSettings(false);
 if(location.hash!=='#'+next)history[historyMode==='none'?'replaceState':historyMode==='replace'?'replaceState':'pushState'](null,'','#'+next);
 return transitionPage(previous,next,()=>{main.className='app-main wrap split '+route;render();if(document.documentElement.dataset.pageTransition)scene?.finishCameraAnimation();updateHeader();window.scrollTo(0,0);if(focus){const target=panel.querySelector('h1')||panel;target.tabIndex=-1;target.focus({preventScroll:true});}},{animate});
}
function render(){if(!data)return;if(route==='overview')renderOverview();else if(route==='setup')renderSetup();else if(route==='quiz'&&exam?.status==='active')renderQuiz();else if(route==='results'&&exam?.status==='complete')renderResults();else{route='home';renderHome();}}
function setSceneMode(mode,target){scene?.setMode(mode,target);scene?.setMeridians(route==='home'||route==='overview'||(meridianHint&&route==='quiz'));}
function updateHeader(){const reviewing=route==='overview',title=reviewing?'穴位考前總覽':'穴位自測',link=$('#page-button');$('#brand-title').textContent=title;document.title=title;document.documentElement.dataset.route=route;link.href=reviewing?'#home':'#overview';link.setAttribute('aria-label',reviewing?'返回首頁':'前往穴位考前總覽');link.title=reviewing?'首頁':'穴位考前總覽';link.firstElementChild.className='ui-icon '+(reviewing?'home-icon':'book-icon');}
function toggleSettings(open){$('#settings-shell').dataset.open=String(open);$('#settings-menu').hidden=!open;$('#settings-button').setAttribute('aria-expanded',String(open));$('#settings-button').setAttribute('aria-label',open?'關閉設定':'開啟設定');}
async function requestRoute(next,options={}){
 if(!data)return;
 if(exam?.status==='active'&&route==='quiz'&&next!=='quiz'){
  if(confirming)return;
  if(!await confirmLeave()){if(location.hash!=='#quiz')history.pushState(null,'','#quiz');return;}
  exam=null;selected=null;meridianHint=false;saveExam();
 }
 await changeRoute(next,options);
}
function restoreConfig(mode){let recent=null;const saved=readStore('local',SCOPE_KEY);if(saved){try{recent=parseScope(saved,data);}catch{store('local',SCOPE_KEY,null);}}
 return {mode,scopeMode:recent&&recent.selectedPointIds.length<396?'custom':'all',selectedPointIds:new Set(recent?.selectedPointIds??eligible.map(p=>p.id)),questionCount:recent?.questionCount??10};}
function renderHome(){
 main.className='app-main wrap split home';$('#scene-region').hidden=false;setSceneMode('home');scene?.view('reset');meridianHint=false;
 const modes=[['name','看點猜名'],['location','看名找點']];
 panel.replaceChildren(element('h1',{},'選擇測驗方式'),element('div',{class:'mode-list'},modes.map(([mode,title])=>element('button',{type:'button',class:'mode-button',onclick:()=>{config=restoreConfig(mode);changeRoute('setup');}},element('span',{class:'mode-copy'},element('strong',{},title)),element('span',{class:'mode-arrow','aria-hidden':'true'})))));
 if(suspended){const box=element('div',{class:'resume-box'},element('p',{},'有一份尚未完成的測驗。'),element('div',{class:'button-row'},button('繼續測驗',()=>{exam=suspended;suspended=null;changeRoute('quiz');syncScene(true);},'primary'),button('捨棄進度',()=>{suspended=null;store('session',SESSION_KEY,null);renderHome();})));panel.append(box);}
}
function renderOverview(){
 $('#scene-region').hidden=false;meridianHint=false;setSceneMode('overview');scene?.setMeridianFilter(overview.meridian);scene?.select(overview.id);if(overview.id)scene?.focusPoint(overview.id);
 const search=element('input',{type:'search',id:'overview-search',placeholder:'搜尋穴位名稱或代碼',value:overview.query,autocomplete:'off',autocapitalize:'off',spellcheck:false,maxLength:64,role:'combobox','aria-autocomplete':'list','aria-controls':'overview-matches','aria-expanded':'false',enterKeyHint:'search',oninput:()=>{overview.query=search.value;overview.active=-1;updateOverviewMatches();},onfocus:()=>updateOverviewMatches(),oncompositionstart:()=>{search.dataset.composing='true';},oncompositionend:()=>{delete search.dataset.composing;search.dataset.compositionEnded=String(performance.now());overview.query=search.value;updateOverviewMatches();},onkeydown:event=>{
  if(event.isComposing||event.keyCode===229||search.dataset.composing||performance.now()-Number(search.dataset.compositionEnded??-Infinity)<100)return;
  if(event.key==='Escape'){event.preventDefault();closeOverviewMatches();return;}
   if(event.key==='ArrowDown'||event.key==='ArrowUp'){
    const list=$('#overview-matches');
    if(list.hidden)updateOverviewMatches();
    const count=overview.matches.length;
    if(list.hidden||!count)return;
    event.preventDefault();
    const down=event.key==='ArrowDown';
    if(overview.active<0)overview.active=down?0:count-1;
    else overview.active=(overview.active+(down?1:-1)+count)%count;
    paintOverviewActive();
   }
  if(event.key==='Enter'&&!$('#overview-matches').hidden){event.preventDefault();const point=overview.matches[Math.max(0,overview.active)];if(point)chooseOverviewPoint(point.id);}
 }});
 const groups=[...new Map(eligible.map(point=>[point.meridianCode,point.meridian]))];
 const categoryName=groups.find(([code])=>code===overview.meridian)?.[1]??'全部經絡';
 const category=element('button',{type:'button',id:'overview-meridian',class:'overview-meridian-trigger','aria-label':'選擇經脈，'+categoryName,'aria-haspopup':'listbox','aria-controls':'overview-meridian-menu','aria-expanded':'false',onclick:()=>toggleOverviewMeridians(),onkeydown:event=>{if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();toggleOverviewMeridians(true,event.key);}}},element('span',{class:'overview-meridian-label'},categoryName),element('span',{class:'overview-chevron','aria-hidden':'true'}));
 const menu=element('div',{id:'overview-meridian-menu',class:'overview-meridian-menu',popover:'manual',role:'listbox','aria-label':'經脈',hidden:true,onkeydown:handleOverviewMeridianKey},[['','全部經絡'],...groups].map(([code,name])=>element('button',{type:'button',id:'overview-meridian-option-'+(code||'all'),class:'overview-meridian-option',role:'option',tabIndex:-1,'data-meridian':code,'aria-selected':String(code===overview.meridian),onclick:()=>selectOverviewMeridian(code)},name)));
 menu.addEventListener('toggle',event=>{if(event.newState==='closed'){menu.hidden=true;category.setAttribute('aria-expanded','false');}});
 panel.replaceChildren(element('div',{class:'overview-search-wrap'},element('label',{for:'overview-search',class:'sr-only'},'搜尋穴位名稱、異體字或代碼'),search,element('span',{class:'search-mark','aria-hidden':'true'}),element('div',{id:'overview-matches',class:'overview-matches',role:'listbox','aria-label':'穴位搜尋結果',hidden:true})),element('div',{id:'overview-detail',class:'overview-detail'}),element('div',{class:'overview-filter'},category,menu),element('div',{id:'overview-browse',class:'overview-browse',role:'group','aria-label':'經脈穴位',hidden:!overview.meridian},element('div',{id:'overview-point-list',class:'overview-point-list'})));
 paintOverviewDetail();paintOverviewBrowse();
}
function positionOverviewMeridians(){
 const trigger=$('#overview-meridian'),menu=$('#overview-meridian-menu');if(!trigger||menu?.hidden)return;
 const viewport=window.visualViewport,left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0,width=viewport?.width??innerWidth,height=viewport?.height??innerHeight,rect=trigger.getBoundingClientRect(),gap=8,inset=12;
 const menuWidth=Math.min(368,width-inset*2);menu.style.width=menuWidth+'px';
 const above=rect.top-top-inset-gap,below=top+height-rect.bottom-inset-gap,goAbove=above>below,space=Math.max(44,goAbove?above:below),menuHeight=Math.min(menu.scrollHeight,space,400);
 menu.style.maxHeight=Math.min(space,400)+'px';menu.style.left=Math.max(left+inset,Math.min(rect.left,left+width-menuWidth-inset))+'px';menu.style.top=Math.max(top+inset,Math.min(goAbove?rect.top-gap-menuHeight:rect.bottom+gap,top+height-menuHeight-inset))+'px';
}
function toggleOverviewMeridians(open=$('#overview-meridian')?.getAttribute('aria-expanded')!=='true',key=''){
 const trigger=$('#overview-meridian'),menu=$('#overview-meridian-menu');if(!trigger||!menu)return;
 if(!open){if(menu.hidePopover&&menu.matches(':popover-open'))menu.hidePopover();menu.hidden=true;trigger.setAttribute('aria-expanded','false');return;}
 closeOverviewMatches();menu.hidden=false;trigger.setAttribute('aria-expanded','true');if(menu.showPopover&&!menu.matches(':popover-open'))menu.showPopover();positionOverviewMeridians();
 const options=[...menu.querySelectorAll('[role="option"]')],active=key==='Home'?options[0]:key==='End'?options.at(-1):options.find(option=>option.dataset.meridian===overview.meridian);
 for(const option of options)option.tabIndex=option===active?0:-1;active?.focus({preventScroll:true});active?.scrollIntoView({block:'nearest'});
}
function handleOverviewMeridianKey(event){
 if(event.key==='Escape'){event.preventDefault();event.stopPropagation();toggleOverviewMeridians(false);$('#overview-meridian').focus({preventScroll:true});return;}
 if(event.key==='Tab'){toggleOverviewMeridians(false);$('#overview-meridian').focus({preventScroll:true});return;}
 if(!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
 event.preventDefault();const options=[...event.currentTarget.querySelectorAll('[role="option"]')],current=Math.max(0,options.indexOf(document.activeElement)),step=event.key==='ArrowDown'?2:event.key==='ArrowUp'?-2:event.key==='ArrowLeft'?-1:1,index=event.key==='Home'?0:event.key==='End'?options.length-1:(current+step+options.length)%options.length;
 for(const [i,option] of options.entries())option.tabIndex=i===index?0:-1;options[index].focus({preventScroll:true});options[index].scrollIntoView({block:'nearest'});
}
function selectOverviewMeridian(code){
 const option=[...$('#overview-meridian-menu').querySelectorAll('[role="option"]')].find(node=>node.dataset.meridian===code);if(!option)return;
 if(code===overview.meridian){toggleOverviewMeridians(false);$('#overview-meridian').focus({preventScroll:true});return;}
 toggleOverviewMeridians(false);overview.meridian=code;overview.id=null;overview.query='';$('#overview-search').value='';closeOverviewMatches();$('#overview-meridian .overview-meridian-label').textContent=option.textContent;$('#overview-meridian').setAttribute('aria-label','選擇經脈，'+option.textContent);
 for(const choice of $('#overview-meridian-menu').querySelectorAll('[role="option"]'))choice.setAttribute('aria-selected',String(choice===option));
 scene?.setMeridianFilter(code);scene?.select(null);scene?.view('reset');paintOverviewDetail();paintOverviewBrowse();$('#overview-meridian').focus({preventScroll:true});
}
function paintOverviewDetail(){
 const point=points.get(overview.id),detail=$('#overview-detail');if(!detail)return;detail.dataset.pointId=point?.id??'';
 detail.replaceChildren(element('h1',{class:'overview-name'},point?.name??'選擇穴位'),...(point?[element('p',{class:'overview-meta'},point.meridian+' · '+point.id),element('p',{class:'overview-position'},point.positiontext)]:[]));
}
function paintOverviewBrowse(){
 const rows=searchOverviewPoints(eligible,'',overview.meridian);$('#overview-browse').hidden=!overview.meridian;
 $('#overview-point-list').replaceChildren(...(overview.meridian?rows:[]).map(point=>element('button',{type:'button','data-point-id':point.id,'aria-pressed':point.id===overview.id,onclick:()=>chooseOverviewPoint(point.id)},point.name)));
}
function closeOverviewMatches(){const input=$('#overview-search');if(!input)return;$('#overview-matches').hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');overview.active=-1;}
function updateOverviewMatches(){
 const input=$('#overview-search');if(!input)return;const list=$('#overview-matches');overview.matches=searchOverviewPoints(eligible,overview.query,overview.meridian);
 if(!overview.query.trim()||document.activeElement!==input){closeOverviewMatches();return;}
 list.replaceChildren(...overview.matches.map((point,index)=>element('button',{type:'button',role:'option',id:'overview-option-'+index,tabIndex:-1,'aria-selected':'false',onpointerdown:event=>event.preventDefault(),onclick:()=>chooseOverviewPoint(point.id)},element('span',{},point.name),element('small',{},point.id+' · '+point.meridian))));
 if(!overview.matches.length)list.append(element('p',{class:'overview-no-matches',role:'status'},'找不到符合的穴位，試試其他名稱或經絡。'));
 list.hidden=false;input.setAttribute('aria-expanded','true');paintOverviewActive();
}
function paintOverviewActive(){const input=$('#overview-search');for(const [index,option] of [...$('#overview-matches').querySelectorAll('[role="option"]')].entries())option.setAttribute('aria-selected',String(index===overview.active));if(overview.active>=0){const option=$('#overview-option-'+overview.active);input.setAttribute('aria-activedescendant',option.id);option.scrollIntoView({block:'nearest'});}else input.removeAttribute('aria-activedescendant');}
function chooseOverviewPoint(id,{focus=true}={}){
 const point=points.get(id);if(route!=='overview'||!point?.quizEligible||overview.meridian&&point.meridianCode!==overview.meridian)return;
 overview.id=id;closeOverviewMatches();paintOverviewDetail();for(const choice of panel.querySelectorAll('[data-point-id]'))choice.setAttribute('aria-pressed',String(choice.dataset.pointId===id));scene?.select(id);
 if(focus){scene?.focusPoint(id);if(matchMedia('(max-width:700px)').matches){$('#overview-search').blur();window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'});}}
 announce(point.name+'，'+point.positiontext);
}
function selectedIds(){return config.scopeMode==='all'?eligible.map(p=>p.id):[...config.selectedPointIds];}
function configOption(name,value,label,checked,onChange){return element('label',{class:'choice'},element('input',{type:'radio',name,value,checked,onchange:onChange}),label);}
function renderSetup(){
 main.className='app-main wrap setup';$('#scene-region').hidden=true;meridianHint=false;scene?.setMeridians(false);
 const modeTitle=config.mode==='name'?'看點猜名':'看名找點';
 const scopeField=element('fieldset',{class:'config-section'},element('legend',{},'練習範圍'),element('div',{class:'radio-row'},configOption('scope-mode','all','全部穴位',config.scopeMode==='all',()=>{config.scopeMode='all';updateSetup();}),configOption('scope-mode','custom','自選',config.scopeMode==='custom',()=>{config.scopeMode='custom';updateSetup();})));
 const countField=element('fieldset',{class:'config-section'},element('legend',{},'題數'),element('div',{class:'radio-row'},[10,20].map(count=>configOption('question-count',String(count),count+' 題',config.questionCount===count,()=>{config.questionCount=count;updateSetup();}))));
 const start=button(ready?'開始測驗':'模型載入中…',startExam,'primary config-start');start.id='start-exam';
 const file=element('input',{type:'file',accept:'.json,application/json',hidden:true,onchange:async()=>{
  const chosen=file.files?.[0];
  if(!chosen)return;
  const isCurrent=()=>file.isConnected&&file.files?.[0]===chosen;
  try{
   if(chosen.size>1000000)throw new Error('檔案超過 1 MB，請選擇範圍 JSON。');
   const text=await chosen.text();
   if(!isCurrent())return;
   const imported=parseScope(text,data);
   config.selectedPointIds=new Set(imported.selectedPointIds);
   config.scopeMode='custom';
   config.questionCount=imported.questionCount;
   renderSetup();
   scopeMessage(`已匯入 ${imported.selectedPointIds.length} 個穴位。${imported.unknown?` 略過 ${imported.unknown} 個未知代碼。`:''}${imported.excluded?` 略過 ${imported.excluded} 個不出題點位。`:''}${imported.versionMismatch?' 題庫版本不同，已按目前題庫核對。':''}`);
  }catch(error){
   if(isCurrent())scopeMessage(error.message,true);
  }finally{
   if(file.files?.[0]===chosen)file.value='';
  }
 }});
 const tools=element('div',{class:'import-export'},button('匯入範圍',()=>file.click()),button('匯出範圍',exportScope));
 const search=element('input',{type:'search',id:'point-search',placeholder:'例如：合谷、LI4',autocomplete:'off',oninput:filterPoints});
 const list=element('div',{id:'scope-list'});
 const groups=new Map();for(const p of eligible){const key=p.meridianCode;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p);}
 for(const [code,rows] of groups){const details=element('details',{class:'meridian-group','data-meridian':code},element('summary',{},element('span',{class:'meridian-summary-text'},rows[0].meridian),element('span',{class:'group-count','data-count':code},'')),button('選取這一經絡',()=>{const all=rows.every(p=>config.selectedPointIds.has(p.id));for(const p of rows){if(all)config.selectedPointIds.delete(p.id);else config.selectedPointIds.add(p.id);}config.scopeMode='custom';syncChecks();updateSetup();},'group-select'),element('div',{class:'point-grid'},rows.map(p=>element('label',{class:'point-choice','data-id':p.id},element('input',{type:'checkbox',name:'point',value:p.id,checked:config.selectedPointIds.has(p.id),onchange:event=>{if(event.target.checked)config.selectedPointIds.add(p.id);else config.selectedPointIds.delete(p.id);config.scopeMode='custom';updateSetup();}}),element('span',{},p.name)))));list.append(details);}
 const chooser=element('div',{id:'scope-chooser'},element('label',{for:'point-search',class:'sr-only'},'搜尋穴位名稱或原代碼'),element('div',{class:'scope-search'},search),element('div',{class:'scope-tools'},element('div',{class:'button-row'},button('全選',()=>{config.selectedPointIds=new Set(eligible.map(p=>p.id));config.scopeMode='custom';syncChecks();updateSetup();},'text-button'),button('清空',()=>{config.selectedPointIds.clear();config.scopeMode='custom';syncChecks();updateSetup();},'text-button'))),list,element('p',{id:'search-empty',class:'muted',hidden:true},'找不到符合的穴位名稱或代碼。'));
 const summary=element('div',{class:'config-section scope-count'},element('div',{class:'scope-summary'},element('span',{id:'scope-count'},''),element('small',{},'個穴位')),start,element('p',{id:'shrink-note',class:'shrink-note',hidden:true}),tools,file,element('p',{class:'scope-message',id:'scope-message',role:'status'}));
 panel.replaceChildren(button('← 回首頁',()=>changeRoute('home'),'quiet-button back-button'),element('p',{class:'eyebrow'},modeTitle+' / 設定範圍'),element('h1',{},'這次想練哪些穴位？'),element('div',{class:'setup-grid'},chooser,element('aside',{class:'setup-options','aria-label':'測驗設定'},scopeField,countField,summary)));
 updateSetup();
}
function scopeMessage(message,error=false){const target=$('#scope-message');target.textContent=message;target.classList.toggle('error',error);announce(message);}
function syncChecks(){for(const input of panel.querySelectorAll('input[name="point"]'))input.checked=config.selectedPointIds.has(input.value);}
function updateSetup(){
 const ids=selectedIds(),count=ids.length;$('#scope-count').textContent=count;
 const start=$('#start-exam');start.disabled=!count||!ready;start.textContent=ready?'開始測驗':'模型載入中…';$('#shrink-note').hidden=count===0||count>=config.questionCount;$('#shrink-note').textContent=`目前範圍不足 ${config.questionCount} 題，本次將練習 ${count} 題。`;
 $('#scope-chooser').hidden=config.scopeMode!=='custom';for(const input of panel.querySelectorAll('input[name="scope-mode"]'))input.checked=input.value===config.scopeMode;
 for(const counter of panel.querySelectorAll('[data-count]')){const rows=eligible.filter(p=>p.meridianCode===counter.dataset.count),n=rows.filter(p=>config.selectedPointIds.has(p.id)).length;counter.textContent=n+' / '+rows.length;}
}
function filterPoints(){const query=normalizeAnswer($('#point-search').value).toLocaleLowerCase('zh-TW');let total=0;for(const group of panel.querySelectorAll('.meridian-group')){let count=0;for(const label of group.querySelectorAll('.point-choice')){const p=points.get(label.dataset.id),matches=!query||[p.name,p.id,...p.variants].some(s=>s.toLocaleLowerCase('zh-TW').includes(query));label.hidden=!matches;if(matches)count++;}group.hidden=count===0;if(query&&count)group.open=true;total+=count;}$('#search-empty').hidden=total>0;}
function exportScope(){const content=serializeScope({selectedPointIds:selectedIds(),questionCount:config.questionCount},data.dataVersion),blob=new Blob([content],{type:'application/json'}),url=URL.createObjectURL(blob),anchor=element('a',{href:url,download:scopeFilename()});document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);scopeMessage('範圍 JSON 已準備下載。');}
function startExam(){if(!ready)return;try{exam=createExam({mode:config.mode,questionCount:config.questionCount,selectedPointIds:selectedIds()},data);suspended=null;store('local',SCOPE_KEY,serializeScope({selectedPointIds:exam.scopeIds,questionCount:exam.questionCount},data.dataVersion));selected=null;meridianHint=false;lastFeedback='';saveExam();changeRoute('quiz');syncScene(true);}catch(error){scopeMessage(error.message,true);}}
function resumeInputFocus(){if(matchMedia('(pointer:fine)').matches)$('#name-answer')?.focus({preventScroll:true});}
function renderQuiz(){
 main.className='app-main wrap split quiz';$('#scene-region').hidden=false;const response=exam.responses[exam.index],target=points.get(response.id),remaining=3-response.attempts.length;
 const progress=element('div',{class:'quiz-header'},element('div',{class:'quiz-progress'},element('span',{},`${exam.mode==='name'?'看點猜名':'看名找點'} · 第 ${exam.index+1} / ${exam.order.length} 題`),button('離開測驗',leaveExam,'leave-button')),element('progress',{max:exam.order.length,value:exam.index,'aria-label':'已完成題數'}));
 const title=element('h1',{class:'question-title'},exam.mode==='name'?'這是哪一個穴位？':target.name);
 const attempts=element('div',{class:'attempts','aria-label':`剩餘 ${remaining} 次機會`},[0,1,2].map(i=>element('span',{class:'attempt-dot'+(i<response.attempts.length?' used':''),'aria-hidden':'true'})),element('span',{},response.resolved?'本題已完成':`還有 ${remaining} 次機會`));
 const nodes=[progress,title];
 if(!response.resolved&&exam.mode==='name'){
  const input=element('input',{id:'name-answer',name:'answer',type:'text',autocomplete:'off',autocapitalize:'off',spellcheck:false,maxLength:64,enterKeyHint:'done',oncompositionstart:()=>{composing=true;},oncompositionend:()=>{composing=false;compositionEnded=performance.now();},onkeydown:event=>{if(event.key==='Enter'&&(event.isComposing||composing||event.keyCode===229||performance.now()-compositionEnded<100))event.preventDefault();}});
  nodes.push(element('form',{class:'answer-form',onsubmit:event=>{event.preventDefault();if(composing||performance.now()-compositionEnded<100)return;submit(input.value);}},element('label',{for:'name-answer'},'穴位名稱'),input,element('button',{type:'submit',class:'primary'},'確認答案')));
 }else if(!response.resolved){nodes.push(element('div',{id:'selection-status',class:'selection-status'+(selected?'':' empty'),role:'status'},selected?'已選取點位':'尚未選取點位'),element('button',{id:'confirm-location',type:'button',class:'primary location-confirm',disabled:!selected,onclick:()=>submit(selected)},'確認位置'));}
 nodes.push(attempts);
 if(response.resolved){const correct=response.correct;nodes.push(element('div',{class:'feedback'+(correct?'':' incorrect'),role:'status'},element('h2',{},correct?'答對了':`本題正解：${target.name}`),correct?element('p',{class:'position-text'},`正確，${target.positiontext}`):[element('p',{class:'feedback-explanation'},'已在模型標正確位置，此題無得分'),element('p',{class:'position-text'},target.positiontext)]),button(exam.index===exam.order.length-1?'查看結果':'下一題',()=>{exam=nextQuestion(exam);selected=null;lastFeedback='';meridianHint=false;saveExam();if(exam.status==='complete'){changeRoute('results');}else{renderQuiz();syncScene(true);window.scrollTo(0,0);resumeInputFocus();}},'primary next-button'));}
 else if(lastFeedback)nodes.push(element('p',{class:'inline-error',role:'status'},lastFeedback));
 nodes.push(element('label',{class:'hint-toggle'},element('input',{id:'meridian-hint',type:'checkbox',checked:meridianHint,onchange:event=>{meridianHint=event.target.checked;scene?.setMeridians(meridianHint);$('#hint-text').textContent=meridianHint?target.meridian:'';}}),'顯示經絡提示（不扣分）'),element('p',{id:'hint-text',class:'hint-text'},meridianHint?target.meridian:''));
 panel.replaceChildren(...nodes);
}
function syncScene(focus=false){if(!scene||!exam)return;const response=exam.responses[exam.index];if(!response)return;if(response.resolved){setSceneMode(exam.mode==='name'?'name':'review',response.id);scene.select(response.id,'correct');if(focus)scene.focusPoint(response.id);}else{setSceneMode(exam.mode,response.id);scene.select(exam.mode==='name'?response.id:selected);if(focus){if(exam.mode==='name')scene.focusPoint(response.id);else scene.view('reset');}}}
function submit(value){
 if(!ready||!exam||composing)return;if(exam.mode==='name'&&!normalizeAnswer(value)){lastFeedback='請先輸入穴位名稱。';renderQuiz();resumeInputFocus();return;}
 const next=answerExam(exam,value,points);if(next===exam)return;exam=next;saveExam();const row=exam.responses[exam.index];lastFeedback=row.resolved?'':`尚未答對，還有 ${3-row.attempts.length} 次機會。`;
 if(exam.mode==='location'&&!row.correct){scene.select(selected,'wrong');selected=null;}
 renderQuiz();if(row.resolved){syncScene(true);announce(row.correct?'答對了。按下一題繼續。':`本題正解是${points.get(row.id).name}。`);$('.next-button')?.focus({preventScroll:true});}else{announce(lastFeedback);resumeInputFocus();}
}
function handlePick(result){if(route==='overview'){if(result.kind==='point')chooseOverviewPoint(result.id,{focus:false});else announce(result.kind==='crowded'?'這裡點位較密，已拉近。請再選一次。':'這裡沒有可選取的穴位，請旋轉或拉近後重試。');return;}if(route!=='quiz'||exam.mode!=='location'||exam.responses[exam.index].resolved)return;if(result.kind==='crowded'){announce('這裡點位較密，已拉近。請再選一次。');$('#selection-status').textContent='這裡點位較密，已拉近；請再選一次。';return;}if(result.kind==='empty'){announce('這裡沒有可選取且未被人體遮擋的點位，請旋轉或拉近後重試。');return;}selected=result.id;scene.select(selected);$('#selection-status').textContent='已選擇一個點位，請確認位置。';$('#selection-status').classList.remove('empty');$('#confirm-location').disabled=false;announce('已選取點位。尚未扣除作答機會，請確認位置。');}
function renderResults(){
 main.className='app-main wrap split results';$('#scene-region').hidden=false;setSceneMode('home');scene?.setMeridians(false);scene?.view('reset');const result=examResult(exam,points);
 panel.replaceChildren(element('h1',{},'測驗結果'),element('div',{class:'score-number'},String(result.score),element('small',{},'分')),element('p',{class:'result-summary'},`${result.correct} / ${result.total} 題答對`),element('h2',{},'本次錯題'),result.wrong.length?element('ul',{class:'wrong-list'},result.wrong.map(name=>element('li',{},name))):element('p',{class:'muted',style:'margin:12px 0 28px'},'沒有錯題。'),element('div',{class:'result-actions'},button('相同範圍再測一次',()=>{config={mode:exam.mode,questionCount:exam.questionCount,scopeMode:'custom',selectedPointIds:new Set(exam.scopeIds)};startExam();},'primary'),button('回首頁並重設',()=>{exam=null;config=null;selected=null;suspended=null;store('local',SCOPE_KEY,null);saveExam();changeRoute('home');})));announce(`測驗完成，${result.score} 分，${result.correct} 題答對。`);
}
async function confirmLeave(){if(confirming)return false;confirming=true;const dialog=$('#confirm-dialog');dialog.returnValue='';dialog.showModal();const result=await new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true}));confirming=false;return result;}
async function leaveExam(){await requestRoute('home');}
async function initScene(){
 if(rebuilding)return;rebuilding=true;ready=false;const status=$('#model-status');status.hidden=false;status.classList.remove('failed');$('#model-status-text').textContent='正在載入人體模型…';$('#model-retry').hidden=true;
 try{if(scene)await scene.dispose();scene=new AcupointScene($('#canvas-host'),geometry.points,data.points,{onReady:()=>{ready=true;status.hidden=true;if(route==='setup')updateSetup();if(route==='quiz')syncScene(true);else if(route==='overview'){setSceneMode('overview');scene.setMeridianFilter(overview.meridian);scene.select(overview.id);if(overview.id)scene.focusPoint(overview.id);}else scene.setMeridians(route==='home');},onPick:handlePick,onLost:message=>{ready=false;$('#model-status').hidden=false;$('#model-status').classList.add('failed');$('#model-status-text').textContent=message;$('#model-retry').hidden=false;saveExam();if(route==='setup')updateSetup();announce(message);},onRestore:()=>{initScene();},onFrame:({position,visible,tone})=>{const ring=$('#selection-ring');ring.hidden=!visible||!position||route==='home'||route==='results'||route==='setup';if(position){ring.style.left=position.x+'px';ring.style.top=position.y+'px';ring.className='selection-ring '+(tone??'');}}});await scene.init();}
 catch(error){console.error(error);ready=false;if(scene)await scene.dispose();status.hidden=false;status.classList.add('failed');$('#model-status-text').textContent='無法載入 3D 模型。請使用支援 WebGL2 的瀏覽器，並確認模型檔案可讀取。';$('#model-retry').hidden=false;announce('3D 模型載入失敗，可按重新載入重試。');if(route==='setup')updateSetup();}
 finally{rebuilding=false;}
}
function diagnostics(){const details=scene?.diagnostics()??{};$('#diagnostics-list').replaceChildren(...[['實際後端',details.backend??'尚未載入'],['GPU 資訊',details.gpu??'瀏覽器未提供'],['three.js',details.three??'0.187.0'],['像素倍率',String(details.dpr??'—')],['可出題點位',String(details.pointCount??0)],['點位繪製批次',String(details.drawBatches??0)],['顯示狀態',details.lost?'已中斷':ready?'可使用':'載入中'],['離線狀態',offlineStatus()]].flatMap(([key,value])=>[element('dt',{},key),element('dd',{},value)]));}
$('#diagnostics-button').addEventListener('click',()=>{diagnostics();$('#diagnostics-dialog').showModal();});$('#diagnostics-close').addEventListener('click',()=>$('#diagnostics-dialog').close());$('#renderer-rebuild').addEventListener('click',()=>{$('#diagnostics-dialog').close();initScene();});$('#model-retry').addEventListener('click',initScene);
function updateThemeControl(){const dark=document.documentElement.dataset.theme==='dark'||(!document.documentElement.dataset.theme&&matchMedia('(prefers-color-scheme:dark)').matches),control=$('#theme-button');control.setAttribute('aria-label',dark?'切換淺色模式':'切換深色模式');control.title=control.getAttribute('aria-label');control.setAttribute('aria-pressed',String(dark));}
const savedTheme=readStore('local',THEME_KEY);if(['light','dark'].includes(savedTheme))document.documentElement.dataset.theme=savedTheme;updateThemeControl();
matchMedia('(prefers-color-scheme:dark)').addEventListener('change',updateThemeControl);
$('#theme-button').addEventListener('click',()=>{const dark=$('#theme-button').getAttribute('aria-pressed')==='true';document.documentElement.dataset.theme=dark?'light':'dark';store('local',THEME_KEY,document.documentElement.dataset.theme);updateThemeControl();});
$('#settings-button').addEventListener('click',()=>toggleSettings($('#settings-menu').hidden));
$('#settings-shell').addEventListener('keydown',event=>{const controls=[$('#settings-button'),$('#theme-button'),$('#page-button')];if(event.key==='Escape'){event.preventDefault();toggleSettings(false);controls[0].focus();}else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();toggleSettings(true);let index=controls.indexOf(document.activeElement);index=event.key==='Home'?0:event.key==='End'?2:(index+(event.key==='ArrowDown'?1:-1)+3)%3;controls[index].focus();}});
$('#settings-shell').addEventListener('focusout',event=>{if(!event.currentTarget.contains(event.relatedTarget))toggleSettings(false);});
document.addEventListener('pointerdown',event=>{if(!$('#settings-shell').contains(event.target))toggleSettings(false);if(!event.target.closest('.overview-search-wrap'))closeOverviewMatches();if(!event.target.closest('.overview-filter'))toggleOverviewMeridians(false);});
panel.addEventListener('focusout',event=>{if(event.target.closest('.overview-filter')&&!event.relatedTarget?.closest('.overview-filter'))toggleOverviewMeridians(false);});
addEventListener('resize',positionOverviewMeridians);addEventListener('scroll',()=>toggleOverviewMeridians(false),{passive:true});window.visualViewport?.addEventListener('resize',positionOverviewMeridians);
panel.addEventListener('focusout',event=>{if(event.target.id==='overview-search'&&!event.relatedTarget?.closest('#overview-matches'))closeOverviewMatches();});
for(const link of [$('.brand'),$('#page-button')])link.addEventListener('click',event=>{if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();requestRoute(link.hash.slice(1));});
for(const control of document.querySelectorAll('[data-view]'))control.addEventListener('click',()=>scene?.view(control.dataset.view));
addEventListener('hashchange',()=>{const next=location.hash.slice(1);if(next===route||next==='content')return;requestRoute(resolveRoute(next),{historyMode:'none'});});
addEventListener('pagehide',saveExam);addEventListener('beforeunload',event=>{if(exam?.status==='active'){saveExam();event.preventDefault();event.returnValue='';}});
function viewport(){const height=window.visualViewport?.height??innerHeight;document.documentElement.style.setProperty('--viewport-height',height+'px');$('#scene-region').classList.toggle('keyboard-open',height<innerHeight*.75&&document.activeElement?.id==='name-answer');}
window.visualViewport?.addEventListener('resize',viewport);addEventListener('resize',viewport);viewport();
async function boot(){try{const responses=await Promise.all(['../data/points.json','../data/geometry.json'].map(file=>fetch(new URL(file,import.meta.url))));for(const response of responses)if(!response.ok)throw new Error('題庫檔案無法讀取。');[data,geometry]=await Promise.all(responses.map(response=>response.json()));if(data.reviewStatus!=='approved'||data.dataVersion!==geometry.dataVersion||data.sourceModelSha256!==geometry.sourceModelSha256)throw new Error('題庫審校狀態或模型版本不相符。');points=new Map(data.points.map(p=>[p.id,p]));eligible=data.points.filter(p=>p.quizEligible);if(eligible.length!==396||geometry.points.length!==396)throw new Error('題庫數量與核准資料不符。');const saved=readStore('session',SESSION_KEY);suspended=restoreExam(saved,data);if(saved&&!suspended){store('session',SESSION_KEY,null);notice('上次進度不完整或版本不同，已清除。');}await changeRoute(location.hash.slice(1),{focus:false,historyMode:'replace',animate:false});await initScene();if(location.hostname==='127.0.0.1'&&new URLSearchParams(location.search).has('qa')){const label=new URLSearchParams(location.search).get('qa'),qa=await import(label.startsWith('overview')?'../__qa/overview-harness.js':'../__qa/browser-harness.js');await qa.run({get scene(){return scene;},get exam(){return exam;},get ready(){return ready;},get route(){return route;},data,geometry,points,changeRoute,requestRoute,chooseOverviewPoint,startExam,submit,handlePick,syncScene,renderQuiz,saveExam,restoreExam,async rebuild(){await initScene();},setConfig(value){config={...value,selectedPointIds:new Set(value.selectedPointIds)};},setExam(value){exam=value;}});}}
 catch(error){console.error(error);panel.replaceChildren(element('div',{class:'data-error'},element('p',{class:'eyebrow'},'題庫無法載入'),element('h1',{},'請確認檔案後再試一次。'),element('p',{class:'error',style:'margin:20px 0'},error.message),button('重新載入',()=>location.reload(),'primary')));}}
registerPwa();
boot();
