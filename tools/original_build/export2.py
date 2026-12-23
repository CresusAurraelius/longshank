import sys; sys.path.insert(0,'/root/work/py')
import pickle,json,re,glob,subprocess,zlib,base64,numpy as np
from scipy.spatial import cKDTree
src=open('py/analyze.py').read(); i=src.index('def hyst_cum'); j=src.index('# Arizona Trail from'); exec(src[i:j])
N=pickle.load(open('cache/N.pkl','rb')); R=pickle.load(open('cache/R2.pkl','rb'))
N['at']['z']=N['at']['zpt']
Z=np.load('cache/us217.npy',mmap_mode='r')
# ---- modelled streams for the northern CDT
W0,E0,S0,N0=-115,-106,41,49.5; n=512; ny,nx=int((N0-S0)*n),(E0-W0)*n; z=np.asarray(Z[int((50-N0)*n):int((50-S0)*n),(W0+125)*n:(E0+125)*n],'f4')
la=N0-np.arange(ny)/n; w=((111.2/n)**2*np.cos(np.radians(la))).astype('f4'); open('/tmp/z.bin','wb').write(z.tobytes()+w.tobytes()); subprocess.run(['py/flow','/tmp/z.bin',str(ny),str(nx),'/tmp/a.f32'],check=True); AC=np.fromfile('/tmp/a.f32','f4').reshape(ny,nx)
def near(r,lo,la,mx,a=0,b=1e9):
    k=np.cos(np.radians(np.mean(la))); t=cKDTree(np.c_[r['lon']*k,r['lat']]); d,i=t.query(np.c_[np.asarray(lo)*k,la]); return np.where(d*69.1<=mx,r['s'][i],np.nan)
c=N['cdt']; x=np.round((c['lon']-W0)*n).astype(int); y=np.round((N0-c['lat'])*n).astype(int); ok=(c['lat']>41.02)&(c['lat']<49.4)&(x>1)&(x<nx-2)
a=np.zeros(len(x)); a[ok]=np.max([AC[y[ok]+p,x[ok]+q] for p in(-1,0,1) for q in(-1,0,1)],axis=0)
a[(c['lat']>41.4)&(c['lat']<42.75)&(c['z']<8000)]=0     # Great Divide Basin: desert, no reliable runoff
s=c['s']; idx=np.where(a>=1)[0]; wat=[]; i=0
while i<len(idx):
    j=i
    while j+1<len(idx) and s[idx[j+1]]-s[idx[j]]<.4: j+=1
    r=idx[i:j+1]
    for q in np.array_split(r,max(1,int(np.ceil((s[r[-1]]-s[r[0]])/1.5)))): k=q[np.argmax(a[q])]; wat.append([float(s[k]),'Likely stream' if a[k]>=4 else 'Possible small stream','c' if a[k]>=4 else 'd'])
    i=j+1
def cls(x):
    if x[1]=='reported': return {'good':'a','poor':'b'}.get(x[3])
    if x[1]=='modelled': return 'c' if x[3]=='likely' else 'd'
    m=[int(v) for v in re.findall(r'\d',x[3])]; return 'a' if min(m)>=2 and max(m)>=3 else 'b'
for k,lo_,hi_ in(('cdt_nm',30,37.05),('cdt_co',36.9,41.03)):
    ws=[q for q in R[k]['water'] if cls(q)]; m=near(c,[q[4] for q in ws],np.array([q[5] for q in ws]),.6)
    wat+=[[float(v),q[2],cls(q)] for v,q in zip(m,ws) if v==v]
c['w']=wat
# ---- PCT water from Halfmile waypoints: kind and location only
wp=[f for g_ in glob.glob('raw/x_howl0893_openpct-pwa/public/geojson/halfmile/*.geojson') for f in json.load(open(g_))['features'] if 'Water Source' in f['properties']['type']]
p=N['pct']; m=near(p,[f['geometry']['coordinates'][0] for f in wp],np.array([f['geometry']['coordinates'][1] for f in wp]),.3); wat=[]
KD=[('faucet|spigot|fountain|tap','Faucet'),('cache','Water cache'),('spring','Spring'),('lake|pond|tarn','Lake'),('tank|guzzler|trough|cistern|well','Tank or well'),('river','River'),('creek|stream|canyon|fork','Creek'),('camp','Campground')]
for v,f in zip(m,wp):
    d=(f['properties']['description'] or '').lower()
    if v!=v: continue
    kd=next((b for a_,b in KD if re.search(a_,d)),'Water source'); bad=re.search('season|dry|unreliable|early|maybe|may be|intermittent|often|cache|not |trickle',d)
    wat.append([float(v),f"{kd} ({f['properties']['name']})",'b' if bad else 'a'])
