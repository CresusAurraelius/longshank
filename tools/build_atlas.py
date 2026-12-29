"""Build Longshank's local trail pack. See README for inputs and dependencies."""
from pathlib import Path
import gzip
import json
import math
import os
import pickle
import struct
import tempfile
import zipfile
from collections import Counter, defaultdict
from urllib.request import urlopen
import shutil

import osmium
import shapefile
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt

# Spyder settings. Keep downloads, scratch and the large output outside the website.
ROOT = Path(__file__).resolve().parents[1]
INPUT = ROOT.parent / 'west'
WORK = ROOT.parent / 'atlas'
STATES = ['new-mexico','arizona','utah','colorado']
REFRESH = False  # True replaces existing downloads. Otherwise reuse local inputs.
PACK = WORK / 'FourCorners.lsdb'
# Regional grid: ~100 m. Vehicles on tracks also count toward road proximity.
W,H = 12800,14400
TRAIL = ('path','footway','steps','bridleway','cycleway')
ROAD = ('track','service','unclassified','residential','living_street','road',
        'motorway','trunk','primary','secondary','tertiary','motorway_link',
        'trunk_link','primary_link','secondary_link','tertiary_link')
DENY = ('private','no','customers','military','delivery','use_sidepath','agricultural','forestry')

def download():
    INPUT.mkdir(exist_ok=True,parents=True)
    usfs='https://data.fs.usda.gov/geodata/edw/edw_resources/shp/S_USA.'
    urls={state+'.pbf':f'https://download.geofabrik.de/north-america/us/{state}-latest.osm.pbf'
          for state in STATES}
    urls.update({'fs.zip':usfs+'TrailNFS_Publish.zip','fsroads.zip':usfs+'RoadCore_FS.zip',
                 'counties.json':'https://raw.githubusercontent.com/plotly/datasets/master/geojson-counties-fips.json'})
    for name,url in urls.items():
        dest=INPUT/name
        if dest.is_file() and not REFRESH:continue
        print('Downloading',url,flush=True)
        temp=INPUT/(name+'.part')
        with urlopen(url,timeout=180) as src, temp.open('wb') as out:
            shutil.copyfileobj(src,out,1024*1024)
            size=src.headers.get('Content-Length')
            if size and out.tell()!=int(size):raise IOError('Incomplete download '+name)
        os.replace(temp,dest)

def pixel(x,y):
    return (x+116)*800, (43-y)*1100

def kind(t):
    h=t['highway']
    if h in TRAIL: return 'trail'
    if h=='track': return 'track'
    ref=' '.join(t.get(k,'') for k in ('ref','name','operator','network')).lower()
    if any(k in ref for k in ('forest service','forest road','usfs','national forest','f.s. road','nfsr','forest route')) or ref.startswith(('fr ','fs ')):
        return 'forest'
    if h in ('service','unclassified','road') and t.get('surface') in ('unpaved','ground','gravel','dirt','earth','compacted','sand','rock','fine_gravel'):
        return 'track'
    return None

def tread(t):
    visibility=t.get('trail_visibility')
    smooth=t.get('smoothness')
    if visibility in ('bad','horrible','no') or smooth in ('very_bad','horrible','very_horrible','impassable') or t.get('sac_scale','hiking') not in ('hiking','mountain_hiking'): return 1
    if visibility in ('excellent','good') or smooth in ('excellent','good'): return 3
    if visibility=='intermediate' or smooth in ('bad','intermediate'): return 2
    return 0

