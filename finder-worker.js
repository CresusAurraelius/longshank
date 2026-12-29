// Network and bounded simple-path search. All distances in miles.
'use strict';
let layers = [], graph, found = [], cosLat;
const distance = (a,b) => Math.hypot((a.x-b.x)*cosLat,a.y-b.y)*69.09;
const vehicle = k => k !== 'trail' && k !== 'fstrail';

const PAVED=/asphalt|concrete|paved|paving|bricks|metal|wood|tiles/;
const MAX_SPAN=8, MAX_RAW=5e6, MAX_POINTS=1.1e6;
// Dense blocks of short paths beside streets are sidewalks and park walks.
// Inside them keep only named, unpaved trails.
function dropCity(data){
  const cells=new Map(),where=new Map();
  for(const row of data){
    if(row[0]!=='trail')continue;
    const c=row[7];
    let x=c[0],y=c[1],near=0;
    for(let n=4;n<c.length>>1;n+=4){x+=c[n];y+=c[n+1]}
    for(let n=3;n<c.length;n+=4)near+=c[n];
    const key=Math.floor(x/1e4)+','+Math.floor(y/1e4);
    const cell=cells.get(key)||{ways:0,near:0};
    cell.ways++;cell.near+=near/(c.length/4)/50;
    cells.set(key,cell);where.set(row,cell);
  }
  return data.filter(row=>{
    const cell=where.get(row);
    if(!cell || cell.ways<15 || cell.near/cell.ways>.08)return true;
    return row[1] && !(PAVED.test(row[3]) && !/^un/.test(row[3]));
  });
}

// Drop bends under ~8 m on wide maps. Junctions stay, and p.along keeps true mileage.
function thin(path,shared){
  const keep=new Uint8Array(path.length),tol=.005;
  const split=(a,b)=>{
    const todo=[[a,b]];
    while(todo.length){
      const [i,j]=todo.pop();
      if(j-i<2)continue;
      const p=path[i],q=path[j],dx=(q.x-p.x)*cosLat,dy=q.y-p.y,l2=dx*dx+dy*dy;
      let far=0,k=-1;
      for(let n=i+1;n<j;n++){
        const x=(path[n].x-p.x)*cosLat,y=path[n].y-p.y;
        const t=l2?Math.max(0,Math.min(1,(x*dx+y*dy)/l2)):0;
        const d=Math.hypot(x-t*dx,y-t*dy)*69.09;
        if(d>far){far=d;k=n}
      }
      // Pins snap to vertices, so never leave a long bare segment.
      if(far<=tol && q.along-p.along>.25)k=(i+j)>>1;
      else if(far<=tol)continue;
      keep[k]=1;todo.push([i,k],[k,j]);
    }
  };
  let last=0;keep[0]=keep[path.length-1]=1;
  for(let i=1;i<path.length;i++)if(i===path.length-1 || shared.has(path[i].id)){keep[i]=1;split(last,i);last=i}
  return path.filter((_,i)=>keep[i]);
}

