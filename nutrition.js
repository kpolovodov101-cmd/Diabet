'use strict';
const xeLabel=grams=>Number.isFinite(grams)?valueText(grams/xeUnit())+' ХЕ':'—';
function mealValue(items){
 const total=key=>items.length&&items.every(i=>Number.isFinite(i.grams)&&Number.isFinite(i[key]))?items.reduce((s,i)=>s+i.grams*i[key]/100,0):null;
 const c=total('carbs'),k=total('kcal');
 return [k===null?'Калорийность не указана':valueText(k)+' ккал',c===null?'Углеводы не указаны':valueText(c)+' г углеводов · '+xeLabel(c)].join(' · ');
}
function previewMeal(){
 const list=Array.from($('mealForm').querySelectorAll('fieldset'),box=>{
  const value=name=>{const el=box.querySelector('[name='+name+']');return el.validity.valid?el.valueAsNumber:NaN};
  return {grams:value('grams'),carbs:value('carbs'),kcal:value('kcal')};
 });
 $('previewTotals').textContent=mealValue(list)+' · 1 ХЕ = '+xeUnit()+' г углеводов';
}
let reader=null,scannerLoad=null,scanGeneration=0;
function stopScan(){
 scanGeneration++;
 if(reader){reader.reset();reader=null}
 const video=document.getElementById('scanVideo');
 video?.srcObject?.getTracks().forEach(t=>t.stop());
}
async function loadScanner(){
 if(window.ZXing)return;
 if(!scannerLoad)scannerLoad=new Promise((resolve,reject)=>{
  const js=document.createElement('script');js.src='/zxing.js';js.onload=resolve;js.onerror=()=>{scannerLoad=null;reject(Error())};document.head.append(js);
 });
 await scannerLoad;
}
function validGTIN(raw){
 if(!/^(?:\d{8}|\d{12,14})$/.test(raw))return false;
 return [...raw].reverse().reduce((s,c,i)=>s+Number(c)*(i%2?3:1),0)%10===0;
}
function barcodePanel(){
 panel('Штрихкод продукта','<p>Наведите камеру на полоски штрихкода или введите цифры вручную.</p><video id="scanVideo" muted playsinline hidden></video><div class="row"><button id="cameraOpen">Открыть камеру</button><button id="scanImage">Фото штрихкода</button></div><input hidden type="file" id="barcodeFile" accept="image/*">'+
 '<form id="barcodeForm">'+fld('productNumber','Код EAN, UPC или GTIN','','text',14,'inputmode="numeric" required')+'<p class="sub">Камера работает на устройстве. По кнопке «Найти» только цифры кода отправятся через сервер в <a href="https://world.openfoodfacts.org/" target="_blank" rel="noreferrer">Open Food Facts</a> (ODbL), если продукт не сохранён у вас.</p><div class="row"><button class="pri" id="findGTIN">Найти</button><button type="button" id="manualGTIN">Ввести с этикетки</button></div></form><div id="privateProducts"></div>');
 function found(code){stopScan();$('scanVideo').hidden=true;$('productNumber').value=code;panelStatus('Код прочитан. Проверьте цифры и нажмите «Найти».')}
 $('cameraOpen').onclick=async()=>{
  stopScan();const rev=scanGeneration;
  try{
   panelStatus('Открываю камеру…');await loadScanner();if(rev!==scanGeneration)return;
   const video=$('scanVideo');
   const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
   if(rev!==scanGeneration){stream.getTracks().forEach(t=>t.stop());return}
   reader=new ZXing.BrowserMultiFormatReader();video.hidden=false;panelStatus('Расположите штрихкод горизонтально в центре кадра.');
   await reader.decodeFromStream(stream,video,result=>{if(rev===scanGeneration&&result&&validGTIN(result.getText()))found(result.getText())});
  }catch{if(rev===scanGeneration){stopScan();$('scanVideo').hidden=true;panelStatus('Нет доступа к камере. Используйте фото или введите цифры.')}}};
 $('scanImage').onclick=()=>$('barcodeFile').click();
 $('barcodeFile').onchange=async ev=>{
  const file=ev.target.files[0];if(!file)return;
  stopScan();const rev=scanGeneration,url=URL.createObjectURL(file);
  try{
   if(file.size>12000000)throw Error();
   await loadScanner();if(rev!==scanGeneration)return;
   const r=new ZXing.BrowserMultiFormatReader();
   const code=(await r.decodeFromImageUrl(url)).getText();
   if(!validGTIN(code))throw Error();
   if(rev===scanGeneration)found(code);
  }catch{if(rev===scanGeneration)panelStatus('Код не прочитан. Попробуйте более чёткий снимок или введите цифры.')}
  finally{URL.revokeObjectURL(url)}
 };
 $('manualGTIN').onclick=()=>lookup(true);
 $('barcodeForm').onsubmit=e=>{e.preventDefault();lookup(false)};
 $('privateProducts').innerHTML=S.extra.products.length?'<h3>Сохранённые этикетки</h3>'+S.extra.products.map(i=>'<div class="row"><button data-local="'+i.id+'">'+esc(i.name)+'</button><button aria-label="Удалить этикетку" data-drop="'+i.id+'">×</button></div>').join(''):'';
 $('privateProducts').onclick=async e=>{
  const id=e.target.dataset.local,remove=e.target.dataset.drop;
  if(id)productEditor(id,S.extra.products.find(i=>i.id===id));
  if(remove&&await updateExtra({products:S.extra.products.filter(i=>i.id!==remove)}))barcodePanel();
 };
 async function lookup(manual){
  stopScan();$('scanVideo').hidden=true;
  const code=$('productNumber').value.trim(),rev=scanGeneration;
  if(!validGTIN(code))return panelStatus('Проверьте длину и контрольную цифру штрихкода.');
  let item=S.extra.products.find(p=>p.id===code);
  if(!item&&!manual){
   panelStatus('Проверяю Open Food Facts…');
   try{const res=await fetch('/api/product/'+code,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(8500)});item=(await res.json()).item}catch{}
  }
  if(rev!==scanGeneration)return;
  productEditor(code,item||{});
  if(!manual&&!item)panelStatus('База недоступна или продукт не найден. Введите значения с упаковки.');
 }
}
function productEditor(code,item){
 panel('Данные с упаковки','<div class="kicker">'+code+'</div><p>'+(item.source?'Источник — Open Food Facts. ':'')+'Сверьте значения на 100 г с этикеткой. Неизвестные поля оставьте пустыми.</p><form id="labelForm">'+fld('prodTitle','Продукт',item.name||'','text',100,'required')+'<div class="portionInputs">'+Object.entries(levelMetrics).map(([k,label])=>fld('prod'+k,label,item[k]??'','number',8,'min="0" max="'+(k==='kcal'?900:100)+'" step="any"')).join('')+'</div><label class="checkLabel"><input type="checkbox" id="rememberLabel" checked>Сохранить этикетку в дневнике</label><button class="pri">Указать порцию</button></form>');
 $('labelForm').onsubmit=async ev=>{
  ev.preventDefault();const p={id:code,name:$('prodTitle').value.trim()};
  for(const k of Object.keys(levelMetrics))p[k]=$('prod'+k).value===''?null:$('prod'+k).valueAsNumber;
  if(!p.name||!Object.keys(levelMetrics).some(k=>p[k]!==null))return panelStatus('Укажите название и хотя бы один показатель.');
  if($('rememberLabel').checked&& !await updateExtra({products:[...S.extra.products.filter(i=>i.id!==code),p]}))return;
  $('panel').close();showLevelMeal({id:crypto.randomUUID(),time:chosenMealTime(),items:[{...p,source:'manual',grams:null}]});
  $('mealForm').querySelector('[name=grams]').focus();
 };
}
