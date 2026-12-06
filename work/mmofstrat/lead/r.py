import json,sys
s=open(sys.argv[1]).read()
dec=json.JSONDecoder(); i=0
while True:
    j=s.find('{',i)
    if j<0: break
    try: d,e=dec.raw_decode(s,j)
    except Exception: i=j+1; continue
    i=e
    if 'matched' in d:
        print('cursor',d.get('cursor'))
        for m in d['matched']: print(m['id'],m['instance'],m['data'].get('thread'),'\n',m['data']['text'][:6000],'\n')
