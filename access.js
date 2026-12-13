'use strict';
let mailOffered=false;
function accessTab(register){
 $('forgot').hidden=!!register||!mailOffered;
 $('factorRow').hidden=true;$('loginOTP').value='';
 $('agreement').hidden=!register;
 $('accept').checked=false;
 let available=false;
 try{
  const prev=JSON.parse(localStorage.getItem('level'));
  available=!!(prev&&(prev.e?.length||prev.meals?.length||prev.plansByDate&&Object.keys(prev.plansByDate).length||prev.care?.visits?.length||prev.care?.team?.length||prev.care?.questions?.length||prev.extra?.nickname||prev.extra?.kind||prev.extra?.contact||prev.extra?.blood||prev.extra?.allergy||prev.extra?.number||prev.extra?.records?.length||prev.extra?.products?.length||prev.extra?.moves?.length||prev.dayPlan||prev.acc?.length||prev.favorites?.length));
 }catch{}
 $('carryRow').hidden=!register||!available;
 $('carryGuest').checked=false;
}
function initAccess(){
 fetch('/api/options').then(r=>r.json()).then(data=>{mailOffered=data.mail;$('forgot').hidden=!!AM||!mailOffered}).catch(()=>{});
 $('forgot').onclick=resetPassword;
 $('secureOpen').onclick=securityPanel;
 $('shareOpen').onclick=reportAccess;
}
async function accountTask(action,data={}){
 const current=sessionVersion,host=$('panelBody').firstElementChild;
 try{
  panelStatus('Проверяю…');
  const result=await accountApi(action,data);
  if(current!==sessionVersion||!host?.isConnected)return null;
  panelStatus('');
  return result;
 }catch(error){
  if(current===sessionVersion&&host?.isConnected)panelStatus(error.status?error.message:'Нет связи с сервером. Повторите позже.');
  return null;
 }
}
const passwordField=()=>fld('securityPass','Текущий пароль','','password',128,'autocomplete="current-password" required');
const otpField=()=>fld('otpCheck','Код из приложения','','text',20,'autocomplete="one-time-code" inputmode="numeric" required');
function resetPassword(){
 panel('Восстановление пароля','<form id="resetForm">'+fld('resetLogin','Логин',$('al').value,'text',20,'required autocomplete="username"')+
 '<p class="sub">На ранее подтверждённый адрес придёт одноразовый код. Он действует 10 минут.</p><button class="pri">Запросить код</button></form>');
 $('resetForm').onsubmit=async ev=>{
  ev.preventDefault();const login=$('resetLogin').value.trim().toLowerCase();
  if(!await accountTask('reset-start',{login}))return;
  panel('Создать новый пароль','<form id="confirmReset"><p>Если для этого логина подтверждена почта, на неё придёт письмо.</p>'+fld('mailCode','Код из письма','','text',8,'inputmode="numeric" autocomplete="one-time-code" required')+fld('freshPass','Новый пароль','','password',128,'required autocomplete="new-password"')+'<button class="pri">Сменить пароль</button></form>');
  $('confirmReset').onsubmit=async e=>{
   e.preventDefault();const password=$('freshPass').value,err=pwErr(password,login);
   if(err)return panelStatus(err);
   if(await accountTask('reset-complete',{login,password,code:$('mailCode').value})){
    $('panel').close();$('al').value=login;$('ap').value='';$('am').textContent='Пароль изменён. Войдите заново.';
   }
  };
 };
}
function signedIn(){
 if(U)return true;
 panel('Нужен аккаунт','<p>Гостевые записи хранятся в этом браузере. Чтобы работать с защищёнными ссылками и двухэтапным входом, создайте аккаунт. При регистрации можно перенести дневник.</p><button class="pri" id="toRegister">К регистрации</button>');
 $('toRegister').onclick=()=>{$('panel').close();showAuth();tab(1)};
 return false;
}
async function securityPanel(){
 if(!signedIn())return;
 panel('Защита аккаунта','<p>Получаю настройки…</p>');
 const info=await accountTask('security');if(!info)return;
 $('panelBody').innerHTML='<div class="hintBox"><b>Шифрование включено</b><p>Записи дневника и переписка шифруются на сервере. Храните пароль отдельно от устройства.</p></div><h3>Двухэтапный вход</h3><p class="sub">'+(info.factor?'Включён. После пароля потребуется код приложения.':'После настройки понадобится код из приложения для аутентификации.')+'</p><button id="manageFactor">'+(info.factor?'Отключить второй шаг':'Включить второй шаг')+'</button><h3>Восстановление доступа</h3><p class="sub">'+(info.email?'Подтверждена почта · '+esc(info.email):'Почта пока не подтверждена.')+'</p>'+(info.mail?'<button id="mailSetup">'+(info.email?'Сменить адрес':'Привязать почту')+'</button>':'<p class="sub">Отправка писем на сервере не настроена. Сохраните пароль в безопасном месте.</p>');
 $('manageFactor').onclick=()=>changeFactor(info.factor);
 if(info.mail)$('mailSetup').onclick=()=>emailSetup(info.factor);
}
function changeFactor(active){
 panel(active?'Отключить второй шаг':'Защитить вход','<form id="factorForm">'+passwordField()+(active?otpField():'<p class="sub">Понадобится приложение с одноразовыми кодами TOTP, например Google Authenticator.</p>')+'<button class="pri">'+(active?'Отключить':'Получить ключ')+'</button></form>');
 $('factorForm').onsubmit=async ev=>{
  ev.preventDefault();const password=$('securityPass').value;
  if(active){if(await accountTask('factor-off',{password,otp:$('otpCheck').value}))securityPanel();return}
  const result=await accountTask('factor-start',{password});
  if(!result)return;
  panel('Ключ для приложения','<p>Создайте запись Level в приложении для кодов. Введите ключ вручную и выберите коды по времени (TOTP, 6 цифр, 30 секунд).</p><code class="secret">'+esc(result.secret)+'</code><form id="verifyOTP">'+otpField()+'<button class="pri">Подтвердить</button></form>');
  $('verifyOTP').onsubmit=async e=>{
   e.preventDefault();const r=await accountTask('factor-on',{otp:$('otpCheck').value.trim()});if(!r)return;
   panel('Двухэтапный вход включён','<p>Сохраните одноразовый резервный код отдельно от телефона. Он заменит второй шаг, если доступ к приложению будет потерян.</p><code class="secret">'+esc(r.recovery)+'</code><p class="sub">Другие сеансы завершены. Для следующего входа дождитесь нового кода.</p>');
  };
 };
}
function emailSetup(factor){
 panel('Подтвердить почту','<form id="bindEmail">'+fld('address','Адрес почты','','email',254,'autocomplete="email" required')+passwordField()+(factor?otpField():'')+'<button class="pri">Запросить код</button></form>');
 $('bindEmail').onsubmit=async ev=>{
  ev.preventDefault();
  if(!await accountTask('email-start',{email:$('address').value,password:$('securityPass').value,otp:$('otpCheck')?.value}))return;
  panel('Проверка почты','<form id="verifyEmail"><p>Код действует 10 минут. Если письмо не пришло, проверьте папку со спамом. Следующий код можно запросить через минуту.</p>'+fld('mailCode','Код из письма','','text',8,'required inputmode="numeric" autocomplete="one-time-code"')+'<button class="pri">Подтвердить</button></form>');
  $('verifyEmail').onsubmit=async e=>{e.preventDefault();if(await accountTask('email-check',{code:$('mailCode').value}))securityPanel()};
 };
}
async function reportAccess(){
 if(!signedIn())return;
 panel('Доступ для врача','<p>Откроется копия замеров глюкозы с датами и личным диапазоном '+(S.p===1?'за последние сутки':'за '+S.p+' дней')+'. Доступ действует 24 часа. Новые записи, вопросы и личные заметки не включаются.</p>'+
 (location.protocol==='http:'?'<p class="hintBox">На этом адресе ссылка открывается только на данном компьютере. Для другого устройства нужен сервер с HTTPS или передайте PDF.</p>':'')+
 '<button class="pri" id="makeShare">Создать ссылку и код</button><div id="secretLink"></div><h3>Выданные ссылки</h3><div id="linkHistory"></div>');
 const load=async()=>{
  const r=await accountTask('shares');if(!r)return;
  $('linkHistory').innerHTML=r.items.map(item=>'<div class="lineEntry"><span>№ '+esc(item.id)+'<br><small>До '+dateTime(item.expires*1000)+'</small></span><button data-revoke="'+esc(item.id)+'">Отозвать</button></div>').join('')||'<p class="sub">Действующих ссылок нет.</p>';
 };
 $('linkHistory').onclick=async ev=>{
  const id=ev.target.dataset.revoke;
  if(id&&await accountTask('revoke',{id})){$('secretLink').replaceChildren();await load();panelStatus('Доступ отозван. Уже скачанные копии сохранятся у получателя.')}
 };
 $('makeShare').onclick=async()=>{
  const b=$('makeShare');b.disabled=true;
  const r=await accountTask('share',{days:S.p});b.disabled=false;if(!r)return;
  $('secretLink').innerHTML='<p>Отправьте ссылку и код разными способами. Код показывается один раз.</p><input readonly id="accessURL" aria-label="Ссылка на отчёт"><button id="copyLink">Копировать ссылку</button><code class="secret">'+esc(r.pin)+'</code>';
  $('accessURL').value=location.origin+'/report.html#'+r.token;
  $('copyLink').onclick=async()=>{try{await navigator.clipboard.writeText($('accessURL').value);panelStatus('Ссылка скопирована')}catch{$('accessURL').select();panelStatus('Скопируйте выделенную ссылку.')}};
  await load();
 };
 await load();
}
