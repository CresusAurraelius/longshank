"""cache/lines.pkl -> longshank/lines/<key>.json. Line simplified to 3 m; every vertex keeps its trail mile."""
import sys; sys.path.insert(0,'/root/work/py'); sys.path.insert(0,'/home/claude/longshank/tools')
import pickle,json,os,numpy as np
from pyproj import Geod
from linecode import simplify, encode
g=Geod(ellps='WGS84'); R=pickle.load(open('/root/work/cache/lines.pkl','rb'))
C=pickle.load(open('/root/work/cache/r.pkl','rb')); R2=pickle.load(open('/root/work/cache/R2.pkl','rb'))
O='/home/claude/longshank/'; os.makedirs(O+'lines',exist_ok=True)
if 'cloop' not in R:
    src=open('/root/work/py/analyze.py').read().split('\n'); ns={}
    i=next(n for n,l in enumerate(src) if l.startswith("R['cloop']")); os.chdir('/root/work')
    exec('\n'.join(src[:i]),ns); q=np.c_[ns['lo'],ns['la']]
    d=np.r_[0,np.cumsum(g.inv(q[:-1,0],q[:-1,1],q[1:,0],q[1:,1])[2])]/1609.344; R['cloop']=(d,q[:,0],q[:,1])
tot=0
for r in json.load(open(O+'data/index.json')):
    k=r['key']; s,x,y=map(np.asarray,R[k]); d=g.inv(x[:-1],y[:-1],x[1:],y[1:])[2]/1609.344
    cut=np.where(d-np.diff(s)>.25)[0]+1; ps=[]; n=0; L=0
    for a,b in zip(np.r_[0,cut],np.r_[cut,len(s)]):
        if b-a<2: continue
        q=np.c_[x[a:b],y[a:b],s[a:b]]; q=q[simplify(q,3)]; ps.append(encode(q)); n+=len(q); L+=g.line_length(q[:,0],q[:,1])/1609.344
    json.dump(dict(key=k,g=ps),open(f'{O}lines/{k}.json','w'),separators=(',',':')); b_=os.path.getsize(f'{O}lines/{k}.json'); tot+=b_
    print(f"{k:22s} {n:7d} pts {len(ps)} pieces  line {L:7.1f}  site {r['len']:7.1f}  {100*(L/r['len']-1):+.1f}%  {b_//1024} KB")
print(tot//1024,'KB')
