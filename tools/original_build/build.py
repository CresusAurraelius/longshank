import sys; sys.path.insert(0,'/root/work/py')
import dem,json,numpy as np,openpyxl,re
from routes import *
from pyproj import Geod
g=Geod(ellps='WGS84'); FT=3.28084; MI=1609.344; STEP=100
m=json.load(open('/root/work/cache/acc.json')); A=np.fromfile('/root/work/cache/acc.f32','f4').reshape(m['ny'],m['nx'])
def cum(lo,la): return np.r_[0,np.cumsum(g.inv(lo[:-1],la[:-1],lo[1:],la[1:])[2])]/MI
def resample(c):
    c=np.asarray(c)[:,:2]; d=cum(c[:,0],c[:,1]); k=np.r_[True,np.diff(d)>0]; d=d[k];c=c[k]
    s=np.arange(0,d[-1],STEP/MI); return s,np.interp(s,d,c[:,0]),np.interp(s,d,c[:,1])
def acc(lo,la):
    x=np.round((lo-m['W'])*m['n']).astype(int); y=np.round((m['N']-la)*m['n']).astype(int)
    ok=(x>1)&(y>1)&(x<m['nx']-2)&(y<m['ny']-2); o=np.zeros(len(lo))
    o[ok]=np.max([A[y[ok]+i,x[ok]+j] for i in(-1,0,1) for j in(-1,0,1)],axis=0); return o
def streams(s,lo,la,th=1.0,sep=0.4,latmin=36.0):
    a=acc(lo,la); a[la<latmin]=0; idx=np.where(a>=th)[0]; out=[]
    # one mark per wet run, repeated every 2 mi if the trail follows the stream
    i=0
    while i<len(idx):
        j=i
        while j+1<len(idx) and s[idx[j+1]]-s[idx[j]]<sep: j+=1
        r=idx[i:j+1]; n=max(1,int(np.ceil((s[r[-1]]-s[r[0]])/1.5)))
        for q in np.array_split(r,n):
            k=q[np.argmax(a[q])]; out.append([round(float(s[k]),1),'modelled','Likely stream' if a[k]>=4 else 'Possible small stream','likely' if a[k]>=4 else 'possible',round(float(lo[k]),5),round(float(la[k]),5)])
        i=j+1
    return out
WB=[r for r in openpyxl.load_workbook('raw/cdt-water-gpx/spreadsheet/CDT WATER 2015.xlsx',data_only=True).worksheets[0].iter_rows(values_only=True)]
def reported(s,lo,la,maxd=0.6):
    out=[]
    for r in WB:
        try: y=float(str(r[7]).strip()); x=-abs(float(str(r[8]).strip()))
        except Exception: continue
        c=str(r[9] or '').strip().lower()
        if not(31<y<37.05): continue
        d=np.hypot((lo-x)*np.cos(np.radians(y)),la-y)*69.1; k=d.argmin()
        if d[k]<=maxd: out.append([round(float(s[k]),1),'reported',str(r[3]).strip()[:60],{'good':'good','poor':'poor','dry':'dry','unusable':'dry'}.get(c,'unknown'),round(x,5),round(y,5)])
    out.sort(); return out
def mk(key,name,c,note,rep=False,latmin=36.0,start='',end=''):
    s,lo,la=resample(c); z,l=dem.sample(lo,la); z=z*FT
    w=(reported(s,lo,la) if rep else [])+streams(s,lo,la,latmin=latmin); w.sort(key=lambda x:x[0])
    print(f"{key:10s} {s[-1]:6.1f} mi  coarse DEM share {np.mean(l>1):.2f}  water {len(w)} rep {sum(x[1]=='reported' for x in w)}")
    return dict(key=key,name=name,note=note,s=s,lon=lo,lat=la,z=z,lod=l,water=w,start=start,end=end)
def ll(p): return np.column_stack(T.transform(p[:,0],p[:,1]))
def cdt(st):
    pt=cdt_graph(st); G,P,_=stitch(pt); p,_=path(G,P,pt,P[:,1].argmin(),P[:,1].argmax()); return ll(p)
nm=cdt(['New Mexico','NM']); co=cdt(['Colorado','CO'])
F=json.load(open('raw/gadomski_colorado-trail/public/colorado-trail-segments.json'))['features']
ct=np.vstack([np.array(f['geometry']['coordinates'])[:,:2] for f in F])
def near(c,x,y): d=np.hypot((c[:,0]-x)*np.cos(np.radians(y)),c[:,1]-y); return d.argmin(),d.min()*69.1
R={}
R['cdt_nm']=mk('cdt_nm','CDT: New Mexico',nm,'Mexican border to Cumbres Pass, northbound',True,start='Crazy Cook',end='Cumbres Pass area')
R['cdt_co']=mk('cdt_co','CDT: Colorado',co,'New Mexico line to Wyoming, northbound',start='New Mexico line',end='Wyoming line')
R['ct']=mk('ct','Colorado Trail (Collegiate East)',ct,'Denver to Durango, southbound',start='Waterton Canyon',end='Durango')
# find where CT and CDT split/merge for the Collegiate Loop
s1,x1,y1=resample(ct); s2,x2,y2=resample(co)
from scipy.spatial import cKDTree
k=np.cos(np.radians(38.7)); D,I=cKDTree(np.c_[x2*k,y2]).query(np.c_[x1*k,y1]); near1=D*69.1<0.06
runs=np.where(np.diff(near1.astype(int)))[0]; print('CT/CDT shared changes (CT mile, state after):',[(round(s1[i],1),bool(near1[i+1]),round(y1[i],3)) for i in runs if 150<s1[i]<260])
np.save('cache/tmp.npy',0)
import pickle; pickle.dump(dict(R=R,ct=ct,co=co,nm=nm),open('cache/r.pkl','wb'))
