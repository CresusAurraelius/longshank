// priority-flood fill + D8 accumulation. args: in.f32 ny nx out.f32 (weights = cell km2 by row file)
#include <stdio.h>
#include <stdlib.h>
typedef struct{float z;int i;}N; static N*h;static long n=0;
static void push(float z,int i){long c=n++;while(c){long p=(c-1)/2;if(h[p].z<=z)break;h[c]=h[p];c=p;}h[c].z=z;h[c].i=i;}
static N pop(){N r=h[0],x=h[--n];long c=0;for(;;){long k=2*c+1;if(k>=n)break;if(k+1<n&&h[k+1].z<h[k].z)k++;if(h[k].z>=x.z)break;h[c]=h[k];c=k;}h[c]=x;return r;}
int main(int a,char**v){int ny=atoi(v[2]),nx=atoi(v[3]);long m=(long)ny*nx;float*z=malloc(4*m),*w=malloc(4*ny);double*A=malloc(8*m);int*rcv=malloc(4*m),*ord=malloc(4*m);char*s=calloc(m,1);
FILE*f=fopen(v[1],"rb");fread(z,4,m,f);fread(w,4,ny,f);fclose(f);h=malloc(sizeof(N)*(m+1));long k=0;
for(int y=0;y<ny;y++)for(int x=0;x<nx;x++)if(!y||!x||y==ny-1||x==nx-1){int i=y*nx+x;push(z[i],i);s[i]=1;rcv[i]=-1;}
while(n){N c=pop();ord[k++]=c.i;int y=c.i/nx,x=c.i%nx;for(int d=0;d<9;d++){int Y=y+d/3-1,X=x+d%3-1;if(Y<0||X<0||Y>=ny||X>=nx)continue;int j=Y*nx+X;if(s[j])continue;s[j]=1;rcv[j]=c.i;if(z[j]<=c.z)z[j]=c.z+1e-3f;push(z[j],j);}}
for(long i=0;i<m;i++)A[i]=w[i/nx];for(long q=k-1;q>=0;q--){int i=ord[q];if(rcv[i]>=0)A[rcv[i]]+=A[i];}
float*o=malloc(4*m);for(long i=0;i<m;i++)o[i]=A[i];f=fopen(v[4],"wb");fwrite(o,4,m,f);fclose(f);return 0;}
