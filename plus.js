'use strict';
// Daily views, optional personal fields and preparation for an appointment.
const plusText=(v,n=100)=>typeof v==='string'?v.trim().slice(0,n):'';
const plusDay=86400000;
function cleanExtras(raw){
 const x=raw||{},list=(key)=>Array.isArray(x[key])?x[key].filter(r=>r&&typeof r.id==='string'&&/^[a-zA-Z0-9-]{1,60}$/.test(r.id)):[];
 return {nickname:plusText(x.nickname,20),unit:x.unit===10?10:12,kind:plusText(x.kind,70),blood:plusText(x.blood,20),
  allergy:plusText(x.allergy,200),contact:plusText(x.contact,70),number:plusText(x.number,24),
  records:list('records').filter(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.date)).map(r=>({id:r.id,category:r.category==='Анализ'?'Анализ':'Назначение',date:r.date,name:plusText(r.name,100),value:plusText(r.value,650),doctor:plusText(r.doctor,70)})),
  moves:list('moves').filter(r=>Number.isFinite(r.time)&&Math.abs(r.time)<8e15).map(r=>({id:r.id,time:r.time,name:plusText(r.name,90),minutes:Math.min(1440,Math.max(0,Number(r.minutes)||0))})),
  products:list('products').filter(r=>/^\d{8,14}$/.test(r.id)).slice(-300).map(r=>({id:r.id,name:plusText(r.name,100),...Object.fromEntries(['carbs','kcal','fat','protein'].map(k=>[k,Number.isFinite(r[k])&&r[k]>=0&&r[k]<=(k==='kcal'?900:100)?r[k]:null]))}))
 };
}
function xeUnit(){return S.extra?.unit===10?10:12}
function panelStatus(msg){$('panelMessage').textContent=msg}
function resetPlus(){
 $('panel').close();$('panelBody').replaceChildren();stopScan();
 $('withMeals').checked=$('withRecords').checked=false;
 $('accept').checked=$('carryGuest').checked=false;
}
function panel(title,body,wide=false){
 stopScan();
 $('panelTitle').textContent=title;
 $('panel').classList.toggle('widePanel',wide);
 $('panelBody').innerHTML=body;
 panelStatus('');
 if(!$('panel').open)$('panel').showModal();
 $('panel').scrollTop=0;
}
const fld=(id,title,value='',type='text',limit=100,attr='')=>'<label>'+title+'<input id="'+id+'" type="'+type+'" maxlength="'+limit+'" value="'+esc(value)+'" '+attr+'></label>';
async function updateExtra(patch){
 if(saving){note('Дождитесь сохранения текущей записи.');return false}
 const old=S.extra;
 S.extra=cleanExtras({...old,...patch});
 if(!await save()){S.extra=old;return false}
 render();renderLevelMeals();return true;
}
function profileFields(emergency){
 const e=S.extra;
 if(emergency){
  panel('Заполнить карточку','<form id="extrasForm">'+fld('kind','Тип диабета',e.kind,'text',70)+fld('blood','Группа крови и резус-фактор',e.blood,'text',20)+fld('allergy','Аллергии',e.allergy,'text',200)+fld('contact','Кому позвонить',e.contact,'text',70)+fld('number','Телефон близкого',e.number,'tel',24,'pattern="[+0-9 ()\\-]{5,24}"')+'<p class="sub">Все поля необязательны. Указывайте контакт с согласия владельца. Карточка доступна только в открытом дневнике.</p><button class="pri">Сохранить</button></form>');
 }else{
  panel('Профиль и ХЕ','<form id="extrasForm">'+fld('nickname','Как к вам обращаться',e.nickname,'text',20)+'<label>Углеводы в одной хлебной единице<select id="unit"><option value="12">12 г</option><option value="10">10 г</option></select></label><p class="sub">Выберите значение, которое используете с врачом. При изменении Level пересчитает ХЕ в дневнике. Масса и углеводы останутся прежними.</p><button class="pri">Сохранить</button></form>');
  $('unit').value=e.unit;
 }
 $('extrasForm').onsubmit=async ev=>{
  ev.preventDefault();
  const patch=emergency?Object.fromEntries(['kind','blood','allergy','contact','number'].map(id=>[id,$(id).value])):{nickname:$('nickname').value,unit:+$('unit').value};
  if(await updateExtra(patch)){
   if(emergency) emergencyCard();
   else{$('panel').close();$('res').hidden=true;portionValues();note('Профиль сохранён')}
  }
 };
}
function emergencyCard(){
 const e=S.extra, phone=e.number.replace(/[^+0-9]/g,'');
 const fields=[['Тип диабета',e.kind],['Группа крови',e.blood],['Аллергии',e.allergy],['Близкий человек',e.contact],['Телефон',e.number]];
 panel('Экстренная карточка','<div class="iceBox">'+fields.filter(r=>r[1]).map(([k,v])=>'<p><small>'+k+'</small><br><b>'+esc(v)+'</b></p>').join('')+
 '<p class="sub">Сведения указаны владельцем дневника. При угрозе жизни в России звоните 112.</p></div><div class="chipList"><a href="tel:112" class="red">Вызвать 112</a>'+
 (/^\+?\d{5,17}$/.test(phone)?'<a href="tel:'+phone+'">Позвонить близкому</a>':'')+'<button id="editICE">Изменить данные</button></div>');
 $('editICE').onclick=()=>profileFields(true);
}
function reportPatterns(rows){
 const groups=new Map();
 function add(key,row){if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row)}
 const meals=(S.meals||[]).map(x=>x.time).sort((a,b)=>a-b),moves=S.extra.moves;
 let at=-1;
 for(const row of rows){
  const hour=new Date(row.t).getHours();
  add(hour<6?'Ночью':hour<12?'Утром':hour<18?'Днём':'Вечером',row);
  if(row.c && row.c!=='Без отметки'&&row.c!=='Импорт')add('С отметкой «'+row.c+'»',row);
  if(row.a&&row.a!=='Без нагрузки')add('С отметкой «'+row.a+'»',row);
  while(at+1<meals.length&&meals[at+1]<=row.t)at++;
  if(at>=0&&row.t-meals[at]>=3600000&&row.t-meals[at]<=7200000)add('Через 1–2 часа после записи о еде',row);
  if(moves.some(m=>row.t>=m.time&&row.t-m.time<=7200000))add('В течение 2 часов от начала активности',row);
 }
 const result=[];
 for(const [caption,entries] of groups){
  if(entries.length<4||new Set(entries.map(r=>levelInputDate(r.t))).size<3)continue;
  for(const high of [true,false]){
   const count=entries.filter(r=>high?r.v>S.hi:r.v<S.lo).length;
   if(count>=3&&count>=entries.length/2)result.push({caption,count,n:entries.length,high});
  }
 }
 return result.sort((a,b)=>b.count-a.count).slice(0,3);
}
function patternHTML(rows){
 const found=reportPatterns(rows);
 return '<div class="hintBox"><b>Повторяющиеся наблюдения</b>'+ (found.length?found.map(x=>'<p>'+esc(x.caption)+' · '+x.count+' из '+x.n+' замеров '+(x.high?'выше':'ниже')+' личного диапазона.</p>').join(''):'<p>Пока нет устойчивых повторений по выбранным отметкам.</p>')+
 '<details><summary>Как мы считаем</summary><p>Для группы нужны хотя бы 4 замера за 3 разных дня. Показываем до трёх групп, где минимум 3 замера и не менее половины значений вышли за одну границу. Один замер может попасть в несколько групп. Совпадение по времени не устанавливает причину.</p></details></div>';
}
const avgRows=rows=>rows.length?valueText(rows.reduce((a,r)=>a+r.v,0)/rows.length):'—';
const pctRows=rows=>rows.length?Math.round(inR(rows)*100/rows.length)+'%':'—';
function weekHTML(detail=false){
 const end=Date.now(),from=end-7*plusDay;
 const current=S.e.filter(r=>r.t>=from&&r.t<=end),prev=S.e.filter(r=>r.t>=from-7*plusDay&&r.t<from);
 const values=[['Замеров',current.length,prev.length],['Среднее, ммоль/л',avgRows(current),avgRows(prev)],['В диапазоне',pctRows(current),pctRows(prev)]];
 const daily=Array.from({length:7},(_,i)=>{
  const t=from+i*plusDay,rs=current.filter(r=>r.t>=t&&(i===6||r.t<t+plusDay));
  return {t,rs};
 });
 const max=Math.max(1,...daily.map(d=>d.rs.length));
 return '<div class="weekGrid"><div class="weekStats">'+values.map(([k,a,b])=>'<div><small>'+k+'</small><strong>'+a+'</strong>'+(detail?'<small>Ранее · '+b+'</small>':'')+'</div>').join('')+'</div>'+
 '<div class="weekGraph" aria-label="Замеры за семь последовательных интервалов по 24 часа">'+daily.map(({t,rs},i)=>'<button data-interval="'+t+'" title="'+dateTime(t)+' · замеров '+rs.length+'"><b>'+rs.length+'</b><i style="height:'+Math.max(3,38*rs.length/max)+'px"></i><small>'+new Date(t).toLocaleDateString('ru',{day:'2-digit',month:'2-digit'})+'</small></button>').join('')+'</div></div>'+
 '<p class="sub mini">Последние 7 суток · столбцы показывают число замеров за 24 часа с указанной даты, начиная с '+clock(from)+'.</p>'+(detail?'<p class="sub">«Ранее» — предыдущие 7 суток. Доля отражает отдельные замеры. Нажмите столбец, чтобы увидеть его состав.</p><div id="intervalList"></div>'+patternHTML(current):'');
}
function weekPanel(t){
 panel('Недельный обзор',weekHTML(true),true);
 if(t)showInterval(t);
}
function showInterval(t){
 const rows=S.e.filter(r=>r.t>=t&&r.t<t+plusDay);
 $('intervalList').innerHTML='<b>'+dateTime(t)+' — '+dateTime(t+plusDay)+'</b><p>'+ (rows.map(r=>clock(r.t)+' · '+valueText(r.v)+' ммоль/л').join('<br>')||'Замеров нет.')+'</p>';
}
function dayPanel(day){
 panel('Шкала дня','<div class="row"><input id="lineDate" aria-label="Дата событий" type="date" value="'+esc(day)+'"><button id="newMove">＋ Активность</button></div><div id="dayTrack"></div>',true);
 $('lineDate').onchange=drawDay;
 $('newMove').onclick=()=>movement($('lineDate').value);
 drawDay();
}
function drawDay(){
 const date=$('lineDate').value||levelInputDate();
 const start=new Date(date+'T00:00').getTime(),stop=new Date(start);stop.setDate(stop.getDate()+1);
 const items=[];
 const push=(time,key,label,note='',id='')=>{if(time>=start&&time<+stop)items.push({time,key,label,note,id})};
 for(const r of S.e)push(r.t,'drop',valueText(r.v)+' ммоль/л',[r.c,r.a,r.m,r.memo].filter(Boolean).join(' · '));
 for(const m of S.meals||[])push(m.time,'food',m.items.map(i=>i.name).join(', '),mealValue(m.items));
 for(const m of S.extra.moves)push(m.time,'plan',m.name,m.minutes+' мин',m.id);
 for(const v of S.care?.visits||[])push(v.time,'doctors',v.name,v.format);
 items.sort((a,b)=>a.time-b.time);
 const rows=S.e.filter(r=>r.t>=start&&r.t<+stop);
 const min=Math.min(S.lo,...rows.map(r=>r.v),2),max=Math.max(S.hi,...rows.map(r=>r.v),12);
 const px=t=>22+(t-start)/(+stop-start)*474,py=v=>98-(v-min)/(max-min)*80;
 const lane={food:118,plan:140,doctors:162};
 const color={drop:'var(--line)',food:'var(--g)',plan:'var(--y)',doctors:'var(--b)'};
 let index=0;
 const marks=items.map((e,i)=>'<circle data-event="'+i+'" r="5" cx="'+px(e.time)+'" cy="'+(e.key==='drop'?py(rows[index++].v):lane[e.key])+'" fill="'+color[e.key]+'"/>').join('');
 $('dayTrack').innerHTML='<svg viewBox="0 0 520 195" aria-label="Глюкоза и события на шкале времени" role="img"><rect x="22" y="'+py(S.hi)+'" width="474" height="'+(py(S.lo)-py(S.hi))+'" fill="var(--g)" opacity=".12"/>'+
 [0,6,12,18,24].map(h=>'<path d="M'+(22+h/24*474)+' 12v158" stroke="var(--border)" stroke-dasharray="3,4"/><text x="'+(22+h/24*474)+'" y="188" text-anchor="middle" fill="currentColor" font-size="12">'+h+':00</text>').join('')+
 '<polyline points="'+rows.map(r=>px(r.t)+','+py(r.v)).join(' ')+'" fill="none" stroke="var(--line)" stroke-width="2"/>'+marks+'</svg>'+
 '<div class="legend">'+['Глюкоза','Еда','Активность','Приём'].map((l,i)=>'<span style="color:'+Object.values(color)[i]+'">● '+l+'</span>').join('')+'</div><p class="sub mini">Полоса — ваш диапазон '+S.lo+'–'+S.hi+' ммоль/л. Линия соединяет введённые замеры. Нажмите событие, чтобы выделить его на графике.</p>'+
 (items.map((e,i)=>'<div class="lineEntry"><button data-event="'+i+'">'+icon(e.key)+'<time>'+clock(e.time)+'</time><span>'+esc(e.label)+'<small>'+esc(e.note)+'</small></span></button>'+(e.id?'<button data-move="'+esc(e.id)+'" aria-label="Удалить активность">×</button>':'')+'</div>').join('')||'<p class="sub">На эту дату записей нет.</p>');
 $('dayTrack').onclick=async ev=>{
  const el=ev.target.closest('[data-event],[data-move]');if(!el)return;
  if(el.dataset.move){if(cf('Удалить запись о движении?')&&await updateExtra({moves:S.extra.moves.filter(m=>m.id!==el.dataset.move)}))drawDay();return}
  for(const node of $('dayTrack').querySelectorAll('[data-event]'))node.classList.toggle('picked',el.dataset.event===node.dataset.event);
  if(el.tagName==='circle')$('dayTrack').querySelector('button.picked')?.scrollIntoView({block:'nearest'});
 };
}
function movement(day){
 panel('Записать активность','<form id="moveForm">'+fld('moveName','Занятие','','text',90,'required placeholder="Например, прогулка"')+fld('moveStart','Начало',(day||levelInputDate())+'T'+clock(Date.now()),'datetime-local',20,'required max="'+nowL()+'"')+fld('moveMinutes','Продолжительность, мин','','number',4,'required min="1" max="1440"')+'<button class="pri">Сохранить</button></form>');
 $('moveForm').onsubmit=async e=>{e.preventDefault();const m={id:crypto.randomUUID(),time:new Date($('moveStart').value).getTime(),name:$('moveName').value.trim(),minutes:+$('moveMinutes').value};
 if(!m.name||m.time>Date.now())return panelStatus('Проверьте название и время.');
 if(await updateExtra({moves:[...S.extra.moves,m]}))dayPanel(levelInputDate(m.time))};
}
function medicalItem(r={}){
 panel(r.id?'Изменить запись':'Новая запись врача','<form id="medForm"><label>Категория<select id="category"><option>Анализ</option><option>Назначение</option></select></label>'+
 fld('recDate','Дата',r.date||levelInputDate(),'date',10,'required max="'+levelInputDate()+'"')+fld('recName','Название',r.name||'','text',100,'required placeholder="Например, HbA1c"')+
 '<label>Результат с единицами или текст назначения<textarea id="recValue" rows="4" maxlength="650" required>'+esc(r.value||'')+'</textarea></label>'+fld('recDoctor','Специалист или лаборатория',r.doctor||'','text',70)+
 '<p class="sub">Переносите данные из заключения врача. Level не интерпретирует результаты.</p><div class="row"><button class="pri">Сохранить</button>'+(r.id?'<button type="button" class="dng" id="removeRec">Удалить</button>':'')+'</div></form>');
 $('category').value=r.category||'Анализ';
 const keep=async item=>{
  const records=S.extra.records.filter(z=>z.id!==r.id);
  if(item)records.push(item);
  if(await updateExtra({records})){$('panel').close();note('История обновлена')}
 };
 if(r.id)$('removeRec').onclick=()=>{if(cf('Удалить эту запись?'))keep(null)};
 $('medForm').onsubmit=e=>{e.preventDefault();const record={id:r.id||crypto.randomUUID(),date:$('recDate').value,category:$('category').value,name:$('recName').value.trim(),value:$('recValue').value.trim(),doctor:$('recDoctor').value};
 if(!record.name||!record.value)return panelStatus('Укажите название и содержание записи.');keep(record)};
}
function recordLabel(r){return esc([r.date,r.category,r.name,r.doctor].filter(Boolean).join(' · '))+'<br>'+esc(r.value)}
function reportDetails(){
 const end=Date.now(),start=end-S.p*plusDay;
 const records=S.extra.records.filter(r=>r.date>=levelInputDate(start)&&r.date<=levelInputDate(end));
 const meals=(S.meals||[]).filter(m=>m.time>=start&&m.time<=end);
 $('reportDetail').innerHTML=($('withRecords').checked?'<h3>Анализы и назначения</h3>'+(records.map(r=>'<p>'+recordLabel(r)+'</p>').join('')||'Нет записей за период.'):'')+
 ($('withMeals').checked?'<h3>Питание · 1 ХЕ = '+xeUnit()+' г углеводов</h3>'+(meals.map(m=>'<p>'+dateTime(m.time)+' · '+esc(m.items.map(i=>i.name).join(', '))+'<br>'+esc(mealValue(m.items))+'</p>').join('')||'Нет записей за период.'):'');
}
function prepareVisit(){
 const since=Date.now()-S.p*plusDay,rows=S.e.filter(r=>r.t>=since);
 const count=(S.care?.questions||[]).filter(q=>!q.done).length;
 panel('Перед приёмом','<div class="kicker">'+(S.p===1?'Последние сутки':'За '+S.p+' дней')+'</div>'+metrics(rows)+patternHTML(rows)+'<p>Открытых вопросов · '+count+'</p><p>Для PDF выберите разделы. Они останутся в предпросмотре до выхода.</p>'+
 ['Вопросы врачу','Заметки к замерам','Анализы и назначения','Дневник питания'].map((t,i)=>'<label class="checkLabel"><input type="checkbox" id="pick'+i+'">'+t+'</label>').join('')+'<button id="makePDF" class="pri">Открыть отчёт</button>');
 $('makePDF').onclick=()=>{['withQuestions','withNotes','withRecords','withMeals'].forEach((key,i)=>$(key).checked=$('pick'+i).checked);$('panel').close();viewReport()};
}
function renderPlus(rows){
 const e=S.extra||cleanExtras();
 const greeting=e.nickname||U||'';
 $('hello').textContent=greeting?((new Date().getHours()<6?'Доброй ночи':new Date().getHours()<12?'Доброе утро':new Date().getHours()<18?'Добрый день':'Добрый вечер')+', '+greeting):'Обзор';
 $('weekSummary').innerHTML=weekHTML();
 $('patterns').innerHTML=patternHTML(rows);
 $('records').innerHTML=e.records.slice().sort((a,b)=>b.date.localeCompare(a.date)).map(r=>'<button class="medicalEntry" data-record="'+esc(r.id)+'">'+recordLabel(r)+'</button>').join('')||'<p class="sub">Сохраните дату и результат анализа или назначение врача.</p>';
 reportDetails();
}
let installChoice=null;
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installChoice=event});
function installation(){
 panel('Level на главном экране','<p>На телефоне откройте Level через HTTPS в браузере.</p><h3>iPhone и iPad</h3><p>В Safari нажмите «Поделиться», затем «На экран Домой» и «Добавить».</p><h3>Android и компьютер</h3><p>В Chrome откройте меню и выберите «Установить приложение» или «Добавить на главный экран».</p><p class="sub">Без сети доступен гостевой дневник после первого полного открытия. Для аккаунта и распознавания нужен сервер.</p>'+(installChoice?'<button class="pri" id="installNow">Установить Level</button>':''));
 if(installChoice)$('installNow').onclick=async()=>{await installChoice.prompt();installChoice=null;$('panel').close()};
}
function initPlus(){
 $('panelX').onclick=()=>$('panel').close();
 $('panel').onclose=()=>{if($('panel').open)return;stopScan();$('panelBody').replaceChildren();panelStatus('')};
 $('personal').onclick=()=>profileFields(false);
 $('ice').onclick=emergencyCard;
 $('weekDetails').onclick=()=>weekPanel();
 document.addEventListener('click',event=>{const el=event.target.closest('[data-interval]');if(el){if($('panel').open)showInterval(+el.dataset.interval);else weekPanel(+el.dataset.interval)}});
 $('openLine').onclick=()=>dayPanel($('feedDate').value);
 $('newRecord').onclick=()=>medicalItem();
 $('records').onclick=event=>{const b=event.target.closest('[data-record]');if(b)medicalItem(S.extra.records.find(r=>r.id===b.dataset.record))};
 $('prepareVisit').onclick=prepareVisit;
 $('withRecords').onchange=$('withMeals').onchange=reportDetails;
 $('installLevel').onclick=installation;
 $('csvOpen').onclick=csvImport;
 $('scanOpen').onclick=barcodePanel;
}

