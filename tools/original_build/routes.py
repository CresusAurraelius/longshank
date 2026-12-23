import json, numpy as np, shapefile, networkx as nx
from pyproj import Transformer
R='/root/work/raw/'
T=Transformer.from_proj('+proj=tmerc +lat_0=31 +lon_0=-110.5 +k=0.9996 +ellps=GRS80','EPSG:4326',always_xy=True)
def cdt_graph(states):
    r=shapefile.Reader(R+'cdtx/CDTbyState20161128.shp'); parts=[]
    for sr in r.iterShapeRecords():
        if sr.record[0] in states:
            p=np.array(sr.shape.points); ix=list(sr.shape.parts)+[len(p)]
            parts+= [p[a:b] for a,b in zip(ix,ix[1:]) if b-a>1]
    return parts
def length(p): return np.hypot(*np.diff(p,axis=0).T).sum()
def stitch(parts,snap=60,maxgap=6000):
    """Join parts end-to-end, bridging small gaps, then take the shortest path between the extremes."""
    ends=np.array([e for p in parts for e in(p[0],p[-1])]); node=-np.ones(len(ends),int); k=0
    for i in range(len(ends)):
        if node[i]<0:
            d=np.hypot(*(ends-ends[i]).T); node[(d<snap)&(node<0)]=k; k+=1
    G=nx.MultiGraph(); pos={}
    for i,p in enumerate(parts):
        a,b=node[2*i],node[2*i+1]; pos[a]=p[0]; pos[b]=p[-1]; G.add_edge(a,b,w=length(p),part=i,key=i)
    P=np.array([pos[n] for n in range(k)]); gaps=[]
    while nx.number_connected_components(G)>1:
        cc=[list(c) for c in nx.connected_components(G)]; best=None; c0=max(cc,key=len)
        o=[n for c in cc if c is not c0 for n in c]
        D=np.hypot(P[c0][:,None,0]-P[o][None,:,0],P[c0][:,None,1]-P[o][None,:,1]); i,j=np.unravel_index(D.argmin(),D.shape)
        G.add_edge(c0[i],o[j],w=D[i,j]*3,part=-1,key='g%d'%len(gaps)); gaps.append((D[i,j],tuple(P[c0[i]])))
    return G,P,gaps
def path(G,P,parts,a,b):
    S=nx.Graph()
    for u,v,d in G.edges(data=True):
        if u!=v and (not S.has_edge(u,v) or S[u][v]['w']>d['w']): S.add_edge(u,v,**d)
    n=nx.shortest_path(S,a,b,weight='w'); out=[]; br=[]
    for u,v in zip(n,n[1:]):
        i=S[u][v]['part']
        if i<0: out+= [P[u],P[v]]; br.append(np.hypot(*(P[u]-P[v])))
        else:
            p=parts[i]; p=p if np.hypot(*(p[0]-P[u]))<=np.hypot(*(p[-1]-P[u])) else p[::-1]; out+=list(p)
    return np.array(out),br