async function unpack(file, box, {agency=null,roads=true,city=false,progress}={}) {
  const [west,south,east,north]=box;
  if (east-west>MAX_SPAN || north-south>MAX_SPAN) throw Error('Zoom in a little. One load covers up to '+MAX_SPAN+'° (about 400 to 550 miles) per side.');
  const header=new DataView(await file.slice(0,8).arrayBuffer());
  const offset=8+header.getUint32(4,true);
  if(header.getUint32(0)!==0x4c533031 || offset>1e6) throw Error('Choose a Longshank .lsdb file.');
  const info=JSON.parse(await file.slice(8,offset).text());
  const wide=Math.max(east-west,north-south)>1.25;
  cosLat=Math.cos((south+north)*Math.PI/360);
  const tooMany=()=>Error('Too many lines here. Zoom in'+(city?'':', tick Skip city paths')+(roads&&wide?' or set the track & road limit to 0':'')+', then load again.');
  const want=Object.entries(info.tiles).filter(([tile])=>{
    const [i,j]=tile.split(',').map(Number);
    return !(i/5>east+.06 || (i+1)/5<west-.06 || j/5>north+.06 || (j+1)/5<south-.06);
  });
  const raw=[],ids=[];
  let size=0,done=0;
  async function read([,[start,len]]){
    const blob=file.slice(offset+start,offset+start+len);
    let data=await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).json();
    data=data.filter(([kind])=>{
      if(agency===null)return true;
      if(kind==='fstrail')return true;  // Also supplies tread evidence to OSM trails.
      return kind.startsWith('fs')===agency && (!vehicle(kind) || roads || !wide);
    });
    if(city)data=dropCity(data);
    for(const row of data){raw.push(row);size+=row[7].length/4}
    if(size>MAX_RAW)throw tooMany();
    if(++done%40===0)progress?.(done,want.length);
  }
  for(let i=0;i<want.length;i+=6)await Promise.all(want.slice(i,i+6).map(read));
  // Forest Service vertices have no ID. Use a negative number unique to the coordinate.
  const key=(x,y,id)=>id || x*67108864-y;
  const shared=new Set();
  if(wide){
    const all=new Float64Array(size);
    let k=0;
    for(const r of raw){
      const c=r[7];let x=0,y=0;
      for(let n=0;n<c.length;n+=4){x+=c[n];y+=c[n+1];all[k++]=key(x,y,c[n+2])}
    }
    all.sort();
    for(let i=1;i<k;i++)if(all[i]===all[i-1])shared.add(all[i]);
  }
  const rows=[];
  let points=0;
  while(raw.length){
    const [kind,name,q,surface,access,blocked,id,coords]=raw.pop();
    let x=0,y=0,path=[];
    const finish=()=>{
      if(path.length>1){
        const slim=wide?thin(path,shared):path;
        rows.push({kind,name,q,surface,access,blocked,id,path:slim});
        points+=slim.length;
      }
      path=[];
    };
    for(let n=0;n<coords.length;n+=4){
      x+=coords[n]; y+=coords[n+1];
      const lon=x/1e6,lat=y/1e6;
      if(lon<west || lon>east || lat<south || lat>north){finish();continue}
      const p={x:lon,y:lat,id:key(x,y,coords[n+2]),remote:coords[n+3]/50,along:0};
      if(path.length)p.along=path.at(-1).along+distance(path.at(-1),p);
      path.push(p);
    }
    finish();
    if(points>MAX_POINTS)throw tooMany();
  }
  if(!rows.length) throw Error('No lines here. Check the database coverage and map position.');
  return rows;
}

function makeGraph(rows,agency,roads,gaps,box){
  const nodes=new Map();
  function vertex(p){
    if(!nodes.has(p.id)) nodes.set(p.id,{...p,links:new Map()});
    return nodes.get(p.id);
  }
  function connect(a,b,row,len){
    if(a===b || a.links.has(b))return;
    const link={row,len};
    a.links.set(b,link);
    b.links.set(a,link);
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
    let last,m=0;
    for(const p of path){
      const v=vertex(p);
      if(!road && !q && !agency && v.nearQ==null)v.nearQ=quality(p);
      if(last)connect(last,v,row,p.along==null?distance(last,v):p.along-m);
      last=v;m=p.along;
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
      if(near)connect(p,near,{kind:'gap',name:'Check inferred link',q:0},distance(p,near));
    }
  }
  return {nodes,display,box};
}

// snap grows with the map scale, so a click works when zoomed out.
function closest(nodes,p,snap=.25){
  const near=[];
  for(const v of nodes.values())if(v.links.size){
    const d=distance(v,p);
    if(d<snap)near.push([d,v]);
  }
  if(!near.length)throw Error('Place your pin on an eligible trail inside the loaded area.');
  near.sort((a,b)=>a[0]-b[0]);
  if(snap<=.25)return near[0][1];
  // On wide maps skip stray fragments when a real network is also within reach.
  const tried=new Set();
  for(const [,v] of near){
    if(tried.has(v))continue;
    const group=new Set([v]),todo=[v];
    while(todo.length && group.size<1500)for(const w of todo.pop().links.keys())if(!group.has(w)){group.add(w);todo.push(w)}
    if(group.size>=1500)return v;
    for(const w of group)tried.add(w);
  }
  return near[0][1];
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
    if(v===start || v===finish || links.length!==2 || links[0].row.kind!==links[1].row.kind){
      const inside=Math.min(v.x-w,e-v.x,v.y-s,n-v.y)>.002;
      v.pickup=inside && v.remote<=.12 && (links.length===1 || links.some(l=>vehicle(l.row.kind)));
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
      const {row,len:d}=u.links.get(v);
      edge.pts.push(v);edge.len+=d;
      edge.names.add(row.name || row.kind);
      edge.remote+=d*(u.remote+v.remote)/2;
      if(row.kind==='gap')edge.gap+=Math.max(d,1e-9);
      else if(vehicle(row.kind))edge.road+=d;
      else{
        const q=tread(row,u,v);
        if(q){edge.known+=d;edge.quality+=d*(q-2)}
      }
      if(hubs.has(v)){done.add(v.id+':'+u.id);break}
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
      quality[k].push(tread(a.links.get(b).row,a,b));
      const d=(a.remote+b.remote)/2;
      remote[k].push(d<.5?1:d<1?2:d<2?3:4);
    }
  }
  return {parts,gaps,quality,remote};
}

