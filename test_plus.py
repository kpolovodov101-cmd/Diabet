"""Browser integration for Level Insights. Uses isolated records and a local model fixture."""
import os
import shutil
from http.server import ThreadingHTTPServer
import tempfile
import threading
import time
from pathlib import Path
from playwright.sync_api import sync_playwright
from test_services import FakeModel
import level_accounts
import start_level as app


def test(base):
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=shutil.which("chromium"))
        p=browser.new_page(locale='ru-RU',timezone_id='Europe/Moscow',reduced_motion='reduce')
        p.set_default_timeout(6500)
        failures=[]
        p.on('pageerror',lambda e:(failures.append(str(e)),print('Browser error:',str(e)[:165],flush=True)))
        p.on('dialog',lambda dialog:dialog.accept())
        js,click,fill=p.evaluate,p.click,p.fill
        def wait(expr):
            for _ in range(90):
                if js(expr):return
                p.wait_for_timeout(65)
            raise AssertionError((expr,failures,p.inner_text('#panelMessage'),p.inner_text('#am'),p.inner_text('#mealStatus')))
        def shot(name):
            path=os.getenv('LEVEL_TEST_SHOTS')
            if path:
                p.wait_for_timeout(200)
                p.screenshot(path=str(Path(path)/(name+'.png')))
        p.goto(base+'/',wait_until='networkidle')
        click('#guest')
        click('#tourSkip')
        js('go("ai")')
        wait("CHAT_AI && !document.querySelector('#photoTools').hidden")
        fill('#q','Придумай красивое название для короткой сказки')
        p.press('#q','Enter')
        wait("document.querySelector('#chat').textContent.includes('Получен тестовый ответ чата')")
        js('go("food")')
        p.set_input_files('#ph',str(Path(__file__).with_name('meal.webp')))
        wait("!document.querySelector('#mealEditor').hidden")
        assert js('!S.meals?.length')
        assert '2,0 ХЕ' in p.inner_text('#previewTotals')
        click('#mealForm button[type=submit]')
        wait("S.meals?.length===1")
        assert '186.0' in p.inner_text('#mealHistory') and '2,0 ХЕ' in p.inner_text('#mealHistory')
        click('#food details:has(#dish) summary')
        fill('#dish','гречка')
        click('[data-click=est]')
        wait('!BZ')
        click('[data-click=est2]')
        wait('!BZ')
        assert '2–4 ХЕ' in p.inner_text('#res')
        print('Model fixture: chat, photo preview, manual approval, kcal, carbs and XE OK',flush=True)
        click('#scanOpen')
        # A synthetic EAN-13, drawn as bars in a temporary canvas.
        code=js("""() => {
          const left=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
          const invert=s=>[...s].map(b=>1-Number(b)).join('');
          const gtin='4006381333931',parity='LGLLGG';
          let bits='101';
          for(let i=1;i<=6;i++){let b=left[+gtin[i]];bits+=parity[i-1]==='L'?b:invert([...b].reverse().join(''))}
          bits+='01010';
          for(let i=7;i<=12;i++)bits+=invert(left[+gtin[i]]);
          bits+='101';
          const cv=document.createElement('canvas');cv.width=480;cv.height=220;
          const ctx=cv.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,480,220);ctx.fillStyle='black';
          [...bits].forEach((b,i)=>{if(b==='1')ctx.fillRect(50+4*i,15,4,185)});
          return cv.toDataURL().split(',')[1];
        }""")
        import base64
        p.set_input_files('#barcodeFile',dict(name='ean.png',mimeType='image/png',buffer=base64.b64decode(code)))
        wait("document.querySelector('#productNumber').value==='4006381333931'")
        click('#manualGTIN')
        fill('#prodTitle','Йогурт')
        fill('#prodcarbs','12')
        fill('#prodkcal','72')
        click('#labelForm button')
        fill('#mealForm input[name=grams]','100')
        click('#mealForm button[type=submit]')
        assert js('S.extra.products.length===1')
        print('EAN image decoding, manual label and history OK',flush=True)
        js('go("diary")')
        click('#csvOpen')
        csv=js("""() => {
         const rows=['Timestamp,Glucose mg/dL'];
         for(let i=0;i<12;i++){
          const ts=Date.now()-i*86400000-900000;
          rows.push(levelInputDate(ts)+' '+clock(ts)+','+(i<5?216:108));
         }
         return rows.concat(rows[1],'bad,wrong').join('\\n');
        }""")
        p.set_input_files('#csvFile',dict(name='log.csv',mimeType='text/csv',buffer=csv.encode()))
        p.wait_for_selector('#csvSave')
        assert '12' in p.inner_text('#csvSample')
        click('#csvSave')
        assert js('S.e.length===12 && Math.abs(S.e[11].v-12)<0.1')
        js('go("home")')
        click('#weekDetails')
        click('#panel .weekGraph button:last-child')
        assert 'ммоль/л' in p.inner_text('#intervalList')
        shot('Level-Week')
        click('#panelX')
        click('#openLine')
        click('#newMove')
        fill('#moveName','Прогулка')
        fill('#moveMinutes','25')
        click('#moveForm button')
        wait("document.querySelectorAll('#dayTrack .lineEntry').length>=3")
        click('#dayTrack [data-event="0"]:is(button)')
        shot('Level-Timeline')
        click('#panelX')
        js('go("more")')
        click('#personal')
        fill('#nickname','ТестИмени')
        p.select_option('#unit','10')
        click('#extrasForm button')
        assert js('S.extra.unit===10')
        assert '2,4 ХЕ' in p.inner_text('#mealHistory')
        click('#ice')
        click('#editICE')
        fill('#allergy','Проверка')
        click('#extrasForm button')
        assert 'Проверка' in p.inner_text('#panelBody')
        click('#panelX')
        js('go("doctors")')
        click('#newRecord')
        fill('#recName','Анализ')
        fill('#recValue','Тестовая запись')
        click('#medForm .pri')
        click('#prepareVisit')
        p.check('#pick2')
        p.check('#pick3')
        click('#makePDF')
        assert 'Тестовая запись' in p.inner_text('#reportDetail')
        print('CSV, mg/dL conversion, weekly review, timeline, profile, records and report OK',flush=True)
        for width in (320,390,768,1280):
            p.set_viewport_size(dict(width=width,height=864))
            for section in ['home','food','doctors','more','diary']:
                js("go('"+section+"')")
                assert js('document.documentElement.scrollWidth<=innerWidth'),(width,section)
        js('go("more")')
        click('#outb')
        click('#t1')
        p.check('#accept')
        p.check('#carryGuest')
        fill('#al','integration')
        fill('#ap','StrongTest5080x')
        fill('#ap2','StrongTest5080x')
        click('#ab')
        wait("U==='integration' && !saving")
        assert js('!localStorage.getItem("level") && S.extra.records.length===1 && S.e.length===12')
        js('go("more")')
        click('#shareOpen')
        click('#makeShare')
        p.wait_for_selector('#accessURL')
        url=p.input_value('#accessURL')
        pin=p.inner_text('#secretLink .secret')
        reader=browser.new_page()
        reader.set_default_timeout(5000)
        reader.goto(url)
        reader.fill('#pin',pin)
        reader.click('#access button')
        reader.wait_for_selector('#data table')
        assert 'ТестИмени' not in reader.inner_text('body')
        click('[data-revoke]')
        wait("document.querySelector('#linkHistory').textContent.includes('нет')")
        reader.close()
        reader=browser.new_page()
        reader.set_default_timeout(6000)
        reader.goto(url)
        reader.fill('#pin',pin)
        reader.click('#access button')
        reader.get_by_text('Проверьте код.',exact=False).wait_for()
        assert not failures,failures
        print('Consent, guest transfer, protected report and withdrawal OK',flush=True)
        browser.close()


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as work:
        model=ThreadingHTTPServer(('127.0.0.1',0),FakeModel)
        app.BASE='http://127.0.0.1:'+str(model.server_port)
        app.ACCOUNT_DB=Path(work)/'records'/'accounts.sqlite3'
        level_accounts.initialize(app.ACCOUNT_DB)
        server=app.Server(('127.0.0.1',0))
        app.LOCAL_PORT=server.server_port
        for service in (server,model):threading.Thread(target=service.serve_forever,daemon=True).start()
        try:test('http://127.0.0.1:'+str(app.LOCAL_PORT))
        finally:
            for service in (server,model):
                service.shutdown()
                service.server_close()
