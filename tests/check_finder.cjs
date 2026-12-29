// Node 22+. Set LONGSHANK_ATLAS to check a full build in addition to the demo.
const assert = require('node:assert/strict');
const {openAsBlob} = require('node:fs');
const {join} = require('node:path');
const {makeGraph,search,geometry,points,unpack,dropCity} = require('../finder-worker.js');

async function check(){
  const box=[-106.935,36.01,-106.70,36.235];
  const demo=await openAsBlob(join(__dirname,'../finder-demo.lsdb'));
  const data=await unpack(demo,box);
  const graph=makeGraph(data,false,false,false,box);
  const settings={start:{x:-106.84677,y:36.02782},loop:true,min:10,max:45,road:0,stem:2.5};
  const loops=search(graph,settings).out;
  assert(loops.length);
  for(const l of loops){
    const path=points(l.walk);
    assert.equal(path[0],path.at(-1));
    assert(l.len>=10 && l.len<=45 && l.repeat<=2.5 && !l.gap && !l.road);
    assert(l.remote>=0 && l.remote<=5.001 && l.known>=0 && l.known<=1.001);
  }
  for(const l of loops)assert(l.shape>=0 && l.shape<=1);
  const thru=search(graph,{...settings,loop:false}).out;
  console.log('San Pedro',loops.length,'loops,',thru.length,'thrus');
  assert(thru.length);
  for(const t of thru){
    const path=points(t.walk);
    assert.equal(new Set(path).size,path.length);
    assert(t.sep>=1 && path.at(-1).remote<=.12);
  }
  const v=(id,x,y=36.11)=>({id,x,y,remote:1});
  const a=v(1,-106.85),b=v(2,-106.84),c=v(3,-106.83992),d=v(4,-106.83);
  const line=(path,kind='trail',blocked=false)=>({path,kind,blocked,q:0});
  const run=(rows,gaps=false,road=0)=>search(makeGraph(rows,false,road>0,gaps,box),
    {...settings,loop:false,start:a,end:d,min:1,road}).out;
  const broken=[line([a,b]),line([c,d])];
  assert(!run(broken).length);
  const repaired=run(broken,true)[0];
  assert(repaired.gap>0 && repaired.gap<12);
  assert.deepEqual(geometry(repaired.walk).parts.map(x=>x.length),[2,2]);
  // A 6 x 6 mile grid: the search should find a nearly square loop.
  const grid=[],at=(i,j)=>v(1000+i*20+j,-106.9+i*.0179,36.02+j*.01447);
  for(let i=0;i<7;i++)for(let j=0;j<7;j++){if(i<6)grid.push(line([at(i,j),at(i+1,j)]));if(j<6)grid.push(line([at(i,j),at(i,j+1)]))}
  const square=search(makeGraph(grid,false,false,false,box),{...settings,start:at(0,0),min:10,max:20}).out;
  assert(Math.max(...square.map(l=>l.shape))>.7);
  // City filter: dense unnamed sidewalks go, a named dirt trail stays.
  const way=(name,surface,i)=>['trail',name,0,surface,'',0,i,[-106650000+i*100,35080000,i+1,1,500,500,i+99,0]];
  const town=[...Array(30).keys()].map(i=>way('','concrete',i)).concat([way('Bosque Trail','dirt',40)]);
  assert.deepEqual(dropCity(town).map(r=>r[1]),['Bosque Trail']);
  assert.equal(dropCity(town.slice(0,10)).length,10);
  const road=[line([a,b]),line([b,d],'track')];
  assert.throws(()=>run(road),/eligible trail/);
  assert(!run(road,false,.1).length);
  assert(run(road,false,1)[0].road>.5);
  assert.equal(run(road,false,1)[0].known,0);
  assert.throws(()=>run([line([a,d],'trail',true)]),/eligible trail/);
  assert(!run([line([a,b]),line([v(7,b.x),d])]).length);
  if(process.env.LONGSHANK_ATLAS){
    const file=await openAsBlob(process.env.LONGSHANK_ATLAS);
    for(const [name,x,y] of [['Pecos',-105.73,35.86],['Jemez',-106.57,35.85],
        ['Rim',-111.30,34.39],['San Juans',-106.85,37.53],['Uintas',-110.38,40.76]]){
      const area=[x-.19,y-.18,x+.19,y+.18];
      const rows=await unpack(file,area);
      const kinds=new Set(rows.map(r=>r.kind));
      console.log(name,rows.length,[...kinds].join(' '));
      for(const k of ['trail','fstrail','fsroad'])assert(kinds.has(k));
      for(const agency of [false,true]){
        const g=makeGraph(rows,agency,false,false,area);
        assert(g.nodes.size>1);
      }
    }
  }
  console.log('Finder checks passed.');
}
check().catch(e=>{console.error(e);process.exitCode=1});
