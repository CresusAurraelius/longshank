// Network and bounded simple-path search. All distances in miles.
'use strict';
let layers = [], graph, found = [], cosLat;
const distance = (a,b) => Math.hypot((a.x-b.x)*cosLat,a.y-b.y)*69.09;
const vehicle = k => k !== 'trail' && k !== 'fstrail';

async function unpack(file, box) {
  const [west,south,east,north]=box;
  if (east-west>1.25 || north-south>1.25) throw Error('Zoom in before loading trails (about 60 miles across or less).');
  const header=new DataView(await file.slice(0,8).arrayBuffer());
  const offset=8+header.getUint32(4,true);
  if(header.getUint32(0)!==0x4c533031 || offset>1e6) throw Error('Choose a Longshank .lsdb file.');
  const info=JSON.parse(await file.slice(8,offset).text());
  const rows=[];
  let points=0;
  for(const [tile,[start,len]] of Object.entries(info.tiles)){
    const [i,j]=tile.split(',').map(Number);
    if(i/5>east+.06 || (i+1)/5<west-.06 || j/5>north+.06 || (j+1)/5<south-.06)continue;
    const blob=file.slice(offset+start,offset+start+len);
    const data=await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).json();
    for(const [kind,name,q,surface,access,blocked,id,coords] of data){
      let x=0,y=0,path=[];
      const finish=()=>{
        if(path.length>1){
          rows.push({kind,name,q,surface,access,blocked,id,path});
          points+=path.length;
        }
        path=[];
      };
      for(let n=0;n<coords.length;n+=4){
        x+=coords[n]; y+=coords[n+1];
        const lon=x/1e6,lat=y/1e6;
        if(lon<west || lon>east || lat<south || lat>north){finish();continue}
        path.push({x:lon,y:lat,id:coords[n+2] || x+','+y,remote:coords[n+3]/50});
      }
      finish();
      if(points>430000)throw Error('Dense network. Zoom closer and load again.');
    }
  }
  if(!rows.length) throw Error('No lines here. Check the database coverage and map position.');
  cosLat=Math.cos((south+north)*Math.PI/360);
  return rows;
}

function makeGraph(rows,agency,roads,gaps,box){
  const nodes=new Map();
  function vertex(p){
    if(!nodes.has(p.id)) nodes.set(p.id,{...p,links:new Map()});
    return nodes.get(p.id);
  }
  function connect(a,b,row){
    if(a===b || a.links.has(b))return;
    a.links.set(b,row);
    b.links.set(a,row);
  }
  const display=[];
  // Forest Service classifications can support an OSM trail without joining their geometries.
  const evidence=new Map(), cell=(x,y)=>x+','+y;
  const gx=p=>Math.floor(p.x*cosLat*3000), gy=p=>Math.floor(p.y*3000);
  if(!agency)for(const row of rows)if(row.kind==='fstrail' && row.q)
    for(const p of row.path){
      const key=cell(gx(p),gy(p));
      if(!evidence.has(key))evidence.set(key,[]);
      evidence.get(key).push({...p,q:row.q});
    }
  function quality(p){
    let best=.019,q=0;
    for(let i=gx(p)-1;i<=gx(p)+1;i++)for(let j=gy(p)-1;j<=gy(p)+1;j++){
      for(const h of evidence.get(cell(i,j))||[]){
        const d=distance(h,p);
        if(d<best){best=d;q=h.q}
      }
    }
    return q;
  }
  for(const row of rows){
    const {kind,path,name,blocked,q,surface,access}=row;
    if(kind.startsWith('fs')!==agency)continue;
    const road=vehicle(kind);
    display.push([kind,name,blocked,q,surface,access,path.map(p=>[p.y,p.x])]);
    if(blocked || (road && !roads))continue;
    let last;
    for(const p of path){
      const v=vertex(p);
      if(!road && !q && !agency && v.nearQ==null)v.nearQ=quality(p);
      if(last)connect(last,v,row);
      last=v;
    }
  }
  if(gaps){
    const buckets=new Map(),ends=[];
    for(const p of nodes.values()){
      const key=cell(gx(p),gy(p));
      if(!buckets.has(key))buckets.set(key,[]);
      buckets.get(key).push(p);
      if(p.links.size===1)ends.push(p);
    }
    for(const p of ends){
      if(p.links.size!==1)continue;
      // Don't short-circuit the last few bends of the same path.
      const own=new Set([p]);
      let at=p;
      while(true){
        const next=[...at.links.keys()].filter(x=>!own.has(x));
        if(next.length!==1 || distance(next[0],p)>.04)break;
        at=next[0];own.add(at);
      }
      let near=null,d=12/1609.344;
      for(let i=gx(p)-1;i<=gx(p)+1;i++)for(let j=gy(p)-1;j<=gy(p)+1;j++)
        for(const v of buckets.get(cell(i,j))||[]){
          if(!own.has(v) && distance(v,p)<d){near=v;d=distance(v,p)}
        }
      if(near)connect(p,near,{kind:'gap',name:'Check inferred link',q:0});
    }
  }
  return {nodes,display,box};
}

