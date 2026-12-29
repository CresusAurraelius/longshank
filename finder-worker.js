// Network and bounded simple-path search. All distances in miles.
'use strict';
let layers = [], graph, found = [], cosLat;
const distance = (a,b) => Math.hypot((a.x-b.x)*cosLat,a.y-b.y)*69.09;
const offtrail = k => k === 'gap' || k === 'bushwhack' || k === 'objective';
const vehicle = k => k !== 'trail' && k !== 'fstrail' && !offtrail(k);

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

class MinHeap {
  constructor(){this.a=[]}
  get size(){return this.a.length}
  push(k,v){
    const a=this.a;let i=a.length;a.push([k,v]);
    while(i>0){const p=(i-1)>>1;if(a[p][0]<=k)break;a[i]=a[p];i=p}
    a[i]=[k,v];
  }
  pop(){
    const a=this.a,top=a[0],last=a.pop();
    if(a.length){
      let i=0,n=a.length;
      while(true){
        let l=i*2+1,r=l+1,m=i;
        if(l<n && a[l][0]<a[m][0])m=l;
        if(r<n && a[r][0]<a[m][0])m=r;
        if(m===i)break;
        a[i]=a[m];i=m;
      }
      a[i]=last;
    }
    return top;
  }
}

function addTraillessConnectors(nodes, connect){
  if(!(connect>0))return;
  // Connected components before adding bushwhack edges.
  const comp=new Map(), compNodes=new Map();
  let cid=0;
  for(const v of nodes.values()){
    if(!v.links.size || comp.has(v))continue;
    const id=cid++, q=[v];
    comp.set(v,id);
    for(let i=0;i<q.length;i++)
      for(const n of q[i].links.keys())
        if(!comp.has(n)){comp.set(n,id);q.push(n)}
    compNodes.set(id,q);
  }
  // Subsample vertices (~0.07 mi spacing per component) while keeping all dead ends & junctions.
  const step=Math.max(0.25,connect/4);
  const dLat=step/69.09, dLon=dLat/cosLat;
  const gCell=(x,y)=>Math.floor(x/dLon)+','+Math.floor(y/dLat);
  const dLatF=0.07/69.09, dLonF=dLatF/cosLat;
  const grid=new Map(), dedup=new Set(), samples=[];
  const addSample=v=>{
    const key=gCell(v.x,v.y);
    if(!grid.has(key))grid.set(key,[]);
    grid.get(key).push(v);
    samples.push(v);
  };
  for(const v of nodes.values()){
    if(!v.links.size)continue;
    if(v.links.size!==2){addSample(v);continue}
    const fk=comp.get(v)+':'+Math.floor(v.x/dLonF)+','+Math.floor(v.y/dLatF);
    if(!dedup.has(fk)){dedup.add(fk);addSample(v)}
  }
  // Snapshot original adjacency (without bushwhack links) for local graph distance checks.
  const origAdj=new Map();
  for(const v of nodes.values())if(v.links.size)origAdj.set(v,[...v.links.keys()]);

  function localGraphDist(start, limit){
    const gDist=new Map([[start,0]]), hubDist=new Map([[start,0]]);
    const pq=new MinHeap();
    pq.push(0,start);
    let visitedHubs=0;
    while(pq.size && visitedHubs++<1200){
      const [d0,u]=pq.pop();
      if(d0>hubDist.get(u))continue;
      for(const nxt of origAdj.get(u)||[]){
        let prev=u, cur=nxt, acc=d0+distance(u,nxt);
        while(acc<=limit){
          const prevBest=gDist.get(cur);
          if(prevBest==null || acc<prevBest)gDist.set(cur,acc);
          const nbrs=origAdj.get(cur);
          if(nbrs.length!==2){
            const hb=hubDist.get(cur);
            if(hb==null || acc<hb){hubDist.set(cur,acc);pq.push(acc,cur)}
            break;
          }
          const nextNode=nbrs[0]===prev?nbrs[1]:nbrs[0];
          if(nextNode===start)break;
          acc+=distance(cur,nextNode);
          prev=cur;cur=nextNode;
        }
      }
    }
    return gDist;
  }

  function linkBush(a,b){
    if(a===b || a.links.has(b))return;
    const row={kind:'bushwhack',name:'Trailless connector',q:0};
    a.links.set(b,row);
    b.links.set(a,row);
  }

  let ends=[];
  for(const v of nodes.values())if(v.links.size===1)ends.push(v);
  if(ends.length>400){
    const isTrail=v=>!vehicle([...v.links.values()][0].kind);
    ends.sort((a,b)=>(isTrail(b)-isTrail(a))||(b.remote-a.remote));
    ends=ends.slice(0,400);
  }

  const rad=Math.ceil(connect/step);
  const bridged=new Set();
  const pairKey=(a,b)=>a<b?a+':'+b:b+':'+a;
  const maxLocal=Math.min(connect*2.5,16);

  // 1) Dead-end trailless connectors: link trail endings to other components or distant trail corridors.
  for(const p of ends){
    const pc=comp.get(p);
    const gDist=localGraphDist(p,maxLocal);
    const cx=Math.floor(p.x/dLon), cy=Math.floor(p.y/dLat);
    const bestOther=new Map(), sameCands=[];
    for(let i=cx-rad;i<=cx+rad;i++)for(let j=cy-rad;j<=cy+rad;j++){
      for(const v of grid.get(i+','+j)||[]){
        if(v===p)continue;
        const d=distance(p,v);
        if(d<=0.005 || d>connect)continue;
        const vc=comp.get(v);
        if(vc!==pc){
          const prev=bestOther.get(vc);
          if(!prev || d<prev.d)bestOther.set(vc,{v,d,c:vc});
        }else{
          const gd=gDist.get(v);
          if(gd==null || gd>Math.max(2.5*d,d+1.0))sameCands.push({v,d});
        }
      }
    }
    const others=[...bestOther.values()].sort((a,b)=>a.d-b.d).slice(0,2);
    for(const o of others){
      linkBush(p,o.v);
      bridged.add(pairKey(pc,o.c));
    }
    sameCands.sort((a,b)=>a.d-b.d);
    const picked=[];
    for(const cand of sameCands){
      const ang=Math.atan2(cand.v.y-p.y,(cand.v.x-p.x)*cosLat);
      if(picked.some(q=>{
        const da=Math.abs(ang-q.ang);
        const diff=Math.min(da,2*Math.PI-da);
        return distance(cand.v,q.v)<Math.max(0.5,0.5*cand.d) || diff<Math.PI/4;
      }))continue;
      linkBush(p,cand.v);
      picked.push({...cand,ang});
      if(picked.length===2)break;
    }
  }

  // 2) Component-to-component bridges for disconnected trail networks without facing dead ends.
  const bestBridge=new Map();
  for(const u of samples){
    const uc=comp.get(u);
    const cx=Math.floor(u.x/dLon), cy=Math.floor(u.y/dLat);
    for(let i=cx-rad;i<=cx+rad;i++)for(let j=cy-rad;j<=cy+rad;j++){
      for(const v of grid.get(i+','+j)||[]){
        const vc=comp.get(v);
        if(vc<=uc)continue;
        const pk=uc+':'+vc;
        if(bridged.has(pk))continue;
        const d=distance(u,v);
        if(d<=0.005 || d>connect)continue;
        const prev=bestBridge.get(pk);
        if(!prev || d<prev.d)bestBridge.set(pk,{u,v,d});
      }
    }
  }
  for(const {u,v} of bestBridge.values())linkBush(u,v);
}

