"""Copernicus GLO-90 tiles mirrored on GitHub (agran/vershiny-dem-hi, ~87 m; vershiny-dem as fallback)."""
import gzip, subprocess, os
import numpy as np
RAW='/root/work/raw' if os.path.isdir('/root/work/raw') else os.path.expanduser('~/work/raw')
LAY=[('demhi','tiles/hi/0',1280,2,'demhitree.txt'),('dem','tiles/global/0',512,2,'demtree.txt'),
     ('dem','tiles/global/1',256,4,'demtree.txt'),('dem','tiles/global/2',64,8,'demtree.txt')]
SETS={}
for r,p,n,q,t in LAY:
    if t not in SETS: SETS[t]=set(open(f'{RAW}/{t}').read().split('\n'))
TC={}
def prefetch(paths_by_repo):
    for repo,ps in paths_by_repo.items():
        if not ps: continue
        oids=subprocess.run(['git','-C',f'{RAW}/{repo}','ls-tree','HEAD','--']+sorted(ps),capture_output=True,text=True).stdout
        ids=[l.split()[2] for l in oids.splitlines()]
        have=subprocess.run(['git','-C',f'{RAW}/{repo}','cat-file','--batch-check','--batch-all-objects'],capture_output=True,text=True,env={**os.environ,'GIT_NO_LAZY_FETCH':'1'}).stdout
        hv={l.split()[0] for l in have.splitlines()}
        need=[i for i in ids if i not in hv]
        if need: subprocess.run(['git','-C',f'{RAW}/{repo}','fetch','-q','--no-tags','--filter=blob:none','origin','--stdin'],input='\n'.join(need),text=True)
        print(repo,'tiles',len(ids),'fetched',len(need))
def tile(l,x,y):
    k=(l,x,y)
    if k in TC: return TC[k]
    r,p,n,q,t=LAY[l]; path=f'{p}/{x}/{y}.bin.gz'
    if path not in SETS[t]: TC[k]=None; return None
    b=subprocess.run(['git','-C',f'{RAW}/{r}','show','HEAD:'+path],capture_output=True).stdout
    a=np.frombuffer(gzip.decompress(b),'<i2').reshape(256,256)
    TC[k]=np.cumsum(a.astype(np.int64),axis=1).astype(np.int16).astype(float)*q
    return TC[k]
def level_for(lon,lat):
    for l,(r,p,n,q,t) in enumerate(LAY):
        fx=(lon+180)*n; fy=(90-lat)*n
        if all(f'{p}/{int(i)//256}/{int(j)//256}.bin.gz' in SETS[t] for i in(fx,fx+1) for j in(fy,fy+1)): return l
    return None
def need_paths(lon,lat):
    out={'dem':set(),'demhi':set()}; lev=np.zeros(len(lon),int)
    for k,(a,b) in enumerate(zip(lon,lat)):
        l=level_for(a,b); lev[k]=l; r,p,n,q,t=LAY[l]; fx=(a+180)*n; fy=(90-b)*n
        for i in(fx,fx+1):
            for j in(fy,fy+1): out[r].add(f'{p}/{int(i)//256}/{int(j)//256}.bin.gz')
    return out,lev
def sample(lon,lat):
    ps,lev=need_paths(lon,lat); prefetch(ps); z=np.empty(len(lon))
    for k,(a,b,l) in enumerate(zip(lon,lat,lev)):
        n=LAY[l][2]; fx=(a+180)*n; fy=(90-b)*n; i,j=int(fx),int(fy); u,v=fx-i,fy-j
        g=lambda ii,jj: tile(l,ii//256,jj//256)[jj%256,ii%256]
        z[k]=(1-v)*((1-u)*g(i,j)+u*g(i+1,j))+v*((1-u)*g(i,j+1)+u*g(i+1,j+1))
    return z,lev
