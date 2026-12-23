import sys; sys.path.insert(0,'/root/work/py')
import dem,numpy as np,os,time
W,E,S,N=-125,-66,24,50; n=512
nx,ny=(E-W)*n,(N-S)*n; X0,Y0=(W+180)*n,(90-N)*n; Z=np.zeros((ny,nx),'i2'); lev=np.zeros((ny//256,nx//256),'u1')
need={'dem':set(),'demhi':set()}; tl=[]
for lv in(3,2,1):
    r,p,nn,q,t=dem.LAY[lv]; f=n//nn
    for tx in range(X0//f//256,(X0+nx-1)//f//256+1):
        for ty in range(Y0//f//256,(Y0+ny-1)//f//256+1):
            pa=f'{p}/{tx}/{ty}.bin.gz'
            if pa in dem.SETS[t]: need['dem'].add(pa); tl.append((lv,f,tx,ty))
print(len(tl),{k:sum(a[0]==k for a in tl) for k in(1,2,3)}); t0=time.time()
if len(tl)<4000: dem.prefetch(need)
print('fetch',time.time()-t0)
from scipy.ndimage import zoom
for lv,f,tx,ty in tl:
    a=dem.tile(lv,tx,ty); a=np.kron(a,np.ones((f,f))) if f>1 else a
    y,x=ty*256*f-Y0,tx*256*f-X0; y0,y1,x0,x1=max(y,0),min(y+256*f,ny),max(x,0),min(x+256*f,nx)
    if y1>y0 and x1>x0: Z[y0:y1,x0:x1]=a[y0-y:y1-y,x0-x:x1-x]; lev[y0//256:(y1+255)//256,x0//256:(x1+255)//256]=lv
np.save('cache/us217.npy',Z); np.save('cache/uslev.npy',lev); print(Z.shape,Z.max(),np.bincount(lev.ravel()))
