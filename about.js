const grams=document.getElementById('grams');
grams.oninput=()=>{
 const n=grams.valueAsNumber;
 document.getElementById('quantity').textContent=n+' г';
 document.getElementById('example').textContent=(n*.12).toLocaleString('ru')+' г · '+(n/100).toLocaleString('ru')+' ХЕ';
};