function closest(nodes,p){
  let best=null,min=.25;
  for(const v of nodes.values()){
    const d=distance(v,p);
    if(v.links.size && d<min){best=v;min=d}
  }
  if(!best)throw Error('Place your pin within ¼ mile of an eligible trail inside the loaded area.');
  return best;
}

// Collapse ordinary bends. Preserve parallel edges, full geometry and distance-weighted evidence.
function tread(row,u,v){
  return vehicle(row.kind)?0:row.q||u.nearQ||v.nearQ||0;
}
function compress({nodes,box},start,finish){
  const hubs=new Map();
  const [w,s,e,n]=box;
  for(const v of nodes.values()){
    const links=[...v.links.values()];
    if(v===start || v===finish || links.length!==2 || links[0].kind!==links[1].kind){
      const inside=Math.min(v.x-w,e-v.x,v.y-s,n-v.y)>.002;
      v.pickup=inside && v.remote<=.12 && (links.length===1 || links.some(l=>vehicle(l.kind)));
      hubs.set(v,[]);
    }
  }
  let id=0;
  const done=new Set();
  for(const a of hubs.keys())for(const b of a.links.keys()){
    if(done.has(a.id+':'+b.id))continue;
    let u=a,v=b;
    const edge={id:id++,pts:[a],len:0,road:0,gap:0,known:0,quality:0,remote:0,names:new Set()};
    while(true){
      done.add(v.id+':'+u.id);
      const row=u.links.get(v),d=distance(u,v);
      edge.pts.push(v);edge.len+=d;
      edge.names.add(row.name || row.kind);
      edge.remote+=d*(u.remote+v.remote)/2;
      if(row.kind==='gap')edge.gap+=Math.max(d,1e-9);
      else if(vehicle(row.kind))edge.road+=d;
      else{
        const q=tread(row,u,v);
        if(q){edge.known+=d;edge.quality+=d*(q-2)}
      }
      if(hubs.has(v))break;
      const next=[...v.links.keys()].find(p=>p!==u);
      u=v;v=next;
    }
    hubs.get(a).push({to:v,edge,rev:false});
    hubs.get(v).push({to:a,edge,rev:true});
  }
  return hubs;
}

function points(walk){
  const out=[];
  for(const {edge,rev} of walk){
    const p=rev?[...edge.pts].reverse():edge.pts;
    for(let j=out.length?1:0;j<p.length;j++)out.push(p[j]);
  }
  return out;
}

// A gap is a separate edge. Leave a break in the exported track even for
// coincident vertices with different source IDs (a possible bridge).
function geometry(walk){
  const pts=points(walk).map(p=>[p.y,p.x]),parts=[],gaps=[];
  let from=0,i=0;
  for(const {edge} of walk){
    if(edge.gap){
      parts.push(pts.slice(from,i+1));
      gaps.push(pts[i]);
      from=i+edge.pts.length-1;
    }
    i+=edge.pts.length-1;
  }
  parts.push(pts.slice(from));
  // Index each short stretch by the evidence used to score it.
  const quality=parts.map(()=>[]),remote=parts.map(()=>[]);
  let k=0;
  for(const {edge,rev} of walk){
    if(edge.gap){k++;continue}
    const path=rev?[...edge.pts].reverse():edge.pts;
    for(let j=1;j<path.length;j++){
      const a=path[j-1],b=path[j];
      quality[k].push(tread(a.links.get(b),a,b));
      const d=(a.remote+b.remote)/2;
      remote[k].push(d<.5?1:d<1?2:d<2?3:4);
    }
  }
  return {parts,gaps,quality,remote};
}