function measure(walk,loop,repeat){
  const sum=k=>walk.reduce((t,x)=>t+x.edge[k],0);
  const len=sum('len'),pts=points(walk),start=pts[0],end=pts.at(-1);
  const step=Math.max(.1,Math.min(.4,len/800));
  let area=0,reach=0,close=0,along=0,last=-1;
  const cells=new Map();
  for(let i=0;i<pts.length;i++){
    const p=pts[i],q=pts[i-1]||p;
    area+=((p.x-start.x)*(q.y-start.y)-(q.x-start.x)*(p.y-start.y));
    reach=Math.max(reach,distance(p,start));
    along+=distance(p,q);
    if(along-last<step)continue;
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
  const size=loop?Math.abs(area)*cosLat*69.09**2/2:0,sep=distance(start,end);
  // 1 is a perfect circle, or a straight line for a thru. Zigzags and figure eights approach 0.
  const shape=loop?Math.min(1,4*Math.PI*size/len**2):Math.min(1,sep/len);
  return {len,reach,sep,area:size,shape,
    repeat,close,remote:sum('remote')/len,quality:sum('quality')/len,known:sum('known')/len,
    gap:sum('gap')*1609.344,road:sum('road'),end:[end.y,end.x]};
}

// Shortest paths over junctions. extra(edge) >= 1 discourages roads, reuse or leaving a corridor.
function router(hubs){
  const nodes=[...hubs.keys()];
  nodes.forEach((v,i)=>v.i=i);
  const cost=new Float64Array(nodes.length),via=Array(nodes.length),seen=new Int32Array(nodes.length);
  let pass=0;
  function run(from,to,extra,limit=Infinity){
    const heap=[],keys=[];pass++;
    const put=(k,v)=>{
      let i=heap.length;
      while(i){const p=(i-1)>>1;if(keys[p]<=k)break;heap[i]=heap[p];keys[i]=keys[p];i=p}
      heap[i]=v;keys[i]=k;
    };
    const take=()=>{
      const top=heap[0],v=heap.pop(),k=keys.pop();
      if(heap.length){
        let i=0;
        while(true){
          let c=2*i+1;
          if(c>=heap.length)break;
          if(c+1<heap.length && keys[c+1]<keys[c])c++;
          if(keys[c]>=k)break;
          heap[i]=heap[c];keys[i]=keys[c];i=c;
        }
        heap[i]=v;keys[i]=k;
      }
      return top;
    };
    const guess=v=>to?distance(v,to)*.98:0,closed=new Set();
    cost[from.i]=0;via[from.i]=null;seen[from.i]=pass;put(guess(from),from);
    while(heap.length){
      const v=take();
      if(v===to)return trace(v);
      if(closed.has(v))continue;
      closed.add(v);
      for(const link of hubs.get(v)){
        const w=link.to,c=cost[v.i]+link.edge.len*extra(link.edge);
        if(c>limit || (seen[w.i]===pass && cost[w.i]<=c))continue;
        seen[w.i]=pass;cost[w.i]=c;via[w.i]={from:v,link};put(c+guess(w),w);
      }
    }
    return null;
  }
  function trace(v){
    const walk=[];
    for(let s=via[v.i];s;s=via[s.from.i])walk.push(s.link);
    return walk.reverse();
  }
  return {nodes,run,trace,reached:v=>seen[v.i]===pass};
}

// Junctions connected to the start that aren't on a dead-end branch.
function core(hubs,start){
  const all=new Set([start]),todo=[start],degree=new Map();
  while(todo.length)for(const {to} of hubs.get(todo.pop()))if(!all.has(to)){all.add(to);todo.push(to)}
  for(const v of all){degree.set(v,hubs.get(v).length);if(degree.get(v)<2)todo.push(v)}
  while(todo.length){
    const v=todo.pop();
    if(!all.delete(v))continue;
    for(const {to} of hubs.get(v))if(all.has(to)){
      degree.set(to,degree.get(to)-1);
      if(degree.get(to)<2)todo.push(to);
    }
  }
  return [...all];
}

function search(g,opt){
  const start=closest(g.nodes,opt.start,opt.snap),end=opt.loop||!opt.end?null:closest(g.nodes,opt.end,opt.snap);
  if(start===end)throw Error('Choose two different endpoints.');
  const hubs=compress(g,start,end);
  const seen=new Set(),out=[];
  const total=(walk,k)=>walk.reduce((t,l)=>t+l.edge[k],0);
  // Check a finished walk against every limit. at = links in a loop's shared approach.
  function add(walk,at=0){
    const len=total(walk,'len'),repeat=total(walk.slice(0,at),'len');
    if(len+repeat>opt.max || len+repeat<opt.min || total(walk,'road')>opt.road || total(walk,'gap')>.022)return;
    if(repeat>opt.stem || repeat>.2*(len+repeat))return;
    if(at)walk=walk.concat(walk.slice(0,at).reverse().map(l=>({...l,rev:!l.rev})));
    const key=walk.map(l=>l.edge.id).sort((a,b)=>a-b).join(',');
    if(seen.has(key))return;
    seen.add(key);
    const m=measure(walk,opt.loop,repeat);
    if(m.road>opt.road || m.gap>35)return;
    out.push({walk,...m,id:out.length,edges:walk.map(l=>[l.edge.id,l.edge.len])});
  }
  // Follow a walk, cutting out each cycle as it closes. Each cycle is itself a possible loop.
  function untangle(walk){
    let path=[],longest=0;
    const at=new Map([[start,0]]);
    for(const link of walk){
      path.push(link);
      const i=at.get(link.to);
      if(i===undefined){at.set(link.to,path.length);continue}
      const cycle=path.slice(i);
      if(opt.loop && !(cycle.length===2 && cycle[0].edge===cycle[1].edge)){
        longest=Math.max(longest,total(path,'len')+total(path.slice(0,i),'len'));
        add(path.slice(),i);
      }
      for(const l of cycle)if(l.to!==link.to)at.delete(l.to);
      path=path.slice(0,i);
    }
    if(!opt.loop && path.length)add(path);
    return longest;
  }
  const net=router(hubs),clock=Date.now(),late=ms=>Date.now()-clock>ms;
  const dear=e=>1+1.5*e.road/e.len+(e.gap?5:0);
  let limited=false;
  if(opt.loop)rounds();else thrus();

  // Lay circles of several sizes through the start, then follow trails near them.
  function rounds(){
    const ring=core(hubs,start);
    if(ring.length<2)return;
    const sizes=[.93,.8,.65,.5,.35,.22].map(f=>f*opt.max).filter(t=>t>=opt.min);
    if(!sizes.length)sizes.push((opt.min+opt.max)/2);
    const hours=[0,6,3,9,1,7,4,10,2,8,5,11],turns=hours.concat(hours.map(t=>t+.5));
    for(const turn of turns)for(const want of sizes){
      let r=want/(2*Math.PI*1.35);
      for(let tries=0;tries<3;tries++){
        if(late(9000)){limited=true;return}
        const a=turn*Math.PI/6,cx=start.x+Math.cos(a)*r/69.09/cosLat,cy=start.y+Math.sin(a)*r/69.09;
        const mid={x:cx,y:cy},stops=[];
        for(let k=1;k<6;k++){
          const b=a+Math.PI+k*Math.PI/3,p={x:cx+Math.cos(b)*r/69.09/cosLat,y:cy+Math.sin(b)*r/69.09};
          let best=null,d=r*.6;
          for(const v of ring){const m=distance(v,p);if(m<d){d=m;best=v}}
          if(best && best!==stops.at(-1) && best!==start)stops.push(best);
        }
        if(stops.length<2)break;
        const used=new Set();
        const extra=e=>dear(e)*(used.has(e)?6:1)*(1+Math.min(2,Math.abs(distance(e.pts[e.pts.length>>1],mid)/r-1)));
        const walk=[];
        let here=start;
        for(const stop of [...stops,start]){
          const leg=net.run(here,stop,extra);
          if(!leg)break;
          for(const l of leg){used.add(l.edge);walk.push(l)}
          here=stop;
        }
        const got=here===start?untangle(walk):0;
        if(!got)break;
        const ratio=want/got;
        if(ratio>.93 && ratio<1.08)break;
        r*=Math.max(.5,Math.min(1.6,ratio));
      }
    }
  }
  function thrus(){
    if(!end){
      // One pass reaches every pickup. Keep an even spread of directions and lengths.
      net.run(start,null,dear,opt.max*2.5);
      const bins=new Map();
      for(const v of net.nodes){
        if(!v.pickup || v===start || !net.reached(v) || distance(v,start)<1)continue;
        const walk=net.trace(v),len=total(walk,'len');
        if(len<opt.min || len>opt.max || total(walk,'road')>opt.road)continue;
        const key=Math.floor(Math.atan2(v.y-start.y,v.x-start.x)*8)+','+Math.floor(20*len/opt.max);
        if(!bins.has(key))bins.set(key,[]);
        if(bins.get(key).length<3)bins.get(key).push(walk);
      }
      for(const list of bins.values())list.forEach(untangle);
      return;
    }
    const used=new Map(),extra=e=>dear(e)*(1+(used.get(e)||0));
    const go=(a,b)=>{const leg=net.run(a,b,extra);leg?.forEach(l=>used.set(l.edge,(used.get(l.edge)||0)+.6));return leg};
    for(let i=0;i<8;i++){
      const direct=go(start,end);
      if(!direct)return;
      untangle(direct);
    }
    used.clear();
    // Detour through other junctions when the direct line is shorter than requested.
    const options=core(hubs,start).filter(v=>distance(start,v)+distance(v,end)<opt.max);
    for(let i=0;i<120 && options.length && !late(9000);i++){
      const v=options[Math.floor((i*.618034%1)*options.length)];
      if(v===start || v===end)continue;
      used.clear();
      const first=go(start,v),second=first&&go(v,end);
      if(second)untangle(first.concat(second));
    }
  }

  // Then branch exhaustively for shorter and less regular trips.
  // Try directions toward a requested endpoint early. Periodically pick
  // an older fork to explore several corridors before hitting the budget.
  if(end)for(const links of hubs.values())
    links.sort((a,b)=>distance(b.to,end)-distance(a.to,end));
  const stack=[{nodes:[start],walk:[],len:0,road:0,gap:0}],from=Date.now();
  let steps=0;
  while(stack.length && steps++<85000 && out.length<2500 && (steps%256 || Date.now()-from<9000)){
    const r=steps%64===0?stack.shift():stack.pop(),here=r.nodes.at(-1);
    for(const link of hubs.get(here)){
      const {edge,to}=link;
      if(r.walk.at(-1)?.edge===edge)continue;
      const len=r.len+edge.len,road=r.road+edge.road,gap=r.gap+edge.gap;
      if(len>opt.max || road>opt.road || gap>.022)continue;
      const at=r.nodes.indexOf(to),walk=r.walk.concat(link);
      if(at>=0){
        if(opt.loop)add(walk,at);
        continue;
      }
      if(to!==end && walk.length<150 && len+distance(to,opt.loop?start:end||to)<=opt.max+.01)
        stack.push({nodes:r.nodes.concat(to),walk,len,road,gap});
      if(opt.loop || (end?to!==end:!to.pickup || distance(start,to)<1))continue;
      add(walk);
    }
  }
  return {out,limited:limited || !!stack.length,origin:[start.y,start.x]};
}

if(typeof module!=='undefined')module.exports={makeGraph,search,points,geometry,unpack,dropCity};
else onmessage=async ({data:m})=>{
  try{
    if(m.type==='load'){
      graph=null;layers=[];layers=await unpack(m.file,m.box,{agency:m.agency,roads:m.road>0,city:m.city,
        progress:(done,all)=>postMessage({type:'progress',text:'Reading map tiles: '+done+' of '+all+'…'})});
      graph=makeGraph(layers,m.agency,m.road>0,m.gaps,m.box);layers=[];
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