def osm():
    WORK.mkdir(exist_ok=True,parents=True)
    raster=Image.new('1',(W,H))
    pen=ImageDraw.Draw(raster)
    seen=set()
    counts=Counter()
    with (WORK/'osm.tmp').open('wb') as f:
        for state in STATES:
            file=INPUT/(state+'.pbf')
            print('Reading',file,flush=True)
            ways=(osmium.FileProcessor(str(file),osmium.osm.NODE|osmium.osm.WAY)
                  .with_locations('sparse_mem_array')
                  .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
                  .with_filter(osmium.filter.TagFilter(*[('highway',v) for v in TRAIL+ROAD])))
            for way in ways:
                if len(way.nodes)<2: continue
                t=dict(way.tags)
                motor=t['highway'] in ROAD or t.get('motor_vehicle') in ('yes','designated','permissive')
                k=kind(t)
                if k and way.id in seen: continue
                if not k and not motor: continue
                if t.get('area')=='yes':continue
                if k:
                    pts=[(round(n.lon*1e6),round(n.lat*1e6),n.ref) for n in way.nodes if n.location.valid()]
                    if len(pts)!=len(way.nodes):continue
                    seen.add(way.id)
                    counts[k]+=1
                    blocked=(t.get('foot',t.get('access')) in DENY or t.get('indoor')=='yes'
                             or t.get('disused')=='yes' or t.get('abandoned')=='yes'
                             or (t['highway']=='cycleway' and t.get('foot') not in ('designated','yes','permissive')))
                    attr=[k,t.get('name') or t.get('ref',''),tread(t),t.get('surface',''),
                          t.get('foot') or t.get('access',''),int(blocked),way.id]
                    pickle.dump((attr,pts),f,5)
                    if motor:pen.line([pixel(x/1e6,y/1e6) for x,y,_ in pts],fill=1)
                elif motor:
                    p=[pixel(n.lon,n.lat) for n in way.nodes if n.location.valid()]
                    if len(p)>1:pen.line(p,fill=1)
            print(state,counts,flush=True)
    raster.save(WORK/'roads.png')
    os.replace(WORK/'osm.tmp',WORK/'osm.cache')

def records(file):
    with file.open('rb') as stream:
        while True:
            try: yield pickle.load(stream)
            except EOFError: break

def bounds():
    import shapely as sh
    with (INPUT/'counties.json').open() as stream:
        region=sh.union_all([sh.geometry.shape(f['geometry']) for f in json.load(stream)['features']
                             if f['properties']['STATE'] in ('04','08','35','49')]).buffer(.01)
    sh.prepare(region)
    return region

def distance_grid():
    # Transform in strips with a halo larger than the 5 mile scoring cap.
    Image.MAX_IMAGE_PIXELS=250000000
    vehicle=Image.open(WORK/'roads.png')
    draw=ImageDraw.Draw(vehicle)
    for attr,pts in records(WORK/'fs.cache'):
        if attr[0]=='fsroad':
            draw.line([pixel(x/1e6,y/1e6) for x,y,_ in pts],fill=1)
    grid=np.empty((H,W),dtype=np.uint8)
    for y in range(0,H,512):
        start=max(0,y-96)
        block=np.asarray(vehicle.crop((0,start,W,min(y+608,H))))
        d=distance_transform_edt(~block,sampling=(101,112)) if block.any() else np.full(block.shape,8100)
        grid[y:y+512]=np.minimum(250,np.rint(d[y-start:y-start+512]/32.187))
    np.save(WORK/'remote',grid)

def agency():
    import io
    import shapely as sh
    region=bounds()
    counts=Counter()
    with (WORK/'fs.tmp').open('wb') as out:
        for kind_,file in [('fstrail','fs.zip'),('fsroad','fsroads.zip')]:
            road=kind_=='fsroad'
            fields=('NAME ID ROUTE_STAT OPENFORUSE SURFACE_TY OPER_MAINT' if road else
                    'TRAIL_NO TRAIL_NAME TRAIL_TYPE TRAIL_CLAS TRAIL_SURF HIKER_PE_4').split()
            with zipfile.ZipFile(INPUT/file) as z:
                streams={ext:io.BytesIO(z.read(next(f for f in z.namelist() if f.endswith('.'+ext))))
                         for ext in ('shp','shx','dbf')}
            with shapefile.Reader(**streams,encodingErrors='replace') as reader:
                for row in reader.iterShapeRecords(bbox=(-115.2,31,-101.9,42.1),fields=fields):
                    z=row.record
                    if not row.shape.points or (not road and z.TRAIL_TYPE!='TERRA'):continue
                    for p in sh.get_parts(sh.geometry.shape(row.shape.__geo_interface__)):
                        if p.geom_type!='LineString' or not region.intersects(p):continue
                        if road:
                            note=' / '.join(x for x in (z.ROUTE_STAT,z.OPENFORUSE,z.OPER_MAINT) if x)
                            blocked=any(k in note.lower() for k in ('closed','decommiss','private','proposed','not open','restricted'))
                            attr=[kind_,f'FR {z.ID} {z.NAME.title()}',0,z.SURFACE_TY,note,int(blocked),row.record.oid]
                        else:
                            q=int(z.TRAIL_CLAS or 0)
                            note=z.HIKER_PE_4
                            attr=[kind_,f'{z.TRAIL_NAME.title()} #{z.TRAIL_NO}',min(q,3),z.TRAIL_SURF,
                                  note,int(note not in ('','N/A')),row.record.oid]
                        pts=[(round(x*1e6),round(y*1e6),0) for x,y,*_ in p.coords]
                        pickle.dump((attr,pts),out,5)
                        counts[kind_]+=1
            del streams,reader
            print(counts,flush=True)
    os.replace(WORK/'fs.tmp',WORK/'fs.cache')

