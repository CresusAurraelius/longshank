import sys; sys.path.insert(0,'/root/work/py')
import pickle,json,re,numpy as np
exec(open('py/build.py').read().split("R={}")[0].split("nm=cdt(")[0])
from scipy.spatial import cKDTree
d=pickle.load(open('cache/r.pkl','rb')); R=d['R']; ct,co=d['ct'],d['co']
# Collegiate Loop: Colorado Trail east side south, then CDT west side back north
s1,x1,y1=resample(ct); s2,x2,y2=resample(co); k=np.cos(np.radians(38.7)); t=cKDTree(np.c_[x2*k,y2])
a,b=np.searchsorted(s1,180.3),np.searchsorted(s1,256.6); i=t.query([x1[a]*k,y1[a]])[1]; j=t.query([x1[b]*k,y1[b]])[1]
lo=np.r_[x1[a:b],x2[j:i]]; la=np.r_[y1[a:b],y2[j:i]]
R['cloop']=mk('cloop','Collegiate Loop',np.c_[lo,la],'Colorado Trail east side, CDT west side',start='Twin Lakes',end='Twin Lakes')
def hyst_cum(z,th=10):
    """turning points with reversals < th ft removed -> cumulative gain, loss at every sample"""
    tp=[0]; st=0; hi=lo=0
    for n in range(1,len(z)):
        if st>=0:
            if z[n]>z[hi]: hi=n
            if z[hi]-z[n]>th:
                if st==0 and z[hi]-z[0]<=0: pass
                tp.append(hi); st=-1; lo=n; continue
        if st<=0:
            if z[n]<z[lo]: lo=n
            if z[n]-z[lo]>th: tp.append(lo); st=1; hi=n
    tp.append(len(z)-1); tp=np.unique(tp); e=np.interp(np.arange(len(z)),tp,z[tp]); q=np.diff(e,prepend=e[0])
    return np.cumsum(np.maximum(q,0)),np.cumsum(np.maximum(-q,0))
# Arizona Trail from the official databook (turning points + water codes)
OFF={'11E':None,'P12':187.0,'P13':201.0,'P14':209.4,'P15':236.6,'P33':None,'P34':594.5,'P35':630.0,'P36':656.5,'P37':675.0,'P38':697.4,'P39':718.1,'P40':730.2,'P41':751.3,'P42':768.0,'P43':785.4}
txt=open('cache/azt.txt').read(); off=0; P=[]
for l in txt.split('\n'):
    m_=re.match(r'([\d.]+)\|(\d+)\|([^|]+)\|(.+?)(?:\s*\((11E|P\d+)\))?$',l.strip())
    if not m_: continue
    mi,el,w,nmx,p=float(m_[1]),int(m_[2]),m_[3],m_[4],m_[5]
    if p: off=OFF.get(p,0) 
    if nmx.startswith('Green Spring'): off=None
    if off is None: continue
    P.append((round(mi+off,1),el,w,nmx))
P=sorted(set(P)); s=np.array([p[0] for p in P]); z=np.array([p[1] for p in P],float)
W=[[p[0],'databook',p[3],p[2],None,None] for p in P if re.search('[234]',p[2])]
R['azt']=dict(key='azt',name='Arizona Trail',note='Mexican border to near the Utah line, northbound',s=s,z=z,lod=np.zeros(len(s)),water=W,start='Mexican border',end='Near Utah line',sparse=True)
print('AZT pts',len(P),'water',len(W),s[0],s[-1],'big steps',[(s[i],s[i+1]) for i in np.where(np.diff(s)>8)[0]])
def gaps(w,a,b):
    e=np.r_[a,[x for x in w if a<x<b],b]; i=np.diff(e).argmax(); return np.diff(e).max(),e[i]
def stats(r,a,b):
    c=lambda k,x: np.interp(x,r['s'],r[k]); w=[x[0] for x in r['water'] if x[3] not in('dry','unknown')]
    g=gaps(w,a,b); sel=(r['s']>=a)&(r['s']<=b)
    return dict(a=a,b=b,up=float(c('up',b)-c('up',a)),dn=float(c('dn',b)-c('dn',a)),hi=float(r['z'][sel].max()),lo=float(r['z'][sel].min()),gap=float(g[0]),gat=float(g[1]),nw=sum(a<=x<=b for x in w),coarse=float((r['lod'][sel]>1).mean()))
for kx,r in R.items():
    if kx=='azt':
        q=np.diff(z,prepend=z[0]); r['up'],r['dn']=np.cumsum(np.maximum(q,0)),np.cumsum(np.maximum(-q,0))
    else: r['up'],r['dn']=hyst_cum(r['z'])
    L=r['s'][-1]; full=stats(r,0,L); r['full']=full
    ws=[stats(r,a,a+135) for a in np.arange(0,L-135+.01,.5)]
    if kx=='azt': ws=[w for w in ws if not(w['a']<100 and w['b']>73)]
    r['ws']=ws; ez=min(ws,key=lambda w:min(w['up'],w['dn'])); wet=min(ws,key=lambda w:w['gap'])
    ok=[w for w in ws if w['gap']<=12]; bal=min(ok,key=lambda w:min(w['up'],w['dn'])) if ok else None
    r['best']=dict(easy=ez,wet=wet,bal=bal)
    f=lambda w:'%5.1f-%5.1f up %5d dn %5d hi %5d gap %4.1f@%5.1f n%3d coarse %.2f'%(w['a'],w['b'],w['up'],w['dn'],w['hi'],w['gap'],w['gat'],w['nw'],w['coarse']) if w else None
    print(kx,round(L,1)); [print('  ',n,f(w)) for n,w in(('full',full),('easy',ez),('wet',wet),('bal',bal))]
L=R['cdt_nm']['s'][-1]; r=R['cdt_nm']
for n,a,b in(('Cuba?-end151',L-151,L),('SPedro-end138',L-138,L),('last135',L-135,L),('last93',L-93,L)): w=stats(r,a,b); print(n,{k:round(v,1) for k,v in w.items()}, 'pt',r['lon'][np.searchsorted(r['s'],a)].round(4),r['lat'][np.searchsorted(r['s'],a)].round(4))
pickle.dump(R,open('cache/R2.pkl','wb'))
