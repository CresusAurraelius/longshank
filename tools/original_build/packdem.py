import numpy as np,zlib,base64,json,os
Z=np.load('/root/work/cache/us217.npy',mmap_mode='r'); lev=np.load('/root/work/cache/uslev.npy'); W,N=-125,50; tot=0;nf=0
def enc(a):
    a=(np.asarray(a)/2).round().astype('<i2'); d=np.diff(a,axis=1,prepend=0); d=np.ascontiguousarray(np.diff(d,axis=0,prepend=0).astype('<i2'))
    return base64.b64encode(zlib.compress(d.view('u1').reshape(-1,2).T.tobytes(),9)).decode()
for by in range(0,26,4):
    for bx in range(0,59,4):
        cells={}
        for y in range(by,min(by+4,26)):
            for x in range(bx,min(bx+4,59)):
                L=lev[2*y:2*y+2,2*x:2*x+2]
                if not L.any(): continue
                b=L[L>0].min(); st=2 if b<=2 else 8; n=512//st
                ys=np.minimum(np.arange(n+1)*st+y*512,Z.shape[0]-1); xs=np.minimum(np.arange(n+1)*st+x*512,Z.shape[1]-1)
                a=np.asarray(Z[ys[0]:ys[-1]+1,xs[0]:xs[-1]+1])[ys-ys[0]][:,xs-xs[0]]
                if a.max()<=0: continue
                cells[f'{W+x}_{N-1-y}']=[n+1,enc(a)]
        if cells:
            p=f'/root/work/site/dem/{W+bx}_{N-by}.json'; open(p,'w').write(json.dumps(cells,separators=(',',':'))); tot+=os.path.getsize(p); nf+=1
print(nf,'files',tot/1e6,'MB')
