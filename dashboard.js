'use strict';
let editing=null, visibleCount=12;
const icons={
 home:'M3 10 12 3 21 10V21H15V14H9V21H3Z',
 food:'M4 3V9Q4 13 8 13T12 9V3M8 3V21M20 3Q15 6 16 14H20V3M20 14V21',
 diary:'M3 5H21V21H3ZM7 3V7M17 3V7M6 14H9L11 10L14 17L16 14H18',
 ai:'M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 2V8M16 5H22',
 more:'M5 11H6V12H5ZM12 11H13V12H12ZM19 11H20V12H19Z',
 doctors:'M4 8H9V3H15V8H20V15H15V20H9V15H4Z',
 plan:'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12ZM12 7V12L16 14',
 sun:'M17 12A5 5 0 1 1 7 12A5 5 0 1 1 17 12ZM12 1V3M12 21V23M1 12H3M21 12H23M4 4L6 6M18 18L20 20M4 20L6 18M18 6L20 4',
 moon:'M20 15A9 9 0 0 1 9 4A9 9 0 1 0 20 15Z',
 drop:'M12 2C10 6 5 10 5 14A7 7 0 0 0 19 14C19 10 14 6 12 2Z'
};
function icon(key){
 return '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[key]+'"/></svg>';
}
function initDashboard(){
 const connectivity=()=>{$('offline').hidden=navigator.onLine};
 window.addEventListener('offline',connectivity);
 window.addEventListener('online',connectivity);
 connectivity();
 const media=matchMedia('(prefers-color-scheme:light)');
 let choice='auto';
 try{choice=localStorage.getItem('level-theme')||choice}catch{}
 function apply(){
   const light=choice==='light'||choice==='auto'&&media.matches;
   document.documentElement.dataset.mode=light?'light':'dark';
   $('theme').innerHTML=icon(light?'moon':'sun');
   $('theme').title=light?'Тёмная тема':'Светлая тема';
 }
 $('appearance').value=choice;
 $('appearance').onchange=()=>{choice=$('appearance').value;try{localStorage.setItem('level-theme',choice)}catch{}apply()};
 setupPlan();
 for(const [selector,label] of [['.trends','График глюкозы'],['#feed','Лента дня']]){
   const box=document.querySelector(selector).closest('.glass');
   const control=document.createElement('label');
   control.className='tg';
   const check=document.createElement('input');check.type='checkbox';check.checked=true;
   control.append(check,label);$('widgets').append(control);
   try{check.checked=localStorage.getItem('widget-'+selector)!=='hide'}catch{}
   box.hidden=!check.checked;
   check.onchange=()=>{box.hidden=!check.checked;try{localStorage.setItem('widget-'+selector,check.checked?'show':'hide')}catch{}};
 }
 media.addEventListener('change',apply);
 $('theme').onclick=()=>{
   choice=document.documentElement.dataset.mode==='light'?'dark':'light';
   $('appearance').value=choice;try{localStorage.setItem('level-theme',choice)}catch{}
   apply();
 };
 apply();
 document.querySelectorAll('[data-t]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.t)));
 document.querySelectorAll('.home-actions button').forEach((b,i)=>b.insertAdjacentHTML('afterbegin',icon(['food','plan','doctors','ai'][i])));
 document.querySelectorAll('.period').forEach(s=>{
   s.innerHTML='<option value="1">24 часа</option><option value="7">7 дней</option><option value="14">14 дней</option><option value="30">30 дней</option>';
   s.onchange=()=>{if(saving){s.value=S.p;return}document.querySelector('[data-p="'+s.value+'"]').click()};
 });
 $('feedDate').value=levelInputDate();
 $('feedDate').onchange=renderFeed;
 $('gv').onkeydown=e=>{if(e.key==='Enter')add()};
}
function newReading(){clearEdit();go('diary');$('gv').focus()}
function clearEdit(){
 $('memo').value='';$('readingExtra').open=false;
 editing=null;
 $('formTitle').textContent='Новое измерение';
 $('gv').value=$('gt').value=$('gerr').textContent='';
 $('cancelEdit').hidden=true;
 for(const id of ['gc','gm','ga'])$(id).selectedIndex=0;
}
function editReading(x){
 if(saving)return;
 editing=x; $('memo').value=x.memo||'';$('readingExtra').open=!!x.memo;
 $('formTitle').textContent='Изменить измерение';
 $('gv').value=x.v;
 $('gt').value=levelInputDate(x.t)+'T'+clock(x.t);
 $('gc').value=x.c;$('gm').value=x.m;$('ga').value=x.a;
 $('cancelEdit').hidden=false;
 $('gv').focus();
}
const clock=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
const dateTime=t=>new Date(t).toLocaleDateString('ru-RU')+' · '+clock(t);
const valueText=v=>v.toFixed(1).replace('.',',');
function renderFeed(){
 const day=$('feedDate').value||levelInputDate();
 const events=S.e.filter(x=>levelInputDate(x.t)===day).map(x=>[x.t,'drop',valueText(x.v)+' ммоль/л',[x.c,x.memo].filter(Boolean).join(' · ')]);
 for(const m of S.meals||[])if(levelInputDate(m.time)===day){
   const known=m.items.every(i=>Number.isFinite(i.grams)&&Number.isFinite(i.carbs));
   const summary=mealValue(m.items);
   events.push([m.time,'food',m.items.map(item=>item.name).join(', '),summary]);
 }
 for(const m of S.extra?.moves||[])if(levelInputDate(m.time)===day)events.push([m.time,'plan',m.name,m.minutes+' мин']);
 for(const visit of S.care?.visits||[])if(levelInputDate(visit.time)===day)events.push([visit.time,'doctors',visit.name,'Приём · '+visit.format]);
 $('feed').innerHTML=events.sort((a,b)=>b[0]-a[0]).map(([t,k,label,context])=>
 '<div class="event">'+icon(k)+'<div><b>'+esc(label)+'</b><br><span class="sub">'+esc(context)+'</span></div><time>'+clock(t)+'</time></div>').join('')||
 '<p class="sub">Здесь появятся измерения, еда и визиты к врачу за выбранный день.</p>';
}
function plot(rows,from,end,period=S.p){
 const max=Math.ceil(rows.reduce((m,r)=>Math.max(m,r.v),Math.max(S.hi,10))/4)*4;
 const y=v=>132-v/max*116;
 const x=t=>32+272*(t-from)/(end-from);
 let html='<rect x="32" width="272" y="'+y(S.hi)+'" height="'+(y(S.lo)-y(S.hi))+'" fill="#32bc99" opacity=".14"/>';
 for(let i=0;i<=4;i++){
   const v=max*i/4;
   html+='<path stroke="currentColor" stroke-opacity=".16" stroke-dasharray="3 3" d="M32 '+y(v)+'H304"/><text x="23" text-anchor="end" y="'+(y(v)+4)+'">'+v+'</text>';
 }
 for(let i=0;i<=4;i++){
   const t=from+(end-from)*i/4;
   html+='<text x="'+x(t)+'" y="152" text-anchor="middle">'+(period===1?clock(t):new Date(t).toLocaleDateString('ru',{month:'2-digit',day:'2-digit'}))+'</text>';
 }
 const points=[];
 const stride=Math.ceil(rows.length/180)||1;
 for(let i=0;i<rows.length;i+=stride){
   const part=rows.slice(i,i+stride);
   const byValue=part.slice().sort((a,b)=>a.v-b.v);
   points.push(...new Set([part[0],byValue[0],byValue.at(-1),part.at(-1)].sort((a,b)=>a.t-b.t)));
 }
 if(points.length){
   html+='<polyline stroke="var(--line)" stroke-width="2" fill="none" stroke-linejoin="round" points="'+points.map(r=>x(r.t)+','+y(r.v)).join(' ')+'"/>';
   for(const r of points)html+='<circle cx="'+x(r.t)+'" cy="'+y(r.v)+'" r="3" fill="var(--line)" stroke="var(--card)"><title>'+dateTime(r.t)+' · '+valueText(r.v)+' ммоль/л</title></circle>';
 }else html+='<text x="168" y="70" text-anchor="middle">Нет измерений за период</text>';
 $('inspectPoint').hidden=!rows.length;
 $('selectedPoint').textContent='';
 $('cursor').max=Math.max(0,rows.length-1);
 $('cursor').value=$('cursor').max;
 function inspect(){
   const row=rows[+$('cursor').value];
   if(!row)return;
   $('selectedPoint').textContent=dateTime(row.t)+' · '+valueText(row.v)+' ммоль/л · '+row.c;
   const marker=$('ch').querySelector('.marker');
   if(marker){marker.setAttribute('cx',x(row.t));marker.setAttribute('cy',y(row.v))}
 }
 $('cursor').oninput=inspect;
 $('ch').onclick=event=>{
   if(!rows.length)return;
   const pt=$('ch').createSVGPoint();pt.x=event.clientX;pt.y=event.clientY;
   const px=pt.matrixTransform($('ch').getScreenCTM().inverse()).x;
   $('cursor').value=rows.reduce((best,row,i)=>Math.abs(x(row.t)-px)<Math.abs(x(rows[best].t)-px)?i:best,0);
   inspect();
 };
 return html;
}
function updateDashboard(rows,from,end){
 const last=S.e.at(-1), n=rows.length;
 const average=n?valueText(rows.reduce((a,x)=>a+x.v,0)/n):'—';
 $('today').textContent=new Date().toLocaleDateString('ru',{weekday:'long',day:'numeric',month:'long'});
 $('stamp').textContent=last?dateTime(last.t)+' · '+last.c:'Здесь появятся дата и время замера';
 const plan=S.plansByDate?.[levelInputDate()]||S.dayPlan;
 const next=plan&&[[plan.breakfast,'Завтрак'],[plan.lunch,'Обед'],[plan.dinner,'Ужин'],[plan.activityTime,plan.activity],[plan.sleep,'Сон']].filter(([t,label])=>label&&t&&t>=clock(end)).sort()[0];
 $('nextPlan').textContent=next?next.join(' · '):'Расписание дня';
 document.querySelectorAll('.period').forEach(s=>s.value=S.p);
 $('ch').innerHTML=plot(rows,from,end);
 const graph=$('ch').outerHTML.replace(' id="ch"','');
 $('overview').innerHTML=graph;
 if(n){
   $('ch').insertAdjacentHTML('beforeend','<circle class="marker" r="6" fill="none" stroke="var(--line)" stroke-width="2"/>');
   $('cursor').oninput();
 }
 const stats='Измерений за период · '+n+'<br>Среднее · '+average+' ммоль/л<br>В диапазоне '+String(S.lo).replace('.',',')+'–'+String(S.hi).replace('.',',')+' ммоль/л · '+(n?inR(rows)+' из '+n+' ('+Math.round(100*inR(rows)/n)+'%)':'—');
 $('tir').dataset.summary=stats.replaceAll('<br>',' · ');
 $('tir').innerHTML=metrics(rows);
 $('rep').innerHTML='<p>'+dateTime(from)+' — '+dateTime(end)+'</p>'+stats+graph+'<p>Показана доля отдельных измерений. Значения между ними неизвестны.</p>';
 $('clearGuest').hidden=!!U;
 $('privacy').textContent=U?'Сервер хранит дневник и историю чата в вашем аккаунте.':'Дневник доступен всем, кто пользуется этим профилем браузера. Выход не стирает гостевые записи.';
 renderCare(rows,from,end);
 renderInsights(rows);
 renderFeed();
 renderRows();
}
function renderRows(){
 const list=$('list'),term=$('searchLog').value.trim().toLowerCase();
 $('searchLog').hidden=!S.e.length&&!term;
 const filtered=[];
 for(let i=S.e.length-1;i>=0&&filtered.length<=visibleCount;i--){
   const r=S.e[i];
   if(!term||[r.memo,r.c,r.a,r.m,dateTime(r.t),valueText(r.v)].join(' ').toLowerCase().includes(term))filtered.push(i);
 }
 list.innerHTML=filtered.length?'':'<p class="sub">'+(term?'Совпадений нет':'Записей пока нет')+'</p>';
 filtered.slice(0,visibleCount).forEach(i=>{
   const r=S.e[i];
   const row=document.createElement('div');
   row.className='reading';
   row.innerHTML='<div><b>'+valueText(r.v)+' ммоль/л</b> · '+esc(r.c)+'<br><span class="sub">'+[dateTime(r.t),r.a,r.m,r.memo].filter(Boolean).map(esc).join(' · ')+'</span></div><button>Изменить</button><button class="dng del" data-i="'+i+'" aria-label="Удалить запись">×</button>';
   row.querySelector('button').onclick=()=>editReading(r);
   list.append(row);
 });
 if(filtered.length>visibleCount){
   const more=document.createElement('button');more.textContent='Показать ещё';
   more.onclick=()=>{visibleCount+=12;renderRows()};list.append(more);
 }
}
function downloadCSV(){
 const end=Date.now(),rows=S.e.filter(x=>x.t<=end&&x.t>=end-S.p*864e5);
 if(!rows.length)return note('За выбранный период нет измерений.');
 const cell=v=>'"'+String(v).replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"';
 const includeMemo=$('more').classList.contains('on')&&$('withNotes').checked;
 const csv=[['Время (местное)','Глюкоза (ммоль/л)','Контекст','Активность','Самочувствие',...(includeMemo?['Заметки']:[])],...rows.map(x=>[dateTime(x.t),String(x.v).replace('.',','),x.c,x.a,x.m,...(includeMemo?[x.memo||""]:[])])].map(r=>r.map(cell).join(';')).join('\r\n');
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
 a.download='Level-'+levelInputDate()+'-'+S.p+'d.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function renderInsights(rows){
 const groups=new Map();
 for(const x of rows){
   const key=x.c||'Без отметки';
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(x.v);
 }
 const days=new Set(rows.map(r=>levelInputDate(r.t))).size;
 const low=rows.filter(r=>r.v<S.lo).length,inside=inR(rows);
 const counts=[low,inside,rows.length-low-inside];
 const spans=counts.map(n=>'<i style="flex:'+n+'"></i>').join('');
 const labels=['Ниже','В диапазоне','Выше'].map((title,i)=>'<span>'+title+' · <b>'+counts[i]+'</b></span>').join('');
 const distribution=rows.length?'<div class="bar" aria-hidden="true">'+spans+'</div><div class="barLegend">'+labels+'</div>':'';
 $('distribution').innerHTML=distribution;
 $('reportDistribution').innerHTML=distribution;
 
 $('insights').innerHTML='<p>Дней с измерениями · '+days+'</p>'+Array.from(groups,([key,values])=>{
   const mean=values.reduce((sum,v)=>sum+v,0)/values.length;
   return '<div class="between"><b>'+esc(key)+' ('+values.length+')</b><span>'+(values.length<2?'Одно измерение':'Среднее '+valueText(mean)+' ммоль/л')+'</span></div>';
 }).join('')+'<p class="sub">В скобках указано число замеров. Среднее равно сумме значений, делённой на их количество.</p>';
}
function chosenMealTime(){
 return new Date(($('mealDay').value||levelInputDate())+'T'+clock(Date.now())).getTime();
}
function renderFavorites(){
 const list=$('favoriteList');list.replaceChildren();
 if(!S.favorites?.length)list.textContent='Выберите «В избранное» в записи дневника еды.';
 for(const meal of S.favorites||[]){
   const row=document.createElement('div');row.className='reading';
   const label=document.createElement('div');label.textContent=meal.items.map(i=>i.name).join(', ');
   const copy=document.createElement('button');copy.textContent='Повторить';
   copy.onclick=()=>showLevelMeal({...meal,id:crypto.randomUUID(),time:chosenMealTime()});
   const remove=document.createElement('button');remove.textContent='Убрать';
   remove.onclick=()=>changeFavorite(meal,true);
   row.append(label,copy,remove);list.append(row);
 }
}
async function changeFavorite(meal,remove=false){
 if(saving)return;
 const old=S.favorites||[];
 const next=old.filter(m=>m.id!==meal.id);
 if(!remove&&next.length>=30)return note('В избранном уже 30 блюд.');
 S.favorites=remove?next:[...next,structuredClone(meal)];
 if(!await save())S.favorites=old;
 else note(remove?'Убрано из избранного':'Сохранено в избранном');
 renderFavorites();
}
async function eraseGuest(){
 if(U||saving||!cf('Удалить все гостевые записи из этого браузера?'))return;
 const prev=S;S=cleanS(null);
 if(!await save()){S=prev;return}
 resetUI();render();note('Гостевой дневник очищен');
}
function setupPlan(){
 $('daySchedule').onchange=async e=>{
   const day=$('planDate').value;
   const plan=S.plansByDate?.[day]||(day===levelInputDate()?S.dayPlan:null);
   if(!plan||saving){e.target.checked=!e.target.checked;return}
   const previous=plan.done;
   plan.done=[...$('daySchedule').querySelectorAll('input:checked')].map(i=>+i.dataset.task);
   if(!await save()){plan.done=previous;e.target.checked=!e.target.checked}
 };
 $('weekCopy').onclick=async()=>{
   const date=$('planDate').value;
   const plan=S.plansByDate?.[date]||(date===levelInputDate()?S.dayPlan:null);
   if(!plan||saving)return;
   const days={...S.plansByDate},previous=S.plansByDate;
   const d=new Date(date+'T12:00:00');let added=0;
   for(let i=0;i<6;i++){
     d.setDate(d.getDate()+1);
     const key=levelInputDate(d.getTime());
     if(!days[key]&&!(key===levelInputDate()&&S.dayPlan)){days[key]={...plan,done:[]};added++}
   }
   if(Object.keys(days).length>366)return note('В плане нет места для всей недели.');
   S.plansByDate=days;
   if(!await save())S.plansByDate=previous;
   else note('Добавлено дней: '+added+'. Существующие планы сохранены.');
   renderPlanWeek(date);
 };
 let previousTime='';
 setInterval(()=>{
   if(document.hidden||$('auth').classList.contains('on')||!$('notifyPlan').checked)return;
   const day=levelInputDate(),time=clock(Date.now()),plan=S.plansByDate?.[day]||S.dayPlan;
   if(!plan||day+time===previousTime)return;
   previousTime=day+time;
   for(const [key,title] of [['wake','Подъём'],['breakfast','Завтрак'],['lunch','Обед'],['dinner','Ужин'],['activityTime',plan.activity],['sleep','Сон']]){
     if(plan[key]===time&&title)note(time+' · '+title);
   }
 },15000);
}
let undoEntry=null;
function offerUndo(row){
 undoEntry=row;
 note('Измерение удалено. ');
 const undo=document.createElement('button');
 undo.textContent='Отменить';
 undo.onclick=async()=>{
   if(saving||undoEntry!==row)return;
   const previous=S.e;
   S.e=[...previous,row].sort((a,b)=>a.t-b.t);
   if(!await save()){S.e=previous;return}
   undoEntry=null;render();note('Измерение восстановлено');
 };
 $('toast').append(undo);
}