p['w']=wat; jm=near(N['jmt'],[f['geometry']['coordinates'][0] for f in wp],np.array([f['geometry']['coordinates'][1] for f in wp]),.12)
lab={re.search(r'\((.*)\)$',q[1])[1]:q for q in wat}; N['jmt']['w']=[[float(v),lab[f['properties']['name']][1],lab[f['properties']['name']][2]] for v,f in zip(jm,wp) if v==v and f['properties']['name'] in lab]
print('pct water',len(wp),len(wat),sum(q[2]=='a' for q in wat))
# ---- AZT water from the databook, placed by passage
nom=dict(p01=20.6,p02=13.8,p03=18.1,p04=20.9,p05=13.8,p06=13.1,p07=12.7,p08=13.9,p09=24.3,p10=13.2,p11=19,p12=17.9,p13=8.6,p14=27.6,p15=28.2,p16=25.7,p17=11.6,p18=17.3,p19=28.8,p20=18.6,p21=19.4,p22=16.6,p23=24.1,p24=10.7,p25=20.7,p26=23.9,p27=15.4,p28=29.5,p29=14.8,p30=17.8,p31=20.8,p32=14.8,p34=35.5,p35=27.6,p36=18.1,p37=22.4,p38=21.4,p39=12,p40=20.7,p41=16.7,p42=17.1,p43=10.5)
A=N['azt']; ps=A['pstart']; kx=[0];ky=[0]
for q in sorted(nom):
    kx.append(kx[-1]+nom[q]); ky.append(ps[q][0]+ps[q][1])
nst={q:kx[i] for i,q in enumerate(sorted(nom))}; cur=None; wat=[]; er=[]
for l in open('cache/azt.txt'):
    m_=re.match(r'([\d.]+)\|(\d+)\|([^|]+)\|(.+?)(?:\s*\((P\d+)\))?$',l.strip())
    if not m_: continue
    if m_[5]: cur='p'+m_[5][1:]
    mi=float(m_[1]); 
    if mi>262: cur=None
    t=mi+(nst[cur] if cur else 0); v=float(np.interp(t,kx,ky)); er.append(abs(np.interp(v,A['s'],A['z'])-float(m_[2])))
    if re.search('[234]',m_[3]): wat.append([v,m_[4],cls([0,'databook',0,m_[3]])])
A['w']=wat; print('azt databook vs terrain elevation error ft: median',np.median(er),'p90',np.percentile(er,90))
for k in('cdt_nm','cdt_co','ct','cloop'): N[k]=dict(R[k]); N[k]['w']=[[q[0],q[2],cls(q)] for q in R[k]['water'] if cls(q)]
M=json.load(open('py/meta.json')); out=[]
for g_,k in((g_['g'],k) for g_ in M['groups'] for k in g_['k']):
    r=N[k]; z=r['z']; up,dn=hyst_cum(z); L=float(r['s'][-1]); m=np.arange(0,L,.1); f=lambda v:[int(q) for q in np.interp(m,r['s'],v).round()]
    md=M['trails'][k]; w=sorted([[round(q[0],1),q[1],q[2]] for q in r.get('w',[])]); w=[q for i,q in enumerate(w) if i==0 or q!=w[i-1]]
    pl=[]
    for nme,la,lo in md.get('p',[]):
        v=near(r,[lo],np.array([la]),4)[0]
        if v==v: pl.append([round(float(v),1),nme])
        else: print('place off trail',k,nme)
    json.dump(dict(key=k,z=f(z),up=f(up),w=w,places=sorted(pl)),open(f'site/data/{k}.json','w'),ensure_ascii=False,separators=(',',':'))
    o=dict(key=k,group=g_,name=md['n'],start=md['a'],end=md['b'],src=md['s'],len=round(L,1),low=md.get('low',0),water=len(w)); 
    if 'nw' in md: o['nowater']=md['nw']
    if L>=135:
        a_=np.arange(0,L-135+.01,.5); e=np.interp(a_+135,r['s'],up)-np.interp(a_,r['s'],up); i=int(e.argmin()); b=dict(a=float(a_[i]),up=round(float(e[i])))
        if w and k!='azt' or k=='azt' and not(b['a']<100 and b['a']+135>73): v=[b['a']]+[q[0] for q in w if b['a']<q[0]<b['a']+135]+[b['a']+135]; b['gap']=round(float(np.diff(v).max()),1)
        o['best']=b; print('   best',b)
    out.append(o); print(k,round(L),'mi up',int(up[-1]),'water',len(w),'places',len(pl))
open('site/data/index.json','w').write('[\n'+',\n'.join(json.dumps(o,ensure_ascii=False) for o in out)+'\n]\n')
