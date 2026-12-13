const levelMetrics = { kcal: 'ккал', protein: 'Белки, г', fat: 'Жиры, г', carbs: 'Углеводы, г' };
const foodCatalog = fetch('/level-food-catalog.json').then(response => {
  if (!response.ok) throw Error();
  return response.json();
}).catch(() => []);
const foodName = name => name.toLowerCase().replaceAll('ё', 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();

function mealSource(source) {
  if (Number.isSafeInteger(source) && source > 0) {
    return '<a href="https://fdc.nal.usda.gov/food-details/' + source + '/nutrients" target="_blank" rel="noopener noreferrer">USDA</a>';
  }
  return source === 'manual' ? 'Введено вручную' : 'Оценка';
}
const levelHosts = {
  diary: { title: 'Дневник', target: '[data-t="diary"]', text: 'Откройте «Дневник», введите значение глюкозы и нажмите «Сохранить измерение».', match: /дневник|записать.*сахар|измерени/ },
  food: { title: 'Еда', target: '#mealManual', text: 'Откройте «Еда», нажмите «Добавить вручную» и заполните порцию. Если подключено распознавание, можно выбрать фотографию.', match: /фото|распозна|калори|дневник еды/ },
  plan: { title: 'Мой план', target: '#plan h1', text: 'Откройте «Мой план», укажите время дня, удобное время еды и занятия. Нажмите «Составить план».', match: /распоряд|план|питани.*подобр/ },
  ai: { title: 'Ассистент', target: '#q', text: 'Откройте «Ассистент» на главной, введите вопрос и нажмите «Спросить».', match: /ассистент|написать.*ии/ },
  doctors: { title: 'Врачи', target: '#doctors h1', text: 'Откройте раздел «Врачи», чтобы записаться через ЕМИАС или Госуслуги, сохранить приём и составить список вопросов.', match: /врач|при[её]м|видеоконсульт/ },
  more: { title: 'Ещё', target: '[data-t="more"]', text: 'Откройте «Ещё». Здесь находятся настройки, аккаунт и кнопка «Обзор Level».', match: /настройк|обзор|аккаунт/ }
};

function levelHelp(question) {
  const q = question.toLowerCase();
  if (!/как|где|куда|кнопк|сайт|level|покажи|откро|что уме/.test(q)) return false;
  const match = Object.entries(levelHosts).find(([id, feature]) => id !== 'diary' && feature.match.test(q))
    || Object.entries(levelHosts).find(([, feature]) => feature.match.test(q));
  if (!match) {
    if (!/возможност|что уме|что есть|функци/.test(q)) return false;
    addMessage(Object.values(levelHosts).map(feature => esc(feature.title)).join(' · '), false);
    return true;
  }
  const [id, feature] = match;
  const message = addMessage(esc(feature.text), false);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'quick-btn';
  button.textContent = 'Открыть «' + feature.title + '»';
  button.onclick = () => go(id);
  message.append(button);
  return true;
}

function levelCleanMeals(meals) {
  if (!Array.isArray(meals)) return [];
  return meals.slice(-365).filter(meal => meal && typeof meal.id === 'string'
    && Number.isFinite(meal.time) && Math.abs(meal.time) < 8e15 && Array.isArray(meal.items)).map(meal => ({
    id: meal.id.slice(0, 60), time: meal.time,
    items: meal.items.slice(0, 10).filter(item => item && typeof item.name === 'string' && item.name.trim()).map(item => {
      const source = item.source;
      const row = { name: item.name.trim().slice(0, 120),
        source: Number.isSafeInteger(source) && source > 0 || ['manual', 'model'].includes(source) ? source : 'model' };
      for (const [key, limit] of Object.entries({grams: 3000, kcal: 900, protein: 100, fat: 100, carbs: 100})) {
        row[key] = Number.isFinite(item[key]) && item[key] >= (key === 'grams' ? 1 : 0) && item[key] <= limit ? item[key] : null;
      }
      return row;
    })
  })).filter(meal => meal.items.length);
}

function levelInputDate(time = Date.now()) {
  const date = new Date(time);
  return new Date(time - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function renderLevelMeals() {
  renderFavorites();
  const day = $('mealDay').value || levelInputDate();
  const meals = (S.meals || []).filter(meal => levelInputDate(meal.time) === day).slice().reverse();
  if (!meals.length) {
    $('mealHistory').textContent = 'За эту дату записей нет.';
    return;
  }
  const totals = {};
  const missing = new Set();
  const portions = meals.map(meal => {
    const subtotal = {};
    const partial = new Set();
    const body = meal.items.map(item => {
      const values = Object.keys(levelMetrics).map(key => {
        if (!Number.isFinite(item[key]) || !Number.isFinite(item.grams)) {
          missing.add(key);
          partial.add(key);
          return '<td>—</td>';
        }
        const value = item[key] * item.grams / 100;
        subtotal[key] = (subtotal[key] || 0) + value;
        totals[key] = (totals[key] || 0) + value;
        return '<td>' + value.toFixed(1) + '</td>';
      });
      return '<tr><th scope="row">' + esc(item.name) + '</th><td>' + (item.grams ?? '—') + '</td>' + values.join('') + '<td>' + mealSource(item.source) + '</td></tr>';
    }).join('');
    const summary = Object.entries(levelMetrics).filter(([key]) => key in subtotal)
      .map(([key, label]) => label + ' ' + subtotal[key].toFixed(1) + (partial.has(key) ? ' (частично)' : ''));
    if('carbs' in subtotal&&!partial.has('carbs'))summary.push(xeLabel(subtotal.carbs));
    return '<div class="meal-entry"><strong>' + esc(new Date(meal.time).toLocaleTimeString('ru', {hour:'2-digit', minute:'2-digit'})) +
      '</strong><div class="row"><button data-star="' + esc(meal.id) + '">В избранное</button><button data-edit-meal="' + esc(meal.id) + '">Изменить</button><button data-remove-meal="' + esc(meal.id) +
      '">Удалить</button></div><div class="meal-scroll" tabindex="0"><table><thead><tr><th>Блюдо</th><th>Вес, г</th>' +
      Object.values(levelMetrics).map(label => '<th>' + label + '</th>').join('') + '<th>Источник значений</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
      (summary.length ? '<p class="sub">За приём пищи · ' + summary.join(' · ') + '</p>' : '') + '</div>';
  });
  const result = Object.entries(levelMetrics).filter(([key]) => key in totals)
    .map(([key, label]) => label + ' ' + totals[key].toFixed(1) + (missing.has(key) ? ' (частично)' : ''));
  if('carbs' in totals&&!missing.has('carbs'))result.push(xeLabel(totals.carbs)+' · 1 ХЕ = '+xeUnit()+' г углеводов');
  $('mealHistory').innerHTML = (result.length ? '<p class="sub">Итого за день · ' + result.join(' · ') + '</p>' : '') + portions.join('');
}

let mealDraft = null;
function showLevelMeal(meal) {
  mealDraft = structuredClone(meal);
  $('mealEditor').hidden = false;
  $('mealEditor').innerHTML = '<h2>Редактирование записи</h2><p class="sub">Пищевая ценность указывается на 100 г. Если меняете продукт, заново укажите пищевую ценность или найдите продукт в справочнике.</p>' +
    '<form id="mealForm"><label>Дата и время<input required id="mealTime" type="datetime-local" value="' + levelInputDate(meal.time) + 'T' + clock(meal.time) + '"></label>' + meal.items.map((row, i) => '<fieldset><legend>Блюдо ' + (i + 1) + '</legend>' +
      '<label>Название<input name="name" required maxlength="120" value="' + esc(row.name) + '"></label>' +
      Object.entries({grams: 'Порция, г', ...levelMetrics}).map(([key, label]) =>
        '<label>' + label + '<input name="' + key + '" type="number" step="any" min="' + (key === 'grams' ? 1 : 0) + '" max="' +
        ({grams:3000, kcal:900}[key] || 100) + '" value="' + (row[key] ?? '') + '"></label>').join('') +
      '<p class="sub" data-meal-source>' + mealSource(row.source) + '</p>' +
      '<div class="row"><button type="button" data-food-reference="' + i + '">Найти в справочнике</button>' +
      '<button type="button" data-remove-item="' + i + '">Убрать блюдо</button></div></fieldset>').join('') +
    '<output id="previewTotals" class="hintBox"></output><div class="row"><button type="button" id="mealAddItem">Добавить блюдо</button><button type="submit" class="pri">Сохранить</button>' +
    '<button type="button" id="mealClose">Закрыть</button></div></form>';
  if (document.getElementById('food').classList.contains('on')) $('mealEditor').scrollIntoView({block:'nearest'});
  $('mealForm').onsubmit = async event => {
    event.preventDefault();
    readLevelMeal();
    if (!mealDraft.items.length || mealDraft.items.some(row => !row.name.trim())) return note('Укажите название каждого блюда.');
    if (mealDraft.time>Date.now()) return note('Проверьте время приёма пищи.');
    if (await persistLevelMeal(mealDraft)) {
      $('mealDay').value=levelInputDate(mealDraft.time);
      renderLevelMeals();
      $('mealEditor').hidden = true;
      note('Запись сохранена');
    }
  };
  previewMeal();
  $('mealForm').oninput = event => {
    queueMicrotask(previewMeal);
    const {name} = event.target;
    const fieldset = event.target.closest('fieldset');
    if (!fieldset) return;
    const index = [...$('mealForm').querySelectorAll('fieldset')].indexOf(fieldset);
    if (name === 'name' && foodName(event.target.value) !== foodName(mealDraft.items[index].name)) {
      if(mealDraft.items[index].name.trim() && mealDraft.items[index].source!=='manual')for (const key of Object.keys(levelMetrics)) fieldset.querySelector('[name=' + key + ']').value = '';
      mealDraft.items[index] = {...mealDraft.items[index], name:event.target.value, source:'manual'};
      fieldset.querySelector('[data-meal-source]').textContent = 'Для нового продукта проверьте пищевые показатели.';
    } else if (Object.hasOwn(levelMetrics, name)) {
      mealDraft.items[index].source = 'manual';
      fieldset.querySelector('[data-meal-source]').textContent = 'Введено вручную';
    }
  };
  $('mealForm').onclick = async event => {
    const lookup = event.target.dataset.foodReference;
    if (lookup !== undefined) {
      const fieldset = event.target.closest('fieldset');
      const nameInput = fieldset.querySelector('[name=name]');
      const query = foodName(nameInput.value);
      const catalog = await foodCatalog;
      if (!fieldset.isConnected || foodName(nameInput.value) !== query) return;
      const product = catalog.find(entry => [entry.name, ...entry.aliases].some(name => foodName(name) === query && query));
      if (!product) return note(catalog.length ? 'Точного совпадения в справочнике нет.' : 'Справочник недоступен.');
      readLevelMeal();
      const meal = mealDraft.items[Number(lookup)];
      meal.name = product.name;
      meal.source = product.id;
      for (const key of Object.keys(levelMetrics)) meal[key] = product[key];
      showLevelMeal(mealDraft);
      return;
    }
    const remove = event.target.dataset.removeItem;
    if (remove !== undefined) {
      readLevelMeal();
      mealDraft.items.splice(Number(remove), 1);
      showLevelMeal(mealDraft);
    }
  };
  $('mealAddItem').onclick = () => {
    if (mealDraft.items.length >= 10) return note('Можно добавить до 10 блюд.');
    readLevelMeal();
    mealDraft.items.push({name:'', source:'manual', grams:null, kcal:null, protein:null, fat:null, carbs:null});
    showLevelMeal(mealDraft);
    $('mealForm').querySelector('fieldset:last-of-type input').focus();
  };
  $('mealClose').onclick = () => { $('mealEditor').hidden = true; mealDraft = null; };
}

function readLevelMeal() {
  if ($("mealTime").value) mealDraft.time=new Date($("mealTime").value).getTime();
  mealDraft.items = [...$('mealForm').querySelectorAll('fieldset')].map((fieldset, index) => {
    const row = {name: fieldset.querySelector('[name=name]').value.trim(), source:mealDraft.items[index].source || 'manual'};
    for (const key of ['grams', ...Object.keys(levelMetrics)]) {
      const input = fieldset.querySelector('[name=' + key + ']');
      row[key] = input.value && input.validity.valid ? input.valueAsNumber : null;
    }
    return row;
  });
}

async function persistLevelMeal(meal) {
  if (saving) {
    note('Идёт сохранение другой записи. Повторите попытку.');
    return false;
  }
  const version = sessionVersion;
  const before = S.meals || [];
  const updated = before.filter(entry => entry.id !== meal.id);
  if (!meal.remove) updated.push(meal);
  S.meals = levelCleanMeals(updated.sort((a, b) => a.time - b.time));
  const ok = await save();
  if (version !== sessionVersion) return false;
  if (!ok) S.meals = before;
  renderLevelMeals();
  return ok;
}

let lastFoodFile = null;
let photoController = null;
async function levelRecognize(file, retry = false) {
  if (!file || (file === lastFoodFile && !retry)) return;
  photoController?.abort();
  const controller = new AbortController();
  photoController = controller;
  const version = sessionVersion;
  const status = $('mealStatus');
  const current = () => photoController === controller && version === sessionVersion;
  lastFoodFile = file;
  $('mealRetry').hidden = true;
  $('mealCancel').hidden = false;
  status.textContent = 'Распознаю блюда…';
  let meal;
  try {
    if (file.size > 40e6) throw Error('Выберите изображение до 40 МБ.');
    const image = await imageBase64(file);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(190000)]);
    let response = await fetch('/api/food', {method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({images:[image]}), signal});
    let result = await response.json();
    if (response.status === 202 && /^[A-Za-z0-9_-]{43}$/.test(result.job)) {
      const job = result.job;
      while (response.status === 202) {
        await new Promise(resolve => setTimeout(resolve, 750));
        response = await fetch('/api/job/' + job, {cache:'no-store', signal});
        result = await response.json();
      }
    }
    if (!response.ok || !Array.isArray(result.items)) throw Error(result.error || 'Сервис распознавания недоступен.');
    if (!current()) return;
    if (!result.items.length) throw Error('Не удалось различить еду. Попробуйте другое фото.');
    meal = {id:crypto.randomUUID(), time:Date.now(), items:result.items};
    status.textContent='Предварительная оценка. Проверьте порцию и состав, затем сохраните запись.';
    showLevelMeal(meal);
    $('mealRetry').hidden=false;
  } catch (error) {
    if (!current()) return;
    status.textContent = controller.signal.aborted ? 'Обработка остановлена.' : error.message;
    $('mealRetry').hidden = false;
  } finally {
    if (current()) {
      photoController = null;
      $('mealCancel').hidden = true;
    }
  }
}

function levelReset() {
  photoController?.abort();
  photoController = null;
  lastFoodFile = null;
  mealDraft = null;
  $('portionCalc').reset();
  portionValues();
  $('enablePhotos').open=false;
  $('mealStatus').textContent = '';
  $('mealEditor').hidden = $('mealRetry').hidden = $('mealCancel').hidden = true;
  $('planDate').disabled = false;
  $('mealDay').value = levelInputDate();
  $('planDate').value = levelInputDate();
  renderLevelMeals();
  renderLevelPlan();
}

// The tour uses the real screens. Only the graph gets a temporary sample.
const portionHint='Впишите массу порции и количество углеводов на 100 г с упаковки. Level посчитает углеводы в порции. Проверьте результат перед сохранением.';
const tourOrder = [
  ['home','.home-reading','Добро пожаловать в Level','Здесь появятся последнее измерение и его время. Пройдите обзор по порядку или выберите раздел в меню подсказки. Учебные данные не сохраняются.'],
  ['home','.home-actions','Быстрые действия','Отсюда можно добавить еду, составить план, открыть запись к врачу и задать вопрос. Ниже на главной есть график и лента измерений и еды за выбранную дату.'],
  ['diary','#gv','Как записать глюкозу','Введите значение в ммоль/л. Можно отметить приём пищи, нагрузку и самочувствие. Если оставить время пустым, Level возьмёт текущее. Нажмите «Сохранить измерение».'],
  ['diary','#ch','Попробуйте график','Перед вами учебный пример. Передвиньте ползунок, чтобы посмотреть отдельные замеры. В дневнике можно выбрать сутки, неделю или 30 дней и сравнить средние по отметкам.'],
  ['diary','#list','Изменение записей','Под графиком хранится история. Кнопка «Изменить» открывает запись для правки. После удаления можно нажать «Отменить» во всплывающем сообщении.'],
  ['food','.food-upload','Углеводы в порции',portionHint],
  ['food','#mealManual','Дневник еды','Без фотографии нажмите «Добавить вручную». Укажите вес порции и показатели на 100 г. Частые блюда можно добавить в избранное и повторить с другой порцией.'],
  ['plan','.plan-date-picker','Расписание на неделю','Выберите дату, укажите время сна, еды и активности. Нажмите «Составить план». Его можно повторить ещё на шесть дней, сохранив уже заполненные даты.'],
  ['plan','#notifyPlan','Ежедневные напоминания','В расписании можно отмечать выполненные дела. Напоминания появляются только в активной вкладке и отключаются при перезагрузке. Для важных событий используйте отдельный будильник.'],
  ['ai','#q','Помощь ассистента','Спросите «Где дневник?» или «Покажи статистику». Подсказки по разделам и сводка работают даже без Ollama. Решения о лечении обсудите с врачом.'],
  ['doctors','#visitActions','Запись к врачу','Выберите ЕМИАС или Госуслуги. После подтверждения добавьте приём в Level. Его можно перенести в календарь телефона и сохранить контакт специалиста.'],
  ['doctors','#questionForm','Вопросы врачу','Запишите, о чём хотите спросить. В отчёт можно включить открытые вопросы и заметки к измерениям. Они добавляются только по вашему выбору.'],
  ['more','.rp .row','Отчёт за выбранный период','В разделе «Ещё» выберите период. «Печать / PDF» откроет печать отчёта с графиком. Для таблицы измерений нажмите «Скачать CSV». Эти файлы содержат личные данные.'],
  ['more','#ref','Проверка точности','В разделе «Еда» оцените углеводы по описанию. Здесь введите известное количество углеводов в порции и сохраните тест. Level покажет ошибку в процентах.'],
  ['more','#widgets','Настройте главную','В «Ещё» можно сменить тему, увеличить шрифт, выбрать блоки главной и задать границы диапазона. Ниже описано, где хранятся записи и как их удалить.'],
  ['home','#weekBox','Недельный обзор','Сравните замеры двух недель и нажмите на столбец, чтобы увидеть его состав.'],
  ['home','#openLine','Шкала дня','На шкале дня видны еда, замеры, приёмы и активность. Здесь можно записать прогулку.'],
  ['food','#scanOpen','Штрихкод и ХЕ','Сканируйте упаковку или введите код. Сверьте данные с этикеткой. Значение одной ХЕ меняется в профиле.'],
  ['diary','#csvOpen','Импорт CSV','Проверьте единицы, время и примеры строк до переноса измерений из файла.'],
  ['doctors','#newRecord','История лечения','Запишите результаты анализов и назначения, чтобы при желании добавить их в отчёт.'],
  ['more','#ice','Экстренная карточка','Сохраните контакт близкого человека, аллергии и тип диабета. При выходе из дневника эти сведения скрыты.'],
  ['more','#repeatTour','Всё готово','Чтобы пройти подсказки снова, откройте «Ещё» → «Обзор Level». Кнопка с перечёркнутым глазом вверху временно скрывает данные на экране.']
];
const tourDialog = document.getElementById('levelTour');
let tourIndex=0, tourTarget=null, tourFrame=0, closingTour=false;
function maybeLevelTour(){
  if(S.tourSeen)return;
  showLevelTour();
}
function showLevelTour(){
  if(tourDialog.open||$('auth').classList.contains('on')||saving)return;
  tourIndex=0;
  tourDialog.showModal();
  renderLevelTour();
}
function placeTour(){
  if(!tourDialog.open||!tourTarget)return;
  const card=$('tourCard'), spot=$('tourSpot');
  const w=tourDialog.clientWidth, h=tourDialog.clientHeight;
  const pad=16, r=tourTarget.getBoundingClientRect();
  const beside=w-r.right>=card.offsetWidth+44||r.left>=card.offsetWidth+44;
  const available=beside?h:h-card.offsetHeight-28;
  const height=Math.min(r.height, Math.max(36,available-2*pad));
  const top=Math.max(pad,(available-height)/2);
  window.scrollTo({top:window.scrollY+r.top-top,behavior:'instant'});
  const rect=tourTarget.getBoundingClientRect();
  const left=beside?(r.left>card.offsetWidth+44?r.left-card.offsetWidth-24:r.right+24):(w-card.offsetWidth)/2;
  card.style.left=left+'px';
  card.style.top=(beside?(h-card.offsetHeight)/2:Math.min(h-card.offsetHeight-pad,rect.top+height+28))+'px';
  Object.assign(spot.style,{left:rect.left-5+'px',top:rect.top-5+'px',width:rect.width+10+'px',height:height+10+'px'});
}
function scheduleTourLayout(){
  cancelAnimationFrame(tourFrame);
  tourFrame=requestAnimationFrame(placeTour);
}
function tourGraph(){
  const end=Date.now(), start=end-86400000;
  const rows=[5.4,6.1,7.6,6.2,5.8,7.1,6.3].map((v,i)=>({v,t:start+(1+3.6*i)*3600000,c:'Пример'}));
  $('ch').innerHTML=plot(rows,start,end,1)+'<circle class="marker" r="6" fill="none" stroke="var(--line)" stroke-width="2"/>';
  $('cursor').oninput();
  $('inspectPoint').hidden=true;
  const slider=$('tourSlider');
  slider.max=rows.length-1;
  slider.value=rows.length-1;
  slider.oninput=()=>{
    $('cursor').value=slider.value;
    $('cursor').oninput();
    $('tourValue').textContent=clock(rows[slider.value].t)+' · '+valueText(rows[slider.value].v)+' ммоль/л';
    slider.setAttribute('aria-valuetext',$('tourValue').textContent);
  };
  slider.oninput();
}
function renderLevelTour(){
  const [id,selector,title,description]=tourOrder[tourIndex];
  go(id,true);
  tourTarget=document.querySelector(selector);
  if(selector==='#list')tourTarget=tourTarget.closest('.glass').querySelector('.between');
  if(selector==='#notifyPlan')tourTarget=tourTarget.closest('label');
  $('tourTry').hidden=selector!=='#ch';
  if(selector==='#ch')tourGraph();
  $('tourTitle').textContent=title;
  $('tourText').textContent=description;
  $('tourCount').textContent=(tourIndex+1)+' из '+tourOrder.length;
  $('tourSection').value=id;
  $('tourProgress').style.width=100*(tourIndex+1)/tourOrder.length+'%';
  $('tourBack').hidden=!tourIndex;
  $('tourSkip').hidden=tourIndex===tourOrder.length-1;
  $('tourNext').textContent=!tourIndex?'Начать обзор':tourIndex===tourOrder.length-1?'На главную':'Далее';
  $('tourCard').scrollTop=0;
  $('tourNext').focus({preventScroll:true});
  placeTour();
  scheduleTourLayout();
}
async function finishLevelTour(){
  if(closingTour||!tourDialog.open)return;
  closingTour=true;
  tourTarget=null;
  tourDialog.close();
  go('home',true);
  document.querySelector('.home-reading button').focus({preventScroll:true});
  try{
    if(!S.tourSeen&&!saving){
      const state=S;
      state.tourSeen=true;
      if(!await save())delete state.tourSeen;
    }
  }finally{closingTour=false}
}
function initTour(){
  for(const id of new Set(tourOrder.map(step=>step[0]))){
    $('tourSection').add(new Option(T.find(item=>item[0]===id)[1],id));
  }
  $('tourSection').onchange=()=>{
    tourIndex=tourOrder.findIndex(step=>step[0]===$('tourSection').value);
    renderLevelTour();
  };
  if(tourDialog.open)$('tourSection').value=tourOrder[tourIndex][0];
  $('tourBack').onclick=()=>{if(tourIndex>0){tourIndex--;renderLevelTour()}};
  $('tourNext').onclick=()=>{if(tourIndex===tourOrder.length-1)finishLevelTour();else{tourIndex++;renderLevelTour()}};
  $('tourSkip').onclick=finishLevelTour;
  tourDialog.addEventListener('cancel',e=>{e.preventDefault();finishLevelTour()});
  tourDialog.addEventListener('keydown',e=>{
    if(e.target===$('tourSlider')||e.target===$('tourSection'))return;
    if(e.key==='ArrowRight')$('tourNext').click();
    if(e.key==='ArrowLeft')$('tourBack').click();
  });
  window.addEventListener('resize',scheduleTourLayout);
  new ResizeObserver(scheduleTourLayout).observe($('tourCard'));
}
const planFields = ['wake', 'sleep', 'breakfast', 'lunch', 'dinner', 'activityTime', 'activity', 'minutes'];
function cleanLevelPlan(plan) {
  if (!plan || typeof plan !== 'object') return null;
  const clean = {};
  for (const key of planFields) {
    const value = plan[key];
    if (key === 'activity') clean[key] = typeof value === 'string' ? value.slice(0, 80) : '';
    else if (key === 'minutes') clean[key] = Number.isInteger(value) && value >= 0 && value <= 300 ? value : 0;
    else clean[key] = typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : '';
  }
  clean.favorites = typeof plan.favorites === 'string' ? plan.favorites.slice(0, 360) : '';
  clean.meals = Array.isArray(plan.meals) ? plan.meals.slice(0, 3).map(value => typeof value === 'string' ? value.slice(0, 120) : '') : [];
  clean.done = Array.isArray(plan.done) ? plan.done.filter(i=>Number.isInteger(i)&&i>=0&&i<6) : [];
  return clean;
}
function cleanLevelPlansByDate(value) {
  const clean = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return clean;
  for (const [date, plan] of Object.entries(value).sort(([a],[b]) => b.localeCompare(a)).slice(0, 366)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const valid = cleanLevelPlan(plan);
    if (valid) clean[date] = valid;
  }
  return clean;
}
function renderPlanWeek(selected) {
  const week = $('planWeek');
  const monday = new Date(selected + 'T12:00:00');
  if (Number.isNaN(monday.getTime())) return;
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const dayFormat = new Intl.DateTimeFormat('ru', {weekday:'short'});
  const ariaFormat = new Intl.DateTimeFormat('ru', {dateStyle:'full'});
  const days = [];
  for (let offset = 0; offset < 7; offset++) {
    const day = new Date(monday);
    day.setDate(day.getDate() + offset);
    const date = levelInputDate(day.getTime());
    const saved = !!(S.plansByDate?.[date] || date === levelInputDate() && S.dayPlan);
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', ariaFormat.format(day) + (saved ? ', план сохранён' : ''));
    button.setAttribute('aria-pressed', String(date === selected));
    button.innerHTML = esc(dayFormat.format(day)) + '<span>' + day.getDate() + (saved ? ' •' : '') + '</span>';
    button.onclick = () => {
      if (saving) return;
      $('planDate').value = date;
      renderLevelPlan();
      $('planWeek').querySelector('[aria-pressed=true]')?.focus();
    };
    days.push(button);
  }
  week.replaceChildren(...days);
}
function renderLevelPlan() {
  const selected = $('planDate').value || levelInputDate();
  $('planDate').value = selected;
  const plan = S.plansByDate?.[selected] || (selected === levelInputDate() ? S.dayPlan : null);
  renderPlanWeek(selected);
  const form = $('dayPlanForm');
  form.reset();
  if (plan) {
    for (const key of [...planFields, 'favorites']) form.elements[key].value = plan[key];
    ['morningMeal', 'middayMeal', 'eveningMeal'].forEach((key, index) => {
      form.elements[key].value = plan.meals[index] || '';
    });
  }
  $('planEmpty').hidden = !!plan;
  $('weekCopy').hidden=!plan;
  $('daySchedule').innerHTML = !plan ? '' : [
    [plan.wake, 'Подъём'], [plan.breakfast, 'Завтрак', plan.meals[0]],
    [plan.lunch, 'Обед', plan.meals[1]], [plan.dinner, 'Ужин', plan.meals[2]],
    [plan.activityTime, plan.activity, plan.minutes ? plan.minutes + ' мин' : ''], [plan.sleep, 'Сон']
  ].filter(([time, title]) => time && title).sort(([a],[b]) => {
    const clock = time => time < plan.wake ? '1' + time : '0' + time;
    return clock(a).localeCompare(clock(b));
  }).map(([time, title, detail],i) => '<li><label><input type="checkbox" data-task="'+i+'" '+(plan.done?.includes(i)?'checked':'')+'><span><time>' + time + '</time> · ' + esc(title) + (detail ? ' · ' + esc(detail) : '') + '</span></label></li>').join('');
}
function mealTools(ready, disabled) {
  $('photoTools').hidden = !ready;
  $('portionCalc').hidden = false;
  $('portionLead').hidden = false;
  $('enablePhotos').hidden = ready || disabled;
  $('mealHeading').textContent = 'Углеводы в порции';
  const step = tourOrder.find(item => item[1] === '.food-upload');
  if (step && !ready) Object.assign(step,{2:'Углеводы в порции',3:portionHint});
  if (step && ready) {
    step[2] = 'Еда по фотографии';
    step[3] = 'Выберите фото. Level попробует определить продукты и вес порции. Проверьте запись и при необходимости исправьте её.';
  }
}

function portionValues(){
  const parse = el => {
    const raw = el.value.trim().replace(',', '.');
    return /^\d+(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
  };
  const grams = parse($('weight')), carbs = parse($('carbRate'));
  const valid = grams>=1 && grams<=3000 && carbs>=0 && carbs<=100;
  // Inputs support two decimal places. Round only once, to tenths of a gram.
  const result = Math.round(Math.round(grams*100)*Math.round(carbs*100)/100000)/10;
  $('portionResult').textContent = valid
    ? 'В порции ' + (result===0 && carbs>0 ? 'менее 0,1' : result.toLocaleString('ru-RU')) + ' г углеводов · ' + xeLabel(grams*carbs/100)
    : !$('weight').value || !$('carbRate').value ? '' : 'Укажите массу от 1 до 3000 г и углеводы от 0 до 100 г. Допустимы две цифры после запятой.';
  $('usePortion').disabled = !valid;
  return valid ? {grams, carbs} : null;
}

function initLevelFeatures() {
  $('portionCalc').oninput = portionValues;
  $('portionCalc').onsubmit = event => {
    event.preventDefault();
    const values = portionValues();
    if (!values) return;
    showLevelMeal({id:crypto.randomUUID(), time:chosenMealTime(),
      items:[{name:'',source:'manual',kcal:null,protein:null,fat:null,...values}]});
    $('mealForm').querySelector('[name=name]').focus();
  };
  $('checkPhoto').onclick = async () => {
    $('checkPhoto').disabled = true;
    await connectAI();
    $('checkPhoto').disabled = false;
    note(!$('photoTools').hidden?'Распознавание подключено.':'Модель с поддержкой фото недоступна. Можно ввести данные вручную.');
  };
  $('mealDay').onchange = renderLevelMeals;
  $('mealDay').value = levelInputDate();
  $('mealManual').onclick = () => showLevelMeal({id:crypto.randomUUID(), time:chosenMealTime(),
    items:[{name:'', source:'manual', grams:null, kcal:null, protein:null, fat:null, carbs:null}]});
  $('mealRetry').onclick = () => levelRecognize(lastFoodFile, true);
  $('mealCancel').onclick = () => photoController?.abort();
  $('ph').addEventListener('change', () => levelRecognize($('ph').files[0]));
  $('mealHistory').onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    const id = button.dataset.editMeal || button.dataset.removeMeal || button.dataset.star;
    const meal = (S.meals || []).find(entry => entry.id === id);
    if (!meal) return;
    if (button.dataset.star) changeFavorite(meal);
    else if (button.dataset.editMeal) showLevelMeal(meal);
    else if (cf('Удалить запись о приёме пищи?')) persistLevelMeal({id, remove:true});
  };
  initTour();
  $('suggestMeals').onclick = () => {
    const form = $('dayPlanForm');
    const meals = [...new Set(form.elements.favorites.value.split(/[,;]+/).map(value => value.trim()).filter(Boolean))];
    if (!meals.length) return note('Введите блюда, которые подходят вам.');
    const fields = ['morningMeal', 'middayMeal', 'eveningMeal'];
    let cursor = 0;
    for (const name of fields) {
      if (!form.elements[name].value && cursor < meals.length) form.elements[name].value = meals[cursor++].slice(0, 120);
    }
    note(cursor ? 'Предложения добавлены в свободные поля.' : 'Чтобы заменить блюдо, освободите его поле.');
  };
  $('planDate').onchange = renderLevelPlan;
  $('dayPlanForm').onsubmit = async event => {
    event.preventDefault();
    if (saving) return;
    const inputs = new FormData(event.currentTarget);
    const values = Object.fromEntries(inputs);
    const before = S.plansByDate;
    const previous = S.dayPlan;
    const today = levelInputDate();
    const selected = $('planDate').value || today;
    const days = {...before};
    if (previous && !days[today]) days[today] = previous;
    days[selected] = cleanLevelPlan({...values, minutes:Number(values.minutes),
      meals:[values.morningMeal, values.middayMeal, values.eveningMeal]});
    S.plansByDate = cleanLevelPlansByDate(days);
    S.dayPlan = null;
    $('planDate').disabled = true;
    const version = sessionVersion;
    const ok = await save();
    if (version !== sessionVersion) return;
    $('planDate').disabled = false;
    if (!ok) {
      S.plansByDate = before;
      S.dayPlan = previous;
    } else {
      renderLevelPlan();
      note('План сохранён.');
    }
  };
  renderLevelMeals();
  renderLevelPlan();
}

