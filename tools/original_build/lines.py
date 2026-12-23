"""Capture each trail's full-detail line, with the trail mile at every vertex -> cache/lines.pkl"""
import sys; sys.path.insert(0,'/root/work/py')
src=open('py/build2.py').read()
a=src.index('def add('); b=src.index('main=lambda')
src=src[:a]+'''RAW={}
def add(key,name,dat,**kw):
    s,x,y=dat; q=np.r_[True,np.diff(s)>1e-7]; s,x,y=s[q],x[q],y[q]; RAW[key]=(s,x,y)
    m_=np.arange(0,s[-1],STEP/MI); N[key]=dict(s=m_,lon=np.interp(m_,s,x),lat=np.interp(m_,s,y)); print(key,len(s),round(s[-1],1),flush=True)
'''+src[b:]
import re
src=re.sub(r"_p=\[q for q in J\(B\+'appal.*?\nat=N\['at'\]","at=N['at']",src,flags=re.S)
src=src[:src.index("pickle.dump(N")]
exec(src)
r=pickle.load(open('cache/r.pkl','rb'))
for k,v in(('cdt_nm','nm'),('cdt_co','co'),('ct','ct')): add(k,k,single(r[v]))
pickle.dump(RAW,open('cache/lines.pkl','wb'))
