'use strict';
const uiActions={
  "shield":event=>{$('curtain').showModal()},
  "open-more":event=>{go('more')},
  "newReading":event=>{newReading()},
  "open-food":event=>{go('food')},
  "open-plan":event=>{go('plan')},
  "open-doctors":event=>{go('doctors')},
  "open-ai":event=>{go('ai')},
  "est":event=>{est()},
  "add":event=>{add()},
  "clearEdit":event=>{clearEdit()},
  "downloadCSV":event=>{downloadCSV()},
  "ask":event=>{ask()},
  "stopChat":event=>{chatController?.abort()},
  "openBooking":event=>{openBooking()},
  "new-visits":event=>{editCare('visits')},
  "new-team":event=>{editCare('team')},
  "viewReport":event=>{viewReport()},
  "showLevelTour":event=>{showLevelTour()},
  "out":event=>{out()},
  "cfg":event=>{cfg()},
  "big":event=>{big(event.target.checked)},
  "printReport":event=>{printReport()},
  "sacc":event=>{sacc()},
  "eraseGuest":event=>{eraseGuest()},
  "delAcc":event=>{delAcc()},
  "closeForm":event=>{$('careModal').close()},
  "unshield":event=>{$('curtain').close()},
  "tab0":event=>{tab(0)},
  "tab1":event=>{tab(1)},
  "login":event=>{event.preventDefault();sub()},
  "genPw":event=>{genPw()},
  "guest":event=>{if(!BZ2)enter('@guest')},
  "closeSos":event=>{closeSos()},
  "est2":event=>{est2()},
};
for(const kind of ['click','submit','change']){
 document.addEventListener(kind,event=>{
  const target=event.target.closest('[data-'+kind+']');
  if(target&&!target.disabled)uiActions[target.dataset[kind]]?.(event);
 });
}
$('seePass').onclick=()=>sp($('ap').type==='password');
sp(false);

// Keep a single copy of the statistic, attribution and description in the markup.
$('aboutLevel').append(document.querySelector('#auth .globalFact').cloneNode(true));

initPlus();

$('modelSetup').hidden=location.protocol!=='http:';
$('refreshModel').onclick=async () => {
 $('refreshModel').disabled=true;
 try{await connectAI()}finally{$('refreshModel').disabled=false}
};