function measure(walk,loop,repeat){
  const sum=k=>walk.reduce((t,x)=>t+x.edge[k],0);
  const len=sum('len'),pts=points(walk),start=pts[0],end=pts.at(-1);
  let area=0,reach=0,close=0,along=0,last=-1;
  const cells=new Map();
  for(let i=0;i<pts.length;i++){
    const p=pts[i],q=pts[i-1]||p;
    area+=((p.x-start.x)*(q.y-start.y)-(q.x-start.x)*(p.y-start.y));
    reach=Math.max(reach,distance(p,start));
    along+=distance(p,q);
    if(along-last<.1)continue;
    // Discount returns within half a mile of a non-adjacent stretch.
    const x=Math.floor(p.x*cosLat*138),y=Math.floor(p.y*138);
    let nearby=false;
    for(let a=x-1;a<=x+1;a++)for(let b=y-1;b<=y+1;b++){
      const old=cells.get(a+','+b);
      if(old && along-old.m>1.4 && (!loop || len-along+old.m>1.4) && distance(p,old.p)<.5)nearby=true;
    }
    if(nearby)close+=along-last;
    if(!cells.has(x+','+y))cells.set(x+','+y,{m:along,p});
    last=along;
  }
  return {len,reach,sep:distance(start,end),area:loop?Math.abs(area)*cosLat*69.09**2/2:0,
    repeat,close,remote:sum('remote')/len,quality:sum('quality')/len,known:sum('known')/len,
    gap:sum('gap')*1609.344,road:sum('road'),end:[end.y,end.x]};
}

function search(g,opt){
  const start=closest(g.nodes,opt.start),end=opt.loop||!opt.end?null:closest(g.nodes,opt.end);
  if(start===end)throw Error('Choose two different endpoints.');
  const hubs=compress(g,start,end);
  const seen=new Set(),out=[],stack=[{nodes:[start],walk:[],len:0,road:0,gap:0}];
  // Try directions toward a requested endpoint early. Periodically pick
  // an older fork to explore several corridors before hitting the budget.
  if(end)for(const links of hubs.values())
    links.sort((a,b)=>distance(b.to,end)-distance(a.to,end));
  let steps=0;
  while(stack.length && steps++<85000 && out.length<2500){
    const r=steps%64===0?stack.shift():stack.pop(),here=r.nodes.at(-1);
    for(const link of hubs.get(here)){
      const {edge,to}=link;
      if(r.walk.at(-1)?.edge===edge)continue;
      const len=r.len+edge.len,road=r.road+edge.road,gap=r.gap+edge.gap;
      if(len>opt.max || road>opt.road || gap>.022)continue;
      const at=r.nodes.indexOf(to);
      let walk=r.walk.concat(link),repeat=0;
      if(at>=0){
        if(!opt.loop)continue;
        const stem=walk.slice(0,at);
        repeat=stem.reduce((t,l)=>t+l.edge.len,0);
        if(repeat>opt.stem || repeat>.2*(len+repeat) || len+repeat>opt.max)continue;
        walk=walk.concat(stem.reverse().map(l=>({...l,rev:!l.rev})));
      }else{
        if(to!==end && walk.length<150 && len+distance(to,opt.loop?start:end||to)<=opt.max+.01)
          stack.push({nodes:r.nodes.concat(to),walk,len,road,gap});
        if(opt.loop || (end?to!==end:!to.pickup || distance(start,to)<1))continue;
      }
      if(len+repeat<opt.min)continue;
      const key=walk.map(l=>l.edge.id).sort((a,b)=>a-b).join(',');
      if(seen.has(key))continue;
      seen.add(key);
      const m=measure(walk,opt.loop,repeat);
      if(m.road>opt.road || m.gap>35)continue;
      out.push({walk,...m,id:out.length,edges:walk.map(l=>[l.edge.id,l.edge.len])});
    }
  }
  return {out,limited:!!stack.length,origin:[start.y,start.x]};
}

if(typeof module!=='undefined')module.exports={makeGraph,search,points,geometry,unpack};
else onmessage=async ({data:m})=>{
  try{
    if(m.type==='load'){
      graph=null;layers=await unpack(m.file,m.box);
      graph=makeGraph(layers,m.agency,m.road>0,m.gaps,m.box);
      found=[];
      postMessage({type:'loaded',display:graph.display});
    }else if(m.type==='search'){
      if(!graph)throw Error('Load an area with trails first.');
      const result=search(graph,m);
      found=result.out;
      postMessage({type:'results',limited:result.limited,origin:result.origin,
                   routes:found.map(({walk,...rest})=>rest)});
    }else{
      const {walk}=found[m.id];
      postMessage({type:'line',id:m.id,...geometry(walk),
        names:[...new Set(walk.flatMap(l=>[...l.edge.names]))]});
    }
  }catch(e){postMessage({type:'error',message:e.message})}
};
