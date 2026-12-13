'use strict';
// Personal visits are stored with the diary. Portal links never include diary data.
const visitFormats=['В клинике','Онлайн','На дому'];
const careText=(v,n=100)=>typeof v==='string'?v.trim().slice(0,n):'';
function cleanCare(value){
 const items=key=>Array.isArray(value?.[key])?value[key].filter(row=>row&&typeof row.id==='string'&&/^[a-zA-Z0-9-]{1,60}$/.test(row.id)):[];
 const basic=row=>({id:row.id,name:careText(row.name),place:careText(row.place,180)});
 return {
  team:items('team').map(row=>({...basic(row),specialty:careText(row.specialty),phone:careText(row.phone,25)})).filter(r=>r.name),
  visits:items('visits').filter(r=>Number.isFinite(r.time)&&Math.abs(r.time)<8e15).map(row=>({
    ...basic(row),time:row.time,format:visitFormats.includes(row.format)?row.format:visitFormats[0],
    duration:[15,30,45,60,90].includes(row.duration)?row.duration:30,notes:careText(row.notes,700)
  })).filter(r=>r.name),
  questions:items('questions').map(r=>({id:r.id,text:careText(r.text,240),done:r.done===true})).filter(q=>q.text)
 };
}
function resetCare(){
 $('searchLog').value='';
 document.querySelector('.topicShelf').open=false;
 $('careModal').close();
 $('careFields').replaceChildren();
 $('careForm').onsubmit=null;
 $('question').value='';
 $('withNotes').checked=$('withQuestions').checked=false;
 $('pastVisits').open=$('comparison').open=false;
 $('prep').querySelector('details').open=false;
}
function initCare(){
 Object.assign(icons,{
  eye:'M3 3L21 21M10 5Q17 4 22 12L19 16M5 7L2 12Q8 22 17 18M10 10A3 3 0 0 0 14 14',
  person:'M16 7A4 4 0 1 1 8 7A4 4 0 1 1 16 7M4 21V19Q4 14 12 14T20 19V21M15 18H19M17 16V20',
  edit:'M4 15L16 3L21 8L9 20L3 21ZM13 6L18 11',
  phone:'M5 3H8L10 8L8 10Q10 15 14 16L16 14L21 16V19Q21 23 14 20Q5 16 3 7Q2 3 5 3Z',
  remove:'M5 5L19 19M19 5L5 19',
  calendar:'M3 6H21V21H3ZM7 3V8M17 3V8M3 11H21M9 16L11 18L15 14',
  note:'M4 4H20V17L16 21H4ZM8 9H16M8 13H14'
 });
 $('shield').innerHTML=icon('eye');
 $('searchLog').oninput=()=>{visibleCount=12;renderRows()};
 $('questionForm').onsubmit=async e=>{
  e.preventDefault();
  const text=$('question').value.trim();
  if(!text)return;
  if(await putQuestion(text))$('question').value='';
 };
 for(const text of ['Какой диапазон глюкозы подходит мне?','Когда полезнее измерять глюкозу?','Что делать при низкой глюкозе?','Как учитывать физическую нагрузку?','Какие обследования стоит запланировать?']){
  const b=document.createElement('button');b.type='button';b.textContent=text;
  b.onclick=async()=>{if(await putQuestion(text))$('prep').querySelector('details').open=false};
  $('suggestions').append(b);
 }
 for(const id of ['withNotes','withQuestions'])$(id).onchange=refreshExtras;
 $('careModal').addEventListener('close',()=>{$('careFields').replaceChildren();$('careForm').onsubmit=null});
}
async function commitCare(key,items){
 if(saving)return false;
 const previous=S.care;
 const state=S;
 state.care=cleanCare({...previous,[key]:items});
 if(!await save()){state.care=previous;render();return false}
 if(state!==S)return false;
 render();return true;
}
async function putQuestion(text){
 const current=S.care?.questions||[];
 if(current.some(q=>!q.done&&q.text.toLowerCase()===text.toLowerCase())){note('Этот вопрос уже в списке');return false}
 return commitCare('questions',[...current,{id:crypto.randomUUID(),text,done:false}]);
}
function openSheet(title,booking){
 $('careHeading').textContent=title;
 $('bookingLinks').hidden=!booking;
 $('careForm').hidden=booking;
 $('careError').textContent='';
 if(!$('careModal').open)$('careModal').showModal();
 $('careModal').scrollTop=0;
}
function openBooking(){openSheet('Записаться к врачу',true)}
function editCare(key,item=null,contact=null){
 if(saving)return;
 const visit=key==='visits', team=S.care?.team||[];
 const text=(name,title,placeholder='',max=100,required=false)=>'<label>'+title+'<input autocomplete="off" name="'+name+'" placeholder="'+placeholder+'" maxlength="'+max+'" '+(required?'required':'')+'></label>';
 const select=(name,title,options)=>'<label>'+title+'<select name="'+name+'">'+options+'</select></label>';
 const prefill=contact?{name:[contact.specialty,contact.name].filter(Boolean).join(' · ').slice(0,100),place:contact.place}:{};
 const fields=$('careFields');
 fields.innerHTML=visit?
   '<p class="sub">Сохраните время, согласованное с клиникой. Изменения в Level не передаются в клинику.</p>'+
   (team.length?select('person','Из моих специалистов','<option value="">Ввести вручную</option>'+team.map(d=>'<option value="'+d.id+'">'+esc(d.name)+'</option>').join('')):'')+
   text('name','Специалист','Эндокринолог или имя врача',100,true)+
   '<label>Дата и местное время<input type="datetime-local" name="when" required min="1900-01-01T00:00" max="2100-12-31T23:59"></label>'+
   '<div class="row">'+select('format','Формат',visitFormats.map(t=>'<option>'+t+'</option>').join(''))+
   select('duration','Длительность',[15,30,45,60,90].map(t=>'<option value="'+t+'">'+t+' мин</option>').join(''))+'</div>'+
   text('place','Место или сервис','Клиника, адрес, кабинет',180)+
   '<label>Заметки<textarea name="notes" rows="3" maxlength="700" placeholder="Что взять с собой или что обсудили на приёме"></textarea></label>':
   text('name','Имя врача','Фамилия и имя',100,true)+text('specialty','Специальность','Эндокринолог')+
   text('place','Клиника и адрес','Название и кабинет',180)+
   '<label>Телефон<input type="tel" name="phone" maxlength="25" placeholder="+7 (___) ___-__-__"></label>';
 const form=$('careForm'),controls=form.elements;
 if(visit){
  controls.duration.value='30';
  if(team.length){
   controls.person.value=contact?.id||'';
   controls.person.onchange=()=>{
    const d=team.find(t=>t.id===controls.person.value);
    controls.namedItem('name').value=d?[d.specialty,d.name].filter(Boolean).join(' · ').slice(0,100):'';
    controls.place.value=d?.place||'';
   };
  }
  if(item)controls.when.value=levelInputDate(item.time)+'T'+clock(item.time);
 }
 for(const [name,value] of Object.entries(item||prefill)){
  const input=controls.namedItem(name);
  if(input)input.value=value;
 }
 const original=S.care?.[key];
 const current=original||[];
 const fieldsVersion=sessionVersion;
 if(item){
  const remove=document.createElement('button');remove.type='button';remove.className='deleteLocal';
  remove.textContent=visit?'Убрать приём из Level':'Удалить контакт';
  remove.onclick=async()=>{
   if(!cf(visit?'Убрать из календаря Level? Для отмены записи свяжитесь с клиникой.':'Удалить контакт? Приёмы сохранятся.'))return;
   if(await update(current.filter(r=>r.id!==item.id)))note('Удалено из Level');
  };
  fields.append(remove);
 }
 async function update(rows){
  if(fieldsVersion!==sessionVersion||original!==S.care?.[key]){
   $('careError').textContent='Список изменился. Откройте форму заново.';return false;
  }
  if(saving)return false;
  $('saveCare').disabled=true;
  const ok=await commitCare(key,rows);
  $('saveCare').disabled=false;
  if(ok)$('careModal').close();
  else $('careError').textContent='Не удалось сохранить. Обновите страницу и повторите.';
  return ok;
 }
 form.onsubmit=async e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(form));
  if(!data.name.trim()){$('careError').textContent='Укажите специалиста.';return}
  if(!visit&&data.phone.trim()&&(!/^\+?[\d\s()\-]+$/.test(data.phone.trim())||!/^\d{3,15}$/.test(data.phone.replace(/\D/g,'')))){$('careError').textContent='Проверьте номер телефона.';return}
  if(visit){
   data.time=new Date(data.when).getTime();data.duration=Number(data.duration);
   if(!Number.isFinite(data.time)){$('careError').textContent='Проверьте дату и время.';return}
   if(current.some(v=>v.id!==item?.id&&v.time<data.time+data.duration*60000&&v.time+v.duration*60000>data.time)){
    $('careError').textContent='На это время уже запланирован приём.';return;
   }
  }
  data.id=item?.id||crypto.randomUUID();
  if(await update([...current.filter(r=>r.id!==data.id),data]))note(visit?'Приём сохранён в Level':'Контакт сохранён');
 };
 openSheet(visit?(item?'Изменить приём':'Добавить приём'):(item?'Изменить контакт':'Добавить врача'),false);
}
function visitCalendar(visit){
 const stamp=t=>new Date(t).toISOString().replace(/[-:]/g,'').slice(0,15)+'Z';
 // Only the time is exported. Do not copy health information to shared calendars.
 const content=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Level//Calendar//RU','BEGIN:VEVENT','UID:'+visit.id+'@level.local',
 'DTSTAMP:'+stamp(Date.now()),'DTSTART:'+stamp(visit.time),'DTEND:'+stamp(visit.time+visit.duration*60000),
 'SUMMARY:Приём','CLASS:PRIVATE','BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:Приём','TRIGGER:-PT1H','END:VALARM','END:VEVENT','END:VCALENDAR',''].join('\r\n');
 const link=document.createElement('a');
 link.href=URL.createObjectURL(new Blob([content],{type:'text/calendar;charset=utf-8'}));
 link.download='Level-'+levelInputDate(visit.time)+'.ics';link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),3000);
 note('Откройте файл в календаре. Имя врача и заметки в нём не указаны.');
}
function careRow(host,html){
 const div=document.createElement('div');div.className='care-item';div.innerHTML=html;host.append(div);return div;
}
function renderCare(rows,from,end){
 const {team,visits,questions}=S.care||cleanCare();
 const future=visits.filter(v=>v.time+v.duration*60000>end).sort((a,b)=>a.time-b.time);
 const past=visits.filter(v=>v.time+v.duration*60000<=end).sort((a,b)=>b.time-a.time);
 const next=future[0];
 $('nextVisit').textContent=next?dateTime(next.time):'Приёмы и контакты';
 $('visitLabel').textContent=next?'Ближайший приём':'Планирование';
 $('visitHeadline').toggleAttribute('data-visit',!!next);
 $('visitHeadline').textContent=next?next.name:'Запись к врачу';
 $('visitSummary').textContent=next?[dateTime(next.time),next.format,next.place].filter(Boolean).join(' · '):'Выберите сервис для записи. Когда клиника подтвердит приём, добавьте его в свой календарь Level.';
 $('visits').innerHTML=future.length?'':'<div class="blank">'+icon('calendar')+'<span>Предстоящих приёмов нет. Добавьте дату, чтобы видеть её на главной.</span></div>';
 $('pastVisits').hidden=!past.length;
 $('pastRows').replaceChildren();
 for(const v of [...future,...past]){
  const upcoming=future.includes(v);
  const d=new Date(v.time);
  const row=careRow($(upcoming?'visits':'pastRows'),'<div class="dayBadge"><b>'+d.getDate()+'</b>'+esc(d.toLocaleDateString('ru',{month:'short'}))+'</div><div class="itemBody"><b>'+esc(v.name)+'</b><small>'+dateTime(v.time)+' · '+v.duration+' мин</small><small>'+esc([v.format,v.place].filter(Boolean).join(' · '))+'</small>'+
   (v.notes?'<details><summary>Заметки</summary><p>'+esc(v.notes)+'</p></details>':'')+(upcoming?'<button class="textAction">В календарь (.ics)</button>':'')+'</div><button class="iconAdd" aria-label="Изменить приём">'+icon('edit')+'</button>');
  row.lastElementChild.onclick=()=>editCare('visits',v);
  if(upcoming)row.querySelector('.textAction').onclick=()=>visitCalendar(v);
 }
 $('team').innerHTML=team.length?'':'<div class="blank">'+icon('person')+'<span>Сохраните контакты врача, чтобы быстро позвонить или добавить приём.</span></div>';
 for(const d of team){
  const tel=d.phone.replace(/[^0-9+]/g,'');
  const row=careRow($('team'),'<div class="avatar">'+esc(d.name.split(/\s+/).slice(0,2).map(t=>t.charAt(0)).join('').toUpperCase())+'</div><div class="itemBody"><b>'+esc(d.name)+'</b><small>'+esc([d.specialty,d.place].filter(Boolean).join(' · '))+'</small>'+
    (tel?'<a class="call" href="tel:'+tel+'">'+icon('phone')+esc(d.phone)+'</a>':'')+'<button class="textAction">Добавить приём</button></div><button class="iconAdd" aria-label="Изменить контакт">'+icon('edit')+'</button>');
  row.lastElementChild.onclick=()=>editCare('team',d);
  row.querySelector('.textAction').onclick=()=>editCare('visits',null,d);
 }
 $('questions').replaceChildren();
 $('questionCount').textContent=questions.length?questions.filter(q=>q.done).length+' из '+questions.length:'';
 for(const q of questions){
  const row=careRow($('questions'),'<label><input type="checkbox" '+(q.done?'checked':'')+'><span>'+esc(q.text)+'</span></label><button aria-label="Удалить вопрос" class="iconAdd">'+icon('remove')+'</button>');
  row.querySelector('input').onchange=async e=>{
   if(!await commitCare('questions',questions.map(o=>o===q?{...q,done:!q.done}:o)))e.target.checked=q.done;
  };
  row.lastElementChild.onclick=()=>commitCare('questions',questions.filter(o=>o!==q));
 }
 $('careMetrics').innerHTML=metrics(rows);
 const prev=S.e.filter(r=>r.t<from&&r.t>=2*from-end);
 $('compareBody').innerHTML=[[rows,from,end],[prev,2*from-end,from]].map(([data,a,b])=>'<p>'+dateTime(a)+' — '+dateTime(b)+'</p>'+metrics(data)).join('')+'<p class="sub">Разное число замеров и время измерения могут влиять на среднее.</p>';
 refreshExtras();
}
function metrics(rows){
 const n=rows.length;
 const labels=[['Замеры',n],['Среднее',n?valueText(rows.reduce((sum,r)=>sum+r.v,0)/n):'—'],['В диапазоне',n?Math.round(inR(rows)*100/n)+'%':'—']];
 return '<div class="metrics">'+labels.map(([label,value])=>'<div><small>'+label+'</small><b>'+value+'</b></div>').join('')+'</div><small class="metricLegend">Диапазон '+valueText(S.lo)+'–'+valueText(S.hi)+' ммоль/л · доля замеров</small>';
}
function refreshExtras(){
 const end=Date.now();
 const questions=(S.care?.questions||[]).filter(q=>!q.done);
 const notes=S.e.filter(r=>r.memo&&r.t>=end-S.p*864e5&&r.t<=end);
 const parts=[];
 if($('withQuestions').checked)parts.push('<h3>Вопросы врачу</h3>'+(questions.map(q=>'<p>• '+esc(q.text)+'</p>').join('')||'Нет открытых вопросов'));
 if($('withNotes').checked)parts.push('<h3>Заметки</h3>'+(notes.map(r=>'<p>'+dateTime(r.t)+' · '+esc(r.memo)+'</p>').join('')||'Нет заметок за период'));
 $('reportExtras').innerHTML=parts.join('');
}
function viewReport(){
 go('more');
 const panel=document.querySelector('.rp');
 panel.scrollIntoView({block:'start'});
 panel.querySelector('select').focus({preventScroll:true});
}
function printReport(){render();window.print()}
