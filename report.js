'use strict';
const token=location.hash.slice(1);
history.replaceState(null,'','/report.html');
const el=id=>document.getElementById(id);
let timer,revision=0;
function closeReport(){
 revision++;clearTimeout(timer);el('data').replaceChildren();el('access').reset();el('access').hidden=false;el('hide').hidden=true;el('summary').textContent='Отчёт закрыт.';
}
el('hide').onclick=closeReport;
window.addEventListener('pagehide',closeReport);
el('access').onsubmit=async e=>{
 e.preventDefault();
 const rev=++revision;
 try{
  const r=await fetch('/api/account/read-report',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,pin:el('pin').value}),signal:AbortSignal.timeout(10000)});
  const body=await r.json();if(rev!==revision)return;
  if(!r.ok)throw Error(body.error);
  const a=body.report;
  const date=t=>new Date(t).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});
  const valid=a.rows.filter(x=>x.v>=a.lo&&x.v<=a.hi).length;
  el('summary').textContent=date(a.from*1000)+' — '+date(a.end*1000)+'. Диапазон '+a.lo+'–'+a.hi+' ммоль/л. В диапазоне '+valid+' из '+a.rows.length+' замеров. Время на этом устройстве.';
  const table=document.createElement('table');
  for(const [t,v] of [['Время','Глюкоза, ммоль/л'],...a.rows.map(x=>[date(x.t),x.v.toLocaleString('ru-RU')])]){
   const tr=table.insertRow();tr.insertCell().textContent=t;tr.insertCell().textContent=v;
  }
  el('data').replaceChildren(table);el('access').reset();el('access').hidden=true;el('hide').hidden=false;
  timer=setTimeout(closeReport,Math.max(1,Math.min(300000,body.expires*1000-Date.now())));
 }catch(err){el('summary').textContent=err.message||'Не удалось получить отчёт.'}
};
