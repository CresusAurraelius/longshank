// UI for the Route Finder tab. Local files are sliced in the worker, never uploaded.
const Finder=(()=>{
  const $=key=>document.getElementById('f-'+key), num=key=>Number($(key).value);
  let map,network,marks,route,worker,file,box,profile,loaded=false;
  let start,end,objective,loop=true,mode='start',routes=[],selected,current,baseMessage='',pending=false;
  const colors={trail:'#06796e',fstrail:'#06796e',track:'#b56814',forest:'#365aae',fsroad:'#365aae'};
  const status=msg=>$('status').textContent=msg;
  const mi=x=>x.toFixed(1)+' mi';
  const pin=p=>[p.y,p.x];
  const pt=p=>({x:p.lng,y:p.lat});
  const xy=p=>p.map(x=>x.toFixed(4)).join(', ');

  function showEmpty(msg='Click Find routes to see suggestions here.'){
    $('count').textContent='';
    const p=document.createElement('p');
    p.className='f-empty';p.textContent=msg;
    $('list').replaceChildren(p);
  }
  function reset(msg){
    current=selected=null;routes=[];
    $('paint').hidden=$('result').hidden=true;
    route.clearLayers();
    showEmpty(msg);
  }
  function pressed(id,on){$(id).setAttribute('aria-pressed',on)}
  function action(id){
    mode=id;
    for(const k of ['start','obj','end','inspect'])pressed(k,id===k);
    map.getContainer().style.cursor=id==='inspect'?'':'crosshair';
    const hints={
      inspect:'Click a mapped line to inspect its source.',
      start:'Click near a trail to set your start.',
      obj:'Click anywhere on the map (on or off trail) to set your objective.',
      end:'Click near a trail to set your pickup.'
    };
    status(hints[id]);
  }
  function marker(where,color,label,layer=marks,radius=7){
    L.circleMarker(where,{color:'white',weight:2,fillColor:color,fillOpacity:1,radius})
      .bindTooltip(label).addTo(layer);
  }
  function pins(){
    marks.clearLayers();
    if(start)marker(pin(start),'#122f27','Start');
    if(objective)marker(pin(objective),'#0077b6','Objective',marks,8);
    if(!loop && end)marker(pin(end),'#cc5720','Pickup');
    $('clear-obj').hidden=!objective;
  }
  function busy(on){
    pending=on;
    for(const k of ['load','search','file','source','place','go','gap','city','thru','loop','auto','clear-obj','road','connect','min','max','min-range','max-range','stem'])
      $(k).disabled=on;
  }
  function setPoint(p){
    if(pending || mode==='inspect')return;
    reset();
    if(mode==='start')start=pt(p);
    else if(mode==='obj')objective=pt(p);
    else end=pt(p);
    pins();
    if(mode==='obj'){
      const extra=loop?'Route will straight-line from the nearest trail and continue on a loop.':
        (end?'Route will visit the objective and continue to Pickup.':'Route will end at this objective (or add a Pickup to continue past it).');
      status('Objective at '+xy(pin(objective))+'. '+extra+' Select Find routes.');
    }else{
      status((mode==='start'?'Start':'Pickup')+' at '+xy(pin(mode==='start'?start:end))+'. Select Find routes.');
    }
  }
  function showNetwork(rows){
    network.clearLayers();
    // Thousands of clickable lines freeze the map. Merge them on wide views.
    if(rows.length>12000){
      const groups=new Map();
      for(const [kind,,blocked,,,,path] of rows){
        const key=(blocked?'#878787':colors[kind])+(kind!=='trail'&&kind!=='fstrail'?'|road':'');
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(path);
      }
      for(const [key,paths] of groups){
        const [color,road]=key.split('|');
        L.polyline(paths,{color,weight:road?1:2,opacity:color==='#878787'?.35:.8,interactive:false}).addTo(network);
      }
      status(rows.length.toLocaleString()+' mapped pieces. '+(start?'Select Find routes.':'Click near a trail to set your start.')+' Zoom in and load again to inspect single lines.');
      return;
    }
    for(const [kind,name,blocked,q,surface,access,path] of rows){
      const road=kind!=='trail'&&kind!=='fstrail';
      const line=L.polyline(path,{color:blocked?'#878787':colors[kind],weight:road?2:3,
        opacity:blocked?.45:.85,dashArray:road?'5 4':null,bubblingMouseEvents:false});
      line.on('click',e=>{
        if(mode!=='inspect')return setPoint(e.latlng);
        const text=document.createElement('div');
        text.textContent=[name||'Unnamed',kind,{1:'Primitive or rough',2:'Intermediate',3:'Stronger evidence'}[q]||
          'No direct tread rating',surface,access,blocked?'Excluded from search':''].filter(Boolean).join(' · ');
        L.popup().setLatLng(e.latlng).setContent(text).openOn(map);
      }).addTo(network);
    }
    status(rows.length.toLocaleString()+' mapped pieces. '+(start?'Select Find routes.':'Click near a trail to set your start.'));
  }
  const isDemoView=()=>$('place').value.startsWith('36.11') && map.getZoom()===11 && Math.abs(map.getCenter().lng+106.807)<.01 && Math.abs(map.getCenter().lat-36.11)<.01;
  function attachWorker(){
    worker?.terminate();
    worker=new Worker('finder-worker.js?v=3');
    worker.onerror=()=>{busy(false);loaded=false;status('Could not read the network. Reload the map area.')};
  }
  function load(demo=false,run=false){
    reset();network.clearLayers();pins();
    const b=map.getBounds();
    box=demo?[-106.935,36.01,-106.70,36.235]:[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()];
    loaded=false;
    attachWorker();
    busy(true);status('Reading local map data…');
    worker.onmessage=({data:m})=>{
      if(m.type==='line'){if(selected?.id===m.id)showLine(m);return}
      if(m.type==='progress'){status(m.text);return}
      if(m.type==='needReload'){load(isDemoView());return}
      busy(false);
      if(m.type==='error'){status(m.message);showEmpty(m.message);return}
      if(m.type==='loaded'){
        loaded=true;
        showNetwork(m.display);
        if(run){run=false;search()}
      }else{
        routes=m.routes;
        if(!routes.length){
          const msg='No matches. Try a wider mileage range, more trailless connector distance, another pin or a larger map area.'+(m.limited?' Search limit reached.':'');
          status(msg);showEmpty('No matching routes found.');return;
        }
        const spurNote=objective && m.spur>=0.005?' · '+mi(m.spur)+' off-trail to objective':'';
        baseMessage=routes.length.toLocaleString()+' candidates'+(m.limited?' · search limit reached':'')+
          ' · snapped start '+xy(m.origin)+spurNote+' · check access';
        status(baseMessage);rank();
      }
    };
    worker.postMessage({type:'load',box,file,agency:$('source').value==='fs',road:num('road'),gaps:$('gap').checked,city:$('city').checked,connect:num('connect')});
  }
  function rebuild(){
    if(!loaded || !worker)return load(isDemoView());
    reset('Limits changed. Click Find routes.');
    busy(true);status('Updating trail network…');
    worker.postMessage({type:'rebuild',agency:$('source').value==='fs',road:num('road'),gaps:$('gap').checked,connect:num('connect')});
  }
  function search(){
    if(!start)return status('Click near a trail to place a start.');
    if(num('min')<1||num('max')<num('min')||num('max')>2000)return status('Choose 1 to 2,000 miles with minimum ≤ maximum.');
    busy(true);reset('Searching…');status('Searching connected trails… Long routes can take up to 20 seconds.');
    // About 12 screen pixels, in miles.
    const snap=Math.min(8,Math.max(.25,12*24901*Math.cos(start.y*Math.PI/180)/256/2**map.getZoom()));
    worker.postMessage({type:'search',snap,start,end,objective,loop,min:num('min'),max:num('max'),
      stem:num('stem'),road:num('road'),connect:num('connect')});
  }
  function rank(){
    if(!routes.length)return;
    const weight=k=>num(k)/100;
    for(const r of routes){
      const reach=loop?r.reach:r.sep;
      const space=Math.sqrt(r.area)-r.close-r.repeat-(loop?0:Math.max(0,r.len-2*r.sep)*.4);
      r.score=.23*(r.len-r.repeat)+3*weight('reach')*reach+1.8*weight('space')*space
        +10*weight('remote')*r.remote+18*weight('quality')*r.quality-.25*r.road
        -.5*(r.bushwhack||0)-(r.gap?2+r.gap/10:0);
    }
    // Slide from the mix above toward pure shape, with a mild preference for longer trips.
    const t=weight('shape'),top=Math.max(1,...routes.map(r=>Math.abs(r.score))),longest=Math.max(...routes.map(r=>r.len));
    for(const r of routes)r.score=(1-t)*r.score/top+t*2*(r.shape||0)*(r.len/longest)**.25;
    routes.sort((a,b)=>b.score-a.score);
    const picks=[];
    for(const r of routes){
      if(picks.some(p=>r.edges.reduce((v,[id,d])=>v+(p.ids.has(id)?d:0),0)>.78*Math.min(p.len,r.len)))continue;
      r.ids=new Set(r.edges.map(([id])=>id));picks.push(r);
      if(picks.length===18)break;
    }
    $('count').textContent=picks.length+' of '+routes.length.toLocaleString();
    $('list').replaceChildren();
    picks.forEach((r,j)=>{
      const btn=document.createElement('button'),title=document.createElement('b'),sub=document.createElement('small');
      btn.className='f-choice';
      title.textContent=(loop?'Loop ':'Thru ')+(j+1)+' · '+mi(r.len);
      const off=(r.bushwhack||0)+(r.objSpur||0);
      sub.textContent=[
        mi(loop?r.reach:r.sep)+(loop?' reach':' apart'),
        mi(r.remote)+' from roads',
        Math.round(100*(r.shape||0))+(loop?'% round':'% direct'),
        off>=0.05?mi(off)+' off-trail':'',
        r.gap?'check gaps':''
      ].filter(Boolean).join(' · ');
      btn.append(title,sub);
      btn.onclick=()=>{
        for(const item of $('list').children)item.setAttribute('aria-pressed',item===btn);
        selected=r;current=null;$('result').hidden=true;
        worker.postMessage({type:'line',id:r.id});
      };
      $('list').append(btn);
    });
    $('list').firstChild?.click();
  }
  function paint(m){
    const metric=$('color').value,solid=metric==='plain';
    const labels=metric==='quality'?['Unknown / road / off-trail','Rough','Intermediate','More developed']:['','<½','½–1','1–2','2+ mi'];
    const palette=['#77737a','#bd3533','#e89000','#097448','#2442bc'];
    $('paint').hidden=false;$('selected').hidden=!solid;
    $('scale').replaceChildren();route.clearLayers();
    const stroke=(path,color,weight,extra={})=>L.polyline(path,{interactive:false,color,weight,opacity:1,...extra}).addTo(route);
    stroke(m.parts,'white',8);
    if(solid){
      const trailRuns=[];
      m.parts.forEach((part,k)=>{
        const off=m.off?.[k]||[];
        for(let i=0;i<part.length-1;){
          if(off[i]){i++;continue}
          let j=i+1;
          while(j<part.length-1 && !off[j])j++;
          trailRuns.push(part.slice(i,j+1));
          i=j;
        }
      });
      if(trailRuns.length)stroke(trailRuns,'#a321ae',4);
    }else{
      const groups=labels.map(()=>[]);
      m.parts.forEach((part,k)=>{
        const levels=m[metric][k], off=m.off?.[k]||[];
        for(let i=0;i<levels.length;){
          if(off[i]){i++;continue}
          let j=i+1;
          while(j<levels.length && !off[j] && levels[i]===levels[j])j++;
          groups[levels[i]].push(part.slice(i,j+1));
          i=j;
        }
      });
      labels.forEach((label,i)=>{
        if(!label)return;
        const item=document.createElement('span');
        item.textContent=label;item.style.borderColor=palette[i];$('scale').append(item);
        if(groups[i].length)stroke(groups[i],palette[i],5);
      });
    }
    // Render intentional straight-line trailless connectors and objective spurs as crisp dashed orange lines.
    for(const seg of m.offtrail||[]){
      const label=(seg.kind==='objective'?'Off-trail to objective':'Trailless connector')+' · '+mi(seg.len);
      L.polyline(seg.pts,{color:'#d95f02',weight:4.5,opacity:1,dashArray:'8 7'})
        .bindTooltip(label).addTo(route);
    }
    marker(m.parts[0][0],'#12352d','Trail start',route);
    if(objective)marker(pin(objective),'#0077b6','Objective',route,8);
    if(!loop && (!objective || end))marker(selected.end,'#cc5720','Check pickup access',route);
    for(const p of m.gaps)marker(p,'red','Unverified connection',route);
  }
  function showLine(m){
    current=m;const r=selected,pts=m.parts.flat();
    paint(m);
    const bounds=L.latLngBounds(pts);
    if(!map.getBounds().contains(bounds))map.fitBounds(bounds,{padding:[16,16],animate:false,maxZoom:15});
    const known=r.known?Math.max(1,Math.round(100*r.known))+'% with tread estimates · '+(r.quality/r.known>.25?'better tread':r.quality/r.known<-.25?'rougher tread':'mixed tread'):'tread unknown';
    $('summary').textContent=[mi(r.len),mi(r.remote)+' avg to roads',known,
      r.road?mi(r.road)+' road/track':'',
      r.bushwhack?mi(r.bushwhack)+' trailless connector':'',
      r.objSpur?mi(r.objSpur)+' objective spur':'',
      r.repeat?mi(r.repeat)+' repeated':'',
      r.gap?'Check '+r.gap.toFixed(1)+' m of gaps':''].filter(Boolean).join(' · ');
    const endLabel=loop?'':(objective && !end?'Objective '+xy(r.end)+' · ':'Pickup '+xy(r.end)+' · ');
    $('names').textContent=endLabel+m.names.join(' → ');
    $('result').hidden=false;$('profile').disabled=!!r.gap;
  }
  function save(){
    if(!current)return;
    const point=(p,tag)=>'<'+tag+' lat="'+Number(p[0])+'" lon="'+Number(p[1])+'"';
    let xml='<gpx version="1.1" creator="Longshank" xmlns="http://www.topografix.com/GPX/1/1">';
    if(objective)xml+=point(pin(objective),'wpt')+'><name>Objective</name></wpt>';
    for(const p of current.gaps)xml+=point(p,'wpt')+'><name>Check gap</name></wpt>';
    for(const seg of current.offtrail||[]){
      if(seg.kind==='bushwhack')xml+=point(seg.pts[0],'wpt')+'><name>Trailless connector ('+mi(seg.len)+')</name></wpt>';
    }
    xml+='<trk><name>Longshank '+mi(selected.len)+'</name>';
    for(const part of current.parts){
      xml+='<trkseg>';
      for(const p of part)xml+=point(p,'trkpt')+'/>';
      xml+='</trkseg>';
    }
    xml+='</trk></gpx>';
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([xml],{type:'application/gpx+xml'}));a.download='Longshank-'+selected.len.toFixed(1)+'mi.gpx';
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function place(){
    const custom=$('place').value==='custom';
    $('coords').hidden=$('go').hidden=!custom;
    if(custom&&!$('coords').value)return $('coords').focus();
    if(!custom && $('place').selectedIndex && !(file instanceof File)){
      reset();return status('Open FourCorners.lsdb for areas beyond the San Pedro sample.');
    }
    const [y,x,sy,sx]=(custom?$('coords').value:$('place').value).split(',').map(Number);
    if(!(y>=31&&y<42.2&&x>=-115.3&&x<=-101.9))return status('Enter latitude, longitude inside the four-state region.');
    map.setView([y,x],11,{animate:false});
    start=sy&&sx?{y:sy,x:sx}:null;end=null;objective=null;action('start');
    load(!!sy,!!sy);
  }
  function syncMinMax(which,fromRange){
    const minEl=$('min'),maxEl=$('max'),minR=$('min-range'),maxR=$('max-range');
    if(fromRange){
      let lo=Number(minR.value), hi=Number(maxR.value);
      if(which==='min' && lo>hi){hi=lo;maxR.value=hi}
      if(which==='max' && hi<lo){lo=hi;minR.value=lo}
      minEl.value=lo;maxEl.value=hi;
    }else{
      const raw=Number($(which).value);
      if(!Number.isFinite(raw)||raw<1)return;
      const clamped=Math.min(2000,Math.max(1,Math.round(raw)));
      const slider=$(which+'-range');
      if(clamped>Number(slider.max))slider.max=clamped;
      slider.value=clamped;
    }
  }
  function commitMinMax(which){
    const minEl=$('min'),maxEl=$('max'),minR=$('min-range'),maxR=$('max-range');
    let lo=Math.min(2000,Math.max(1,Math.round(Number(minEl.value)||1)));
    let hi=Math.min(2000,Math.max(1,Math.round(Number(maxEl.value)||lo)));
    if(which==='min' && lo>hi)hi=lo;
    if(which==='max' && hi<lo)lo=hi;
    minEl.value=lo;maxEl.value=hi;
    minR.max=Math.max(200,lo);maxR.max=Math.max(200,hi);
    minR.value=lo;maxR.value=hi;
    reset('Limits changed. Click Find routes.');
    status('Limits changed. Find routes again.');
  }
  function init(){
    map=L.map('finder-map',{preferCanvas:true,maxZoom:18}).setView([36.11,-106.807],11);
    const topo=L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}',{maxNativeZoom:16,maxZoom:18,attribution:'USGS The National Map'}).addTo(map);
    L.control.layers({Topo:topo,'Lines only':L.layerGroup()},null,{collapsed:false}).addTo(map);
    L.control.scale().addTo(map);
    map.attributionControl.addAttribution('© <a href="https://openstreetmap.org/copyright">OpenStreetMap</a> · USFS');
    network=L.layerGroup().addTo(map);marks=L.layerGroup().addTo(map);route=L.layerGroup().addTo(map);
    map.on('click',e=>setPoint(e.latlng));
    $('place').onchange=$('go').onclick=place;
    $('file').onclick=()=>$('input').click();
    $('input').onchange=()=>{
      const f=$('input').files[0];if(!f)return;
      file=f;$('input').value='';$('db').textContent=f.name;
      if($('place').selectedIndex && $('place').value!=='custom')place();else load();
    };
    $('load').onclick=()=>load();
    $('source').onchange=$('city').onchange=$('road').onchange=()=>load(isDemoView());
    $('gap').onchange=$('connect').onchange=rebuild;
    for(const k of ['start','obj','end','inspect'])$(k).onclick=()=>action(k);
    for(const k of ['loop','thru'])$(k).onclick=()=>{
      loop=k==='loop';pressed('loop',loop);pressed('thru',!loop);
      $('end').hidden=$('auto').hidden=loop;$('stem-row').hidden=!loop;$('shape-name').textContent=loop?'Rounder loop':'More direct';
      reset();pins();action(loop||!start?'start':(objective?'start':'end'));
    };
    $('clear-obj').onclick=()=>{objective=null;reset();pins();status('Objective cleared. Select Find routes.')};
    $('auto').onclick=()=>{end=null;reset();pins();status(objective?'Route will end at your objective.':'Search for potential pickups near roads. Verify access.')};
    $('search').onclick=search;
    $('color').onchange=()=>{if(current)paint(current)};
    $('gpx').onclick=save;
    $('profile').onclick=()=>{
      if(!current || selected.gap)return;
      const name=(loop?'Loop':'Thru')+' · '+mi(selected.len)+' · '+current.names[0];
      profile(name,current.parts[0].map(([y,x])=>[x,y,NaN]),$('source').value==='fs'?'USDA Forest Service':'© OpenStreetMap contributors (ODbL) and USDA Forest Service');
    };
    for(const k of ['min','max']){
      $(k+'-range').oninput=()=>syncMinMax(k,true);
      $(k+'-range').onchange=()=>commitMinMax(k);
      $(k).oninput=()=>syncMinMax(k,false);
      $(k).onchange=()=>commitMinMax(k);
    }
    for(const k of ['stem','road','connect','remote','quality','reach','space','shape']){
      const control=$(k),limit=k==='stem'||k==='road'||k==='connect';
      control.oninput=()=>{
        const v=num(k);
        control.previousElementSibling.textContent=k==='connect'?(v?v+' mi':'Off'):(limit?v+' mi':v);
        if(!limit)rank();
      };
      control.oninput();
    }
    $('stem').onchange=()=>{reset('Limits changed. Click Find routes.');status('Limits changed. Find routes again.')};
    showEmpty();
  }
  async function show(callback){
    profile=callback;
    if(map){map.invalidateSize();return}
    try{
      const [,demo]=await Promise.all([TrailMap.lib(),fetch('finder-demo.lsdb').then(r=>{if(!r.ok)throw Error();return r.blob()})]);
      if(map)return;
      file=demo;init();place();
    }catch(e){console.error(e);status('Could not load the finder. Check your connection and reload.')}
  }
  return {show};
})();