def write_pack(path,tiles,stats):
    # Offsets are relative to the payload so the directory can grow freely.
    index={}
    with tempfile.TemporaryFile(dir=WORK) as body:
        for k,raw in tiles:
            blob=gzip.compress(b'['+raw.rstrip(b',')+b']',compresslevel=4,mtime=0)
            index[k]=[body.tell(),len(blob)]
            body.write(blob)
        header=json.dumps(dict(version=1,counts=stats,tiles=index,
            src='© OpenStreetMap contributors (ODbL) via Geofabrik • USDA Forest Service TrailNFS and RoadCore')).encode()
        body.seek(0)
        with path.open('wb') as dest:
            dest.write(b'LS01'+struct.pack('<I',len(header))+header)
            shutil.copyfileobj(body,dest)

def package():
    grid=np.load(WORK/'remote.npy',mmap_mode='r')
    demo=defaultdict(bytearray)
    counts=Counter()
    sample=Counter()
    with tempfile.TemporaryDirectory(dir=WORK) as tmp:
        handles={}
        def put(attr,part):
            # Flat groups of [delta lon, delta lat, node ID, distance to road].
            # First point is absolute. Coordinates are integer microdegrees.
            x0,y0,_=part[0]
            key=f'{x0//200000},{y0//200000}'
            values=[]
            prevx=prevy=0
            for x,y,node in part:
                i,j=pixel(x/1e6,y/1e6)
                remote=int(grid[int(j),int(i)]) if 0<=i<W and 0<=j<H else 0
                values.extend((x-prevx,y-prevy,node,remote))
                prevx,prevy=x,y
            line=json.dumps(attr+[values],separators=(',',':')).encode()+b','
            if key not in handles:
                if len(handles)>=192:handles.pop(next(iter(handles))).close()
                handles[key]=(Path(tmp)/key).open('ab')
            handles[key].write(line)
            if -106930000<x0<-106705000 and 36020000<y0<36220000:
                demo[key].extend(line)
                sample[attr[0]]+=1
        try:
            for cache in ('fs.cache','osm.cache'):
                for attr,pts in records(WORK/cache):
                    if 'ADMIN' in attr[4] or attr[4] in ('permit','delivery','destination'): attr[5]=1
                    counts[attr[0]]+=1
                    first=0
                    for i in range(1,len(pts)):
                        if (i==len(pts)-1 or i-first>=200 or
                            abs(pts[first][0]-pts[i][0])>40000 or abs(pts[first][1]-pts[i][1])>40000):
                            put(attr,pts[first:i+1])
                            first=i
                print(cache,counts,flush=True)
        finally:
            for f in handles.values():f.close()
        write_pack(ROOT/'finder-demo.lsdb',sorted(demo.items()),sample)
        write_pack(PACK,((p.name,p.read_bytes()) for p in sorted(Path(tmp).iterdir())),counts)
    print(PACK,PACK.stat().st_size,counts,flush=True)

if __name__=='__main__':
    download()
    osm()
    agency()
    distance_grid()
    package()