function makeGraph(rows,agency,roads,gaps,box,connect=0){
  const nodes=new Map();
  function vertex(p){
    if(!nodes.has(p.id)) nodes.set(p.id,{...p,links:new Map()});
    return nodes.get(p.id);
  }
  function connectNodes(a,b,row){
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
      if(last)connectNodes(last,v,row);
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
      if(near)connectNodes(p,near,{kind:'gap',name:'Check inferred link',q:0});
    }
  }
  if(connect>0)addTraillessConnectors(nodes,connect);
  return {nodes,display,box,connect};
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
  return !row || vehicle(row.kind) || offtrail(row.kind)?0:row.q||u.nearQ||v.nearQ||0;
}
function compress({nodes,box},start,finish,anchor=null){
  const hubs=new Map();
  const [w,s,e,n]=box;
  for(const v of nodes.values()){
    const links=[...v.links.values()];
    if(v===start || v===finish || v===anchor || links.length!==2 || links[0].kind!==links[1].kind){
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
    const edge={id:id++,pts:[a],len:0,road:0,gap:0,bushwhack:0,bushCount:0,objSpur:0,known:0,quality:0,remote:0,names:new Set()};
    while(true){
      done.add(v.id+':'+u.id);
      const row=u.links.get(v),d=distance(u,v);
      edge.pts.push(v);edge.len+=d;
      edge.names.add(row.name || row.kind);
      edge.remote+=d*(u.remote+v.remote)/2;
      if(row.kind==='gap')edge.gap+=Math.max(d,1e-9);
      else if(row.kind==='bushwhack'){edge.bushwhack+=d;edge.bushCount=1}
      else if(row.kind==='objective'){edge.objSpur+=d}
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
// Intentional off-trail connectors and objective spurs remain continuous in parts
// and are also flagged in off / offtrail for dashed map rendering.
function geometry(walk){
  const pts=points(walk).map(p=>[p.y,p.x]),parts=[],gaps=[],offtrailSegs=[];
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
  const quality=parts.map(()=>[]),remote=parts.map(()=>[]),off=parts.map(()=>[]);
  let k=0;
  for(const {edge,rev} of walk){
    if(edge.gap){k++;continue}
    const path=rev?[...edge.pts].reverse():edge.pts;
    const isOff=!!(edge.bushwhack || edge.objSpur);
    if(isOff){
      const kind=edge.objSpur?'objective':'bushwhack';
      const first=path[0],last=path.at(-1);
      offtrailSegs.push({pts:[[first.y,first.x],[last.y,last.x]],kind,len:edge.len});
    }
    for(let j=1;j<path.length;j++){
      const a=path[j-1],b=path[j];
      quality[k].push(isOff?0:tread(a.links.get(b),a,b));
      const d=(a.remote+b.remote)/2;
      remote[k].push(d<.5?1:d<1?2:d<2?3:4);
      off[k].push(isOff?(edge.objSpur?2:1):0);
    }
  }
  return {parts,gaps,quality,remote,off,offtrail:offtrailSegs};
}

function measure(walk,loop,repeat){
  const sum=k=>walk.reduce((t,x)=>t+(x.edge[k]||0),0);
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
    gap:sum('gap')*1609.344,road:sum('road'),bushwhack:sum('bushwhack'),objSpur:sum('objSpur'),
    end:[end.y,end.x]};
}

function distTo(hubs,target){
  const dist=new Map([[target,0]]);
  const pq=new MinHeap();
  pq.push(0,target);
  while(pq.size){
    const [d0,u]=pq.pop();
    if(d0>dist.get(u))continue;
    for(const {to,edge} of hubs.get(u)||[]){
      const nd=d0+edge.len;
      const old=dist.get(to);
      if(old==null || nd<old){dist.set(to,nd);pq.push(nd,to)}
    }
  }
  return dist;
}

// Find diverse simple paths from `from` to `to` guided by exact lower-bound distances.
function findDiversePaths(hubs,from,to,opt,distTarget,maxLen,maxPaths,maxBushTotal,maxBushCount,avoid=null,stepLimit=70000){
  const buckets=[];
  const firstLinks=[...(hubs.get(from)||[])];
  firstLinks.sort((a,b)=>(distTarget.get(a.to)??1e9)+a.edge.len-((distTarget.get(b.to)??1e9)+b.edge.len));
  for(const link of firstLinks){
    const {edge,to:nxt}=link;
    if(avoid && nxt!==to && avoid.has(nxt))continue;
    const rem=distTarget.get(nxt);
    if(rem==null || edge.len+rem>maxLen+.01)continue;
    if(edge.road>opt.road || edge.gap>.022)continue;
    if(edge.bushwhack>maxBushTotal || edge.bushCount>maxBushCount)continue;
    buckets.push([{nodes:[from,nxt],walk:[link],len:edge.len,road:edge.road,gap:edge.gap,
      bush:edge.bushwhack,bushCount:edge.bushCount,firstEdge:edge.id}]);
  }
  const results=[], seen=new Set(), corridorCap=new Map();
  const maxPerCorridor=Math.max(12,Math.ceil(maxPaths/Math.max(4,buckets.length*2)));
  let steps=0, bIdx=0;
  // Pre-sort each hub's links so popping explores shortest-remaining paths first.
  const ordered=new Map();
  for(const [h,links] of hubs.entries()){
    ordered.set(h,[...links].sort((a,b)=>((distTarget.get(b.to)??1e9)+b.edge.len)-((distTarget.get(a.to)??1e9)+a.edge.len)));
  }
  while(steps++<stepLimit && results.length<maxPaths){
    let q=null;
    for(let t=0;t<buckets.length;t++){
      const cand=buckets[(bIdx+t)%buckets.length];
      if(cand.length){q=cand;bIdx=(bIdx+t+1)%buckets.length;break}
    }
    if(!q)break;
    const r=steps%12===0?q.shift():q.pop(), here=r.nodes.at(-1);
    if(here===to){
      const key=r.walk.map(l=>l.edge.id).sort((a,b)=>a-b).join(',');
      if(!seen.has(key)){
        const midEdge=r.walk[Math.floor(r.walk.length/2)].edge.id;
        const cKey=r.firstEdge+':'+midEdge+':'+r.walk.at(-1).edge.id;
        const cnt=corridorCap.get(cKey)||0;
        if(cnt<maxPerCorridor){
          corridorCap.set(cKey,cnt+1);
          seen.add(key);
          results.push(r);
        }
      }
      continue;
    }
    if(r.walk.length>=150)continue;
    for(const link of ordered.get(here)||[]){
      const {edge,to:nxt}=link;
      if(r.walk.at(-1)?.edge===edge)continue;
      if(r.walk.at(-1)?.edge.bushwhack && edge.bushwhack)continue;
      if(avoid && nxt!==to && avoid.has(nxt))continue;
      if(r.nodes.includes(nxt))continue;
      const len=r.len+edge.len,road=r.road+edge.road,gap=r.gap+edge.gap;
      const bush=r.bush+edge.bushwhack,bushCount=r.bushCount+edge.bushCount;
      const rem=distTarget.get(nxt);
      if(rem==null || len+rem>maxLen+.01 || road>opt.road || gap>.022)continue;
      if(bush>maxBushTotal || bushCount>maxBushCount)continue;
      q.push({nodes:r.nodes.concat(nxt),walk:r.walk.concat(link),len,road,gap,bush,bushCount,firstEdge:r.firstEdge});
    }
  }
  return {results,limited:buckets.some(b=>b.length>0)};
}

function reverseWalk(walk){
  return [...walk].reverse().map(l=>({to:l.rev?l.edge.pts.at(-1):l.edge.pts[0],edge:l.edge,rev:!l.rev}));
}

function search(g,opt){
  const start=closest(g.nodes,opt.start),end=opt.loop||!opt.end?null:closest(g.nodes,opt.end);
  const connect=opt.connect||0;
  const maxBushTotal=connect?Math.min(opt.max*0.45,connect*2):0;
  const maxBushCount=connect?2:0;

  if(opt.objective){
    // Find the nearest vertex to the objective that is reachable from start.
    const reachable=new Set([start]), q=[start];
    for(let i=0;i<q.length;i++)
      for(const n of q[i].links.keys())
        if(!reachable.has(n)){reachable.add(n);q.push(n)}
    let anchor=null, spurDist=Infinity;
    for(const v of reachable){
      const d=distance(v,opt.objective);
      if(d<spurDist){spurDist=d;anchor=v}
    }
    if(!anchor)throw Error('No reachable trail found near your objective.');
    const hasSpur=spurDist>=0.005;
    const objNode={x:opt.objective.x,y:opt.objective.y,id:'objective',remote:anchor.remote,virtual:true,links:new Map()};
    const spurEdge=hasSpur?{id:-1,pts:[anchor,objNode],len:spurDist,road:0,gap:0,bushwhack:0,bushCount:0,
      objSpur:spurDist,known:0,quality:0,remote:spurDist*anchor.remote,names:new Set(['Off-trail to objective'])}:null;
    const spurOut=hasSpur?{to:objNode,edge:spurEdge,rev:false}:null;
    const spurBack=hasSpur?{to:anchor,edge:spurEdge,rev:true}:null;

    const hubs=compress(g,start,end,anchor);
    const distToAnchor=distTo(hubs,anchor);
    const dStartAnchor=distToAnchor.get(start);
    if(dStartAnchor==null)throw Error('No trail connection reaches the objective. Try increasing Track & road limit or Trailless connector.');

    const seen=new Set(), out=[];
    let limited=false;

    if(opt.loop){
      const totalSpur=hasSpur?2*spurDist:0;
      if(start===anchor){
        if(!hasSpur)throw Error('Place the objective away from your start.');
        if(totalSpur>opt.max)throw Error('Objective is farther off-trail than your max mileage.');
        const base=search(g,{...opt,objective:null,min:Math.max(0.5,opt.min-totalSpur),max:opt.max-totalSpur});
        for(const r of base.out){
          const walk=[spurOut,spurBack,...r.walk];
          const m=measure(walk,true,r.repeat);
          if(m.len>=opt.min && m.len<=opt.max && m.road<=opt.road && m.gap<=35)
            out.push({walk,...m,id:out.length,edges:walk.map(l=>[l.edge.id,l.edge.len])});
        }
        return {out,limited:base.limited,origin:[start.y,start.x],anchor:[anchor.y,anchor.x],spur:spurDist};
      }
      if(2*dStartAnchor+totalSpur>opt.max)
        throw Error('Objective is too far for your max mileage (needs at least ~'+(2*dStartAnchor+totalSpur).toFixed(1)+' mi round trip).');
      const maxLeg=opt.max-totalSpur-dStartAnchor;
      const foundPaths=findDiversePaths(hubs,start,anchor,opt,distToAnchor,maxLeg,260,maxBushTotal,maxBushCount);
      limited=foundPaths.limited;
      const P=[...foundPaths.results];
      const pSeen=new Set(P.map(p=>p.walk.map(l=>l.edge.id).sort((a,b)=>a-b).join(',')));
      // Complement top diverse legs with searches that avoid their interior nodes so true loops are always discovered.
      const seeds=[];
      for(const p of P){
        if(seeds.length>=12)break;
        if(!seeds.some(s=>s.walk.at(-1).edge===p.walk.at(-1).edge && Math.abs(s.len-p.len)<3))seeds.push(p);
      }
      for(const seed of seeds){
        const avoid=new Set();
        let preDist=0, sufDist=0;
        const allowed=new Set([start,anchor]);
        for(let k=0;k<seed.walk.length;k++){
          preDist+=seed.walk[k].edge.len;
          if(preDist<=opt.stem)allowed.add(seed.nodes[k+1]);else break;
        }
        for(let k=seed.walk.length-1;k>=0;k--){
          sufDist+=seed.walk[k].edge.len;
          if(sufDist<=opt.stem)allowed.add(seed.nodes[k]);else break;
        }
        for(const n of seed.nodes)if(!allowed.has(n))avoid.add(n);
        if(!avoid.size)continue;
        const comp=findDiversePaths(hubs,start,anchor,opt,distToAnchor,Math.min(maxLeg,opt.max-totalSpur-seed.len),25,maxBushTotal,maxBushCount,avoid,2500);
        for(const p of comp.results){
          const k=p.walk.map(l=>l.edge.id).sort((a,b)=>a-b).join(',');
          if(!pSeen.has(k)){pSeen.add(k);P.push(p)}
        }
      }
      for(let i=0;i<P.length && out.length<2500;i++){
        const p1=P[i];
        for(let j=i+1;j<P.length && out.length<2500;j++){
          const p2=P[j];
          const totalLen=p1.len+p2.len+totalSpur;
          if(totalLen<opt.min || totalLen>opt.max)continue;
          if(p1.road+p2.road>opt.road || p1.gap+p2.gap>.022)continue;
          if(p1.bush+p2.bush>maxBushTotal || p1.bushCount+p2.bushCount>maxBushCount)continue;
          // Shared prefix from start and shared suffix into anchor (dead-end spur).
          let pre=0;
          while(pre<p1.walk.length && pre<p2.walk.length && p1.walk[pre].edge===p2.walk[pre].edge)pre++;
          let suf=0;
          while(suf<p1.walk.length-pre && suf<p2.walk.length-pre &&
            p1.walk[p1.walk.length-1-suf].edge===p2.walk[p2.walk.length-1-suf].edge)suf++;
          if(pre+suf>=p1.walk.length && pre+suf>=p2.walk.length)continue;
          // Middle nodes between prefix and suffix must be vertex-disjoint.
          const mid1=new Set();
          for(let k=pre+1;k<p1.nodes.length-1-suf;k++)mid1.add(p1.nodes[k]);
          let clash=false;
          for(let k=pre+1;k<p2.nodes.length-1-suf;k++)if(mid1.has(p2.nodes[k])){clash=true;break}
          if(clash)continue;
          let repeat=0;
          for(let k=0;k<pre;k++)repeat+=p1.walk[k].edge.len;
          for(let k=0;k<suf;k++)repeat+=p1.walk[p1.walk.length-1-k].edge.len;
          if(repeat>opt.stem || repeat>(suf?0.25:0.2)*totalLen)continue;
          const walk=hasSpur?[...p1.walk,spurOut,spurBack,...reverseWalk(p2.walk)]:[...p1.walk,...reverseWalk(p2.walk)];
          const key=walk.map(l=>l.edge.id).sort((a,b)=>a-b).join(',');
          if(seen.has(key))continue;
          seen.add(key);
          const m=measure(walk,true,repeat);
          if(m.road>opt.road || m.gap>35)continue;
          out.push({walk,...m,id:out.length,edges:walk.map(l=>[l.edge.id,l.edge.len])});
        }
      }
      return {out,limited,origin:[start.y,start.x],anchor:[anchor.y,anchor.x],spur:spurDist};
    }

    if(!end){
      // Thru mode ending at the objective point.
      const totalSpur=hasSpur?spurDist:0;
      if(start===anchor){
        if(!hasSpur)throw Error('Place the objective away from your start.');
        if(totalSpur>=opt.min && totalSpur<=opt.max){
          const walk=[spurOut], m=measure(walk,false,0);
          out.push({walk,...m,id:0,edges:walk.map(l=>[l.edge.id,l.edge.len])});
        }
        return {out,limited:false,origin:[start.y,start.x],anchor:[anchor.y,anchor.x],spur:spurDist};
      }
      if(dStartAnchor+totalSpur>opt.max)
        throw Error('Objective is too far for your max mileage (needs at least ~'+(dStartAnchor+totalSpur).toFixed(1)+' mi).');
      const foundPaths=findDiversePaths(hubs,start,anchor,opt,distToAnchor,opt.max-totalSpur,1500,maxBushTotal,maxBushCount);
      limited=foundPaths.limited;
      for(const p of foundPaths.results){
        if(p.len+totalSpur<opt.min)continue;
        const walk=hasSpur?p.walk.concat(spurOut):p.walk;
        const key=walk.map(l=>l.edge.id).sort((a,b)=>a-b).join(',');
        if(seen.has(key))continue;
        seen.add(key);
        const m=measure(walk,false,0);
        if(m.road>opt.road || m.gap>35)continue;
        out.push({walk,...m,id:out.length,edges:walk.map(l=>[l.edge.id,l.edge.len])});
      }
      return {out,limited,origin:[start.y,start.x],anchor:[anchor.y,anchor.x],spur:spurDist};
    }

    // Thru mode with BOTH Objective (via) and Pickup (end).
    if(start===end)throw Error('Choose two different endpoints.');
    const totalSpur=hasSpur?2*spurDist:0;
    const distToEnd=distTo(hubs,end);
    const dAnchorEnd=distToEnd.get(anchor);
    if(dAnchorEnd==null)throw Error('No trail connection links the objective to your pickup. Try increasing Track & road limit or Trailless connector.');
    if(dStartAnchor+dAnchorEnd+totalSpur>opt.max)
      throw Error('Start → objective → pickup needs at least ~'+(dStartAnchor+dAnchorEnd+totalSpur).toFixed(1)+' mi.');
    const p1Res=start===anchor?{results:[{nodes:[start],walk:[],len:0,road:0,gap:0,bush:0,bushCount:0}],limited:false}:
      findDiversePaths(hubs,start,anchor,opt,distToAnchor,opt.max-totalSpur-dAnchorEnd,240,maxBushTotal,maxBushCount);
    const p2Res=anchor===end?{results:[{nodes:[end],walk:[],len:0,road:0,gap:0,bush:0,bushCount:0}],limited:false}:
      findDiversePaths(hubs,anchor,end,opt,distToEnd,opt.max-totalSpur-dStartAnchor,240,maxBushTotal,maxBushCount);
    limited=p1Res.limited || p2Res.limited;
    const maxThruSpur=Math.max(opt.stem||0,2.5);
    for(const p1 of p1Res.results){
      if(out.length>=2500)break;
      for(const p2 of p2Res.results){
        if(out.length>=2500)break;
        const totalLen=p1.len+p2.len+totalSpur;
        if(totalLen<opt.min || totalLen>opt.max)continue;
        if(p1.road+p2.road>opt.road || p1.gap+p2.gap>.022)continue;
        if(p1.bush+p2.bush>maxBushTotal || p1.bushCount+p2.bushCount>maxBushCount)continue;
        let suf=0;
        while(suf<p1.walk.length && suf<p2.walk.length &&
          p1.walk[p1.walk.length-1-suf].edge===p2.walk[suf].edge)suf++;
        const used=new Set();
        for(let k=0;k<p1.nodes.length-1-suf;k++)used.add(p1.nodes[k]);
        let clash=false;
        for(let k=suf+1;k<p2.nodes.length;k++)if(used.has(p2.nodes[k])){clash=true;break}
        if(clash)continue;
        let repeat=0;
        for(let k=0;k<suf;k++)repeat+=p2.walk[k].edge.len;
        if(repeat>maxThruSpur || repeat>0.25*totalLen)continue;
        const walk=hasSpur?[...p1.walk,spurOut,spurBack,...p2.walk]:[...p1.walk,...p2.walk];
        const key=walk.map(l=>l.edge.id).sort((a,b)=>a-b).join(',');
        if(seen.has(key))continue;
        seen.add(key);
        const m=measure(walk,false,repeat);
        if(m.road>opt.road || m.gap>35)continue;
        out.push({walk,...m,id:out.length,edges:walk.map(l=>[l.edge.id,l.edge.len])});
      }
    }
    return {out,limited,origin:[start.y,start.x],anchor:[anchor.y,anchor.x],spur:spurDist};
  }

  // Standard search without an objective pin.
  if(start===end)throw Error('Choose two different endpoints.');
  const hubs=compress(g,start,end,null);
  const distToEnd=end?distTo(hubs,end):null;
  const seen=new Set(),out=[];
  const trailStack=[{nodes:[start],walk:[],len:0,road:0,gap:0,bush:0,bushCount:0}];
  const bushStack=[];
  // Try directions toward a requested endpoint early; otherwise prefer trail links before bushwhack detours.
  for(const links of hubs.values()){
    if(end)links.sort((a,b)=>((distToEnd.get(b.to)??1e9)+b.edge.len)-((distToEnd.get(a.to)??1e9)+a.edge.len));
    else if(connect>0)links.sort((a,b)=>(b.edge.bushCount-a.edge.bushCount));
  }
  let steps=0;
  while((trailStack.length || bushStack.length) && steps++<85000 && out.length<2500){
    const useBush=bushStack.length && (!trailStack.length || steps%2===1);
    const active=useBush?bushStack:trailStack;
    const r=steps%64===0?active.shift():active.pop(),here=r.nodes.at(-1);
    for(const link of hubs.get(here)){
      const {edge,to}=link;
      if(r.walk.at(-1)?.edge===edge)continue;
      if(r.walk.at(-1)?.edge.bushwhack && edge.bushwhack)continue;
      const len=r.len+edge.len,road=r.road+edge.road,gap=r.gap+edge.gap;
      const bush=r.bush+edge.bushwhack,bushCount=r.bushCount+edge.bushCount;
      if(len>opt.max || road>opt.road || gap>.022 || bush>maxBushTotal || bushCount>maxBushCount)continue;
      const at=r.nodes.indexOf(to);
      let walk=r.walk.concat(link),repeat=0;
      if(at>=0){
        if(!opt.loop)continue;
        const stem=walk.slice(0,at);
        repeat=stem.reduce((t,l)=>t+l.edge.len,0);
        const stemBush=stem.reduce((t,l)=>t+l.edge.bushwhack,0);
        const stemBushCount=stem.reduce((t,l)=>t+l.edge.bushCount,0);
        if(repeat>opt.stem || repeat>.2*(len+repeat) || len+repeat>opt.max)continue;
        if(bush+stemBush>maxBushTotal || bushCount+stemBushCount>maxBushCount)continue;
        walk=walk.concat(reverseWalk(stem));
      }else{
        const rem=end?(distToEnd.get(to)??1e9):(opt.loop?distance(to,start):0);
        if(to!==end && walk.length<150 && len+rem<=opt.max+.01){
          const nextState={nodes:r.nodes.concat(to),walk,len,road,gap,bush,bushCount};
          (bushCount>0?bushStack:trailStack).push(nextState);
        }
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
  return {out,limited:!!(trailStack.length || bushStack.length),origin:[start.y,start.x]};
}

if(typeof module!=='undefined')module.exports={makeGraph,search,points,geometry,unpack};
else onmessage=async ({data:m})=>{
  try{
    if(m.type==='load'){
      graph=null;layers=await unpack(m.file,m.box);
      graph=makeGraph(layers,m.agency,m.road>0,m.gaps,m.box,m.connect||0);
      found=[];
      postMessage({type:'loaded',display:graph.display});
    }else if(m.type==='rebuild'){
      if(!layers.length || !graph)throw Error('Load an area with trails first.');
      graph=makeGraph(layers,m.agency,m.road>0,m.gaps,graph.box,m.connect||0);
      found=[];
      postMessage({type:'loaded',display:graph.display});
    }else if(m.type==='search'){
      if(!graph)throw Error('Load an area with trails first.');
      const result=search(graph,m);
      found=result.out;
      postMessage({type:'results',limited:result.limited,origin:result.origin,
                   anchor:result.anchor,spur:result.spur,
                   routes:found.map(({walk,...rest})=>rest)});
    }else{
      const {walk}=found[m.id];
      postMessage({type:'line',id:m.id,...geometry(walk),
        names:[...new Set(walk.flatMap(l=>[...l.edge.names]))]});
    }
  }catch(e){postMessage({type:'error',message:e.message})}
};