// CSV is parsed on the device. Only confirmed, normalized records enter the diary.
function splitCSV(text,sep){
 const rows=[];let row=[],v='',quoted=false;
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(c==='"'){if(quoted&&text[i+1]==='"'){v+='"';i++}else quoted=!quoted}
  else if(!quoted&&c===sep){row.push(v.trim());v=''}
  else if(!quoted&&(c==='\n'||c==='\r')){row.push(v.trim());if(row.some(Boolean))rows.push(row);row=[];v=''}
  else v+=c;
 }
 if(quoted)throw Error('Незакрытые кавычки в CSV.');
 row.push(v.trim());if(row.some(Boolean))rows.push(row);
 return rows;
}
function csvTime(raw){
 const value=raw.replace(/\s*·\s*/,' ').trim();
 if(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value))return Date.parse(value);
 const m=value.match(/^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})[ T]+(\d{1,2}):(\d\d)(?::(\d\d))?$/);
 if(!m)return NaN;
 const [y,mo,d]=m[1].length===4?[+m[1],+m[2],+m[3]]:[+m[3],+m[2],+m[1]];
 const dt=new Date(y,mo-1,d,+m[4],+m[5],+(m[6]||0));
 return dt.getFullYear()===y&&dt.getMonth()===mo-1&&dt.getDate()===d&&dt.getHours()===+m[4]&&dt.getMinutes()===+m[5]&&+(m[6]||0)<60&&y>=1970?+dt:NaN;
}
function csvImport(){
 panel('Импорт измерений','<p>CSV в UTF-8 с датой, временем и значениями глюкозы. Поддерживаются файлы Level и выгрузки приборов с такими столбцами.</p><details><summary>Пример таблицы</summary><p>Время;Глюкоза (ммоль/л)<br>2026-04-15 09:00;5,8</p><p>Время без часового пояса считается местным. Даты в формате ДД.ММ.ГГГГ или ГГГГ-ММ-ДД. Для мг/дл используется деление на 18,0182.</p></details>'+
 '<label>Файл до 3 МБ<input type="file" id="csvFile" accept=".csv,text/csv,text/plain"></label><div id="csvData"></div>');
 $('csvFile').onchange=async e=>{
  const file=e.target.files[0],root=$('csvData');root.replaceChildren();if(!file)return;
  try{
   if(file.size>3000000)throw Error('Максимальный размер — 3 МБ.');
   const raw=await file.text();if(!root.isConnected)return;
   const first=raw.split(/[\r\n]/).slice(0,15);
   const start=Math.max(0,first.findIndex(s=>/глюкоз|сахар|glucose|value/i.test(s)));
   const header=first[start],sep=[';','\t',','].sort((a,b)=>header.split(b).length-header.split(a).length)[0];
   const rows=splitCSV(raw.slice(raw.indexOf(header)),sep),labels=rows.shift();
   if(!labels||labels.length<2||!rows.length||rows.length>30000)throw Error('Нужны заголовки и от 1 до 30 000 строк.');
   const options=labels.map((v,i)=>'<option value="'+i+'">'+esc(v.slice(0,90))+'</option>').join('');
   root.innerHTML='<label>Дата и время<select id="csvDateCol">'+options+'</select></label><label>Отдельный столбец времени<select id="csvHourCol"><option value="-1">Включено в дату</option>'+options+'</select></label><label>Глюкоза<select id="csvValueCol">'+options+'</select></label><label>Исходные единицы<select id="csvUnit"><option value="1">ммоль/л</option><option value="18.0182">мг/дл</option></select></label><div id="csvSample"></div><button id="csvSave" class="pri">Добавить в дневник</button>';
   const find=regex=>labels.findIndex(k=>regex.test(k));
   $('csvDateCol').value=Math.max(0,find(/метка времени|дат[аы]|timestamp|date|время|time/i));
   $('csvValueCol').value=find(/глюкоз|сахар|glucose|value/i)>=0?find(/глюкоз|сахар|glucose|value/i):1;
   let parsed=[];
   function preview(){
    const t=+$('csvDateCol').value,h=+$('csvHourCol').value,v=+$('csvValueCol').value,factor=+$('csvUnit').value;
    const field=(r,re,n)=>plusText(r[find(re)],n);
    const key=x=>Math.floor(x.t/60000)+'/'+x.v.toFixed(2);
    const seen=new Set(S.e.map(key));let invalid=0,duplicates=0;
    parsed=[];
    for(const row of rows){
     const time=csvTime((row[t]||'')+(h>=0?' '+(row[h]||''):''));
     const input=(row[v]||'').replace(',','.');
     const val=Number(input)/factor;
     if(!/^\d+(?:\.\d+)?$/.test(input)||!Number.isFinite(time)||time>Date.now()||val<1||val>40||t===v||h===v){invalid++;continue}
     const x={t:time,v:Math.round(val*100)/100,c:field(row,/контекст/i,40)||'Импорт',a:field(row,/активность/i,40),m:field(row,/самочувствие/i,40),memo:field(row,/заметки/i,300)};
     if(seen.has(key(x))){duplicates++;continue}
     parsed.push(x);seen.add(key(x));
    }
    $('csvSample').innerHTML='<p><b>К добавлению · '+parsed.length+'</b><br>Повторов · '+duplicates+' · Некорректных строк · '+invalid+'</p>'+parsed.slice(0,4).map(x=>'<p>'+dateTime(x.t)+' · '+valueText(x.v)+' ммоль/л</p>').join('')+'<p class="sub">Сверьте единицы и время с прибором. Совпадающие значения в одну минуту считаются повтором.</p>';
    $('csvSave').disabled=!parsed.length;
   }
   function pickUnit(){$('csvUnit').value=/mg|мг/i.test(labels[+$('csvValueCol').value])?'18.0182':'1'}
   root.onchange=e=>{if(e.target.id==='csvValueCol')pickUnit();preview()};
   pickUnit();preview();
   $('csvSave').onclick=async()=>{
    if(saving||!parsed.length)return;
    const old=S.e;
    S.e=old.concat(parsed).sort((a,b)=>a.t-b.t);
    if(!await save()){S.e=old;return}
    $('panel').close();render();note('Измерений добавлено · '+parsed.length);
   };
  }catch(err){panelStatus(err.message)}
 };
}
