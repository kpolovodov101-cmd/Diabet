"""Integration checks with a temporary database and in-memory mail and model fixtures."""
import json
import os
import sqlite3
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from queue import Queue
from urllib.request import Request,urlopen
from urllib.error import HTTPError

import level_accounts as accounts
import level_security as sec
import start_level as app
from backup_level import daily


class FakeModel(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def answer(self,payload):
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode())
    def do_GET(self):
        self.answer({"models":[{"name":app.MODEL}]})
    def do_POST(self):
        req=json.loads(self.rfile.read(int(self.headers['content-length'])))
        if self.path=='/api/show':
            return self.answer({"capabilities":["vision"]})
        msg=req['messages'][-1]
        if msg.get('images'):
            assert msg['images'][0].startswith('/9j/')
            answer=json.dumps({'status':'food','items':[dict(name='Тестовое блюдо',grams=150,kcal=124,protein=6,fat=4,carbs=16)]})
        elif 'Оцени углеводы в подтверждённом' in msg['content']:
            answer=json.dumps(dict(dish='тест',note='тест',confidence='средняя',carbs_min=24,carbs_max=48))
        elif req.get('format')=='json':
            answer=json.dumps(dict(status='ok',dish='тест',visible=['тест'],questions=[]))
        else:
            answer='Получен тестовый ответ чата'
        self.answer({'message':{'content':answer}})


def test(root):
    path=root/'accounts.sqlite3'
    app.ACCOUNT_DB=path
    os.environ.update(LEVEL_SMTP_HOST='mail.example.org',LEVEL_MAIL_FROM='no-reply@example.org')
    sent=Queue()
    sec.send_mail=lambda address,code,purpose:sent.put((address,code,purpose))
    accounts.initialize(path)
    server=app.Server(('127.0.0.1',0))
    app.LOCAL_PORT=server.server_port
    addr='http://127.0.0.1:'+str(app.LOCAL_PORT)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    auth={}
    def api(action,status=200,**body):
        headers={'Origin':addr,'Content-Type':'application/json','Cookie':auth.get('cookie','')}
        data=json.dumps(dict(context=auth.get('context'),**body)).encode()
        try:
            r=urlopen(Request(addr+'/api/account/'+action,data,headers),timeout=10)
        except HTTPError as e:r=e
        payload=json.load(r)
        assert r.status==status,(action,r.status,payload.get('error'))
        if r.headers.get('Set-Cookie'):
            auth.update(cookie=r.headers['Set-Cookie'].split(';')[0],context=payload.get('context'))
        return payload
    login='private-test'
    pw='Password-Check-84-T'
    words='Приватные заметки'
    state={'lo':4,'hi':9,'e':[{'v':5.8,'t':time.time()*1000-10000,'memo':words}]}
    api('register',400,login=login,password=pw)
    api('register',login=login,password=pw,guest=state,consent=True)
    api('message',isUser=True,text=words)
    assert api('session')['state']==state
    api('email-start',password=pw,email='test@example.org')
    mail,code,purpose=sent.get(timeout=3)
    assert purpose=='verify'
    api('email-check',400,code='incorrect')
    api('email-check',code=code)
    assert api('security')['email']==mail
    link=api('share',days=7)
    item=api('shares')['items'][0]
    api('read-report',403,token=link['token'],pin='bad')
    report=api('read-report',token=link['token'],pin=link['pin'])['report']
    assert len(report['rows'])==1 and 'memo' not in report['rows'][0]
    api('revoke',id=item['id'])
    api('read-report',403,token=link['token'],pin=link['pin'])
    print('Encrypted state, email verification, report scope and revocation OK',flush=True)
    # Start an independent batch of actions without waiting for the login rate window.
    accounts.AUTH_ATTEMPTS.clear()
    secret=api('factor-start',password=pw)['secret']
    recovery=api('factor-on',otp=sec.totp(secret,int(time.time())//30))['recovery']
    api('logout')
    assert api('login',401,login=login,password=pw)['factor']
    api('login',login=login,password=pw,otp=recovery)
    assert api('security')['factor']
    accounts.AUTH_ATTEMPTS.clear()
    api('reset-start',login=login)
    mail,code,purpose=sent.get(timeout=3)
    assert purpose=='reset'
    api('reset-complete',login=login,code=code,password=pw+'new')
    assert api('session')['login'] is None
    api('reset-complete',400,login=login,code=code,password=pw+'new')
    api('login',401,login=login,password=pw+'new',otp=recovery)
    api('login',login=login,password=pw+'new',otp=sec.totp(secret,int(time.time())//30+1))
    print('Password recovery, one-time backup code, TOTP OK',flush=True)
    for probe in (words,mail,secret,recovery,pw):
        assert probe.encode() not in path.read_bytes()
    daily(path)
    backup=next((root/'daily').glob('*.sqlite3'))
    with sqlite3.connect(backup) as db:
        assert db.execute('select count(*) from sessions').fetchone()[0]==0
        assert db.execute('select count(*) from reports').fetchone()[0]==0
        assert json.loads(sec.decrypt(db.execute('select state from profiles').fetchone()[0],'state:'+login))==state
    api('delete')
    assert api('session')['login'] is None
    server.shutdown()
    server.server_close()
    print('Backup, session invalidation and deletion OK',flush=True)


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as work:
        test(Path(work))
