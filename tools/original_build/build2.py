import sys; sys.path.insert(0,'/root/work/py')
import json,glob,re,pickle,collections,numpy as np,xml.etree.ElementTree as ET
exec(open('py/build.py').read().split("R={}")[0].split("nm=cdt(")[0])
from scipy.spatial import cKDTree
B=R_='raw/x_Broktoon_SectionsHiked/public/trails/'
J=lambda p: json.load(open(p))
def lines(fs):
    for f in fs:
        c=f['geometry']['coordinates']; yield from ([c] if f['geometry']['type']=='LineString' else c)
def ordered(slug,geo='trail',keep=lambda p:True):
    """put centerline pieces in trail order using the mile-marked points"""
    pts=[p for p in J(B+slug+'/data/points.json') if keep(p)]; pm=np.array([p['mile'] for p in pts]); k=np.cos(np.radians(np.mean([p['lat'] for p in pts])))
    t=cKDTree([(p['lon']*k,p['lat']) for p in pts]); seg=[]
    for c in lines([f for f in J(B+slug+f'/data/{geo}.geojson')['features'] if keep(f['properties'])]):
        c=np.array([q[:2] for q in c],float)
        if len(c)<2: continue
        m=pm[t.query(np.c_[c[[0,len(c)//2,-1],0]*k,c[[0,len(c)//2,-1],1]])[1]]
        if m[0]>m[2]: c=c[::-1]
        seg.append((np.median(m),c))
    seg.sort(key=lambda x:x[0]); return seg
def join(seg,rep=''):
    """concatenate; ferry or data gaps over 0.3 mi do not add trail miles"""
    s=[];X=[];Y=[];o=0;g_=[]
    for _,c in seg:
        d=cum(c[:,0],c[:,1])
        if X:
            j=g.inv(float(X[-1][-1]),float(Y[-1][-1]),float(c[0,0]),float(c[0,1]))[2]/MI
            if j>.3: g_.append(round(j,1)); j=0.001
            o+=max(j,1e-6)
        s.append(d+o); X.append(c[:,0]); Y.append(c[:,1]); o+=d[-1]
    if g_: print('    gaps',len(g_),'max',max(g_),'sum',round(sum(g_),1))
    return np.concatenate(s),np.concatenate(X),np.concatenate(Y)
def bypoints(slug,mk_='mile',keep=lambda p:True):
    p=sorted([p for p in J(B+slug+'/data/points.json') if keep(p)],key=lambda p:p[mk_]); return tuple(np.array([q[k] for q in p],float) for k in(mk_,'lon','lat'))
def single(c): c=np.asarray(c,float)[:,:2]; return cum(c[:,0],c[:,1]),c[:,0],c[:,1]
def gpxsegs(f):
    out=[]
    for e in ET.parse(f).getroot().iter():
        if e.tag.split('}')[-1] in('trkseg','rte'):
            p=[(float(c.get('lon')),float(c.get('lat'))) for c in e if c.tag.split('}')[-1] in('trkpt','rtept')]
            if len(p)>1: out.append(np.array(p))
    return out
N={}
def add(key,name,dat,**kw):
    s,x,y=dat; q=np.r_[True,np.diff(s)>1e-7]; s,x,y=s[q],x[q],y[q]; m_=np.arange(0,s[-1],STEP/MI); lo,la=np.interp(m_,s,x),np.interp(m_,s,y)
    z,l=dem.sample(lo,la); z=z*FT
    N[key]=dict(key=key,name=name,s=m_,lon=lo,lat=la,z=z,lod=l,water=[],**kw); print(f'{key:8s} {m_[-1]:7.1f} mi  coarse {np.mean(l>1):.2f}  z {z.min():.0f}-{z.max():.0f}',flush=True)
main=lambda p: p.get('route_id') in('main','main-spine')
def stitched(segs,a=None,b=None,snap=60):
    global Tm
    c=np.vstack(segs).mean(0); Tm=Transformer.from_crs('EPSG:4326',f'+proj=aeqd +lat_0={c[1]} +lon_0={c[0]} +ellps=WGS84',always_xy=True); pr=[np.column_stack(Tm.transform(q[:,0],q[:,1])) for q in segs]
    G,P,gp=stitch(pr,snap); 
    def nd(t):
        if t is None: return None
        x,y=Tm.transform(*t); return int(np.hypot(P[:,0]-x,P[:,1]-y).argmin())
    p,br=path(G,P,pr,nd(a),nd(b)); L=sum(map(length,pr))/MI; print('   total pieces',round(L,1),'path',round(length(p)/MI,1),'bridged m',sorted([round(b) for b in br if b>100])[-6:])
    return single(np.column_stack(Tm.transform(p[:,0],p[:,1],direction='INVERSE')))
r_=shapefile.Reader('raw/atx/at_centerline.shp'); atp=[]
for sr in r_.iterShapeRecords():
    if len(sr.shape.points)>1 and 'Official' in sr.record[0]:
        q=np.array(sr.shape.points); ix=list(sr.shape.parts)+[len(q)]; atp+=[q[a:b] for a,b in zip(ix,ix[1:]) if b-a>1]
add('at','Appalachian Trail',stitched(atp,(-84.1939,34.6266),(-68.9215,45.9044),30))
_p=[q for q in J(B+'appalachian-trail/data/points.json') if main(q)]; _t=cKDTree([(q['lon']*.78,q['lat']) for q in _p]); _e=np.array([q['trail_elev'] for q in _p],float)
_d,_i=_t.query(np.c_[N['at']['lon']*.78,N['at']['lat']]); N['at']['zpt']=_e[_i]; print('at pt dist',np.percentile(_d*69,[50,99]))
at=N['at']
pct=[]
E=ET.parse('raw/disha-trails/trails/pct/pacific-crest-trail-pcta-simplified.gpx').getroot()
for e in E.iter():
    if e.tag.endswith('trkseg'): pct.append(np.array([(float(c.get('lon')),float(c.get('lat'))) for c in e if c.tag.endswith('trkpt')]))
print('pct segs',len(pct),[len(p) for p in pct][:8]); 
add('pct','Pacific Crest Trail',single(pct[0]))
ST=['New Mexico','NM','Colorado','CO','Wyoming','Montana','Idaho','Canada']
pt=cdt_graph(ST); G,P,_=stitch(pt); la_=T.transform(P[:,0],P[:,1])[1]; p,br=path(G,P,pt,P[:,1].argmin(),np.argmax(la_)); print('cdt bridges',[round(b) for b in br if b>200])
add('cdt','Continental Divide Trail',single(ll(p)))
az=[f for f in J(B+'arizona-trail/data/trail.geojson')['features'] if f['properties']['route_id'] not in('p11e','p33')]; az.sort(key=lambda f:f['properties']['route_id'])
seg=[]; own=[]
for f in az:
    for c in lines([f]):
        q=np.array([a[:2] for a in c],float).reshape(-1,2)
        if len(q)>1: seg.append((len(seg),q)); own.append(f['properties']['route_id'])
s,x,y=join(seg); st={}; o=0
for (i,c),f in zip(seg,own):
    d=cum(c[:,0],c[:,1])[-1]; a=st.get(f,(o,0)); st[f]=(a[0],a[1]+d); o+=d
add('azt','Arizona Trail',(s,x,y)); N['azt']['pstart']=st
add('nct','North Country Trail',join(ordered('north-country-trail',keep=main)))
add('iat','Ice Age Trail',join(ordered('ice-age-trail',keep=main)))
add('pnt','Pacific Northwest Trail',join(ordered('pacific-northwest-trail',keep=main)))
add('net','New England Trail',bypoints('new-england-trail',keep=main))
add('phst','Potomac Heritage Trail',bypoints('potomac-heritage-trail',keep=main))
FTS='big_cypress_south big_cypress_north seminole okee_south okeechobee_west kiss_river kiss_prairie kicco three_lakes bull_creek tosohatchee lake_jessup cassia ocala_south ocala_north rice_eton_gold camp_blanding lake_butler_forest osceola suwannee_river apalachicola_east apalachicola_west chipola econfina_creek pine_log nokuse eglin_east eglin_north eglin_west seashore'.split()
fp=sorted([q for q in J(B+'florida-trail/data/points.json') if q['section_id'] in FTS and not(q['section_id']=='eglin_west' and q['axis_mile']<1027)],key=lambda q:(FTS.index(q['section_id']),q['axis_mile']))
fa=np.array([(q['axis_mile'],q['lon'],q['lat']) for q in fp],float); fd=g.inv(fa[:-1,1],fa[:-1,2],fa[1:,1],fa[1:,2])[2]/MI; print('FT jumps',[(fa[i,0],fp[i]['section_id'],round(fd[i],1)) for i in np.where(fd>3)[0]])

c=J('raw/x_jdubx2-hub_jmt-planner/planner/src/data/trail.json')['coordinates']; add('jmt','John Muir Trail',single(c))
V='raw/x_pauljmorin_north-country-trail-full-viewer/site/data/'
TF=lambda sg: (lambda q: np.column_stack(q))(Tm.transform(sg[:,0],sg[:,1]))
sh=[np.array([q[:2] for q in c],float) for f in J(V+'sht-full.geojson')['features'] if f['properties'].get('sht_type')=='MAIN' for c in lines([f])]
add('sht','Superior Hiking Trail',stitched(sh,(-92.29,46.65),(-90.05,48.0)))
pf=J(V+'partner-trails.geojson')['features']
for t_ in('Buckeye Trail','Finger Lakes Trail','Border Route Trail'):
    q=[np.array([a[:2] for a in c],float) for c in lines([f for f in pf if f['properties']['trail']==t_])]; print(t_,len(q),round(sum(cum(a[:,0],a[:,1])[-1] for a in q)),np.vstack(q).min(0),np.vstack(q).max(0))
q=[np.array([a[:2] for a in c],float) for c in lines([f for f in pf if f['properties']['trail']=='Finger Lakes Trail'])]
add('flt','Finger Lakes Trail',stitched(q,(-78.75,42.0),(-74.5,42.0)))
# Long Trail = AT miles in southern Vermont + hsnetzer divisions B, C
lt=gpxsegs('raw/x_hsnetzer_gpx-lt/B.gpx')+gpxsegs('raw/x_hsnetzer_gpx-lt/C.gpx'); a0=np.argmin(np.hypot(at['lon']+73.155,at['lat']-42.745)); a1=np.argmin(np.hypot(at['lon']+72.835,at['lat']-43.685))
lt.append(np.c_[at['lon'][a0:a1],at['lat'][a0:a1]]); print('AT share',at['s'][a1]-at['s'][a0]); add('lt','Long Trail',stitched(lt,(-73.155,42.745),(-72.46,45.013)))
pn=[c for f in sorted(glob.glob('raw/x_hsnetzer_gpx-pinhoti/*.gpx')) for c in gpxsegs(f)]; add('pin','Pinhoti Trail',stitched(pn,(-86.348,32.973),(-84.527,34.889)))
for k,n in(('camino-frances','Camino Francés'),('coast-to-coast','Coast to Coast'),('west-highland-way','West Highland Way'),('cotswold-way','Cotswold Way'),('alta-via-1','Alta Via 1'),('peaks-of-the-balkans','Peaks of the Balkans')): add(k,n,single(J(f'raw/disha-trails/site/public/routes/{k}.json')['line']))
for k,n,f in(('tmb','Tour du Mont Blanc','tour-du-mont-blanc-2026'),('gr20','GR 20','gr20-corsica-2024')): add(k,n,single(gpxsegs(f'raw/disha-trails/trails/{f}.gpx')[0]))
pickle.dump(N,open('cache/N.pkl','wb'))
