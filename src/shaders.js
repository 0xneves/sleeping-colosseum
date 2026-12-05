// Density compute (+ `proj`: Newton-projects mesh vertices onto the zero set, writes gradient normals). Sign: negative = air, positive = rock, ~metres near the surface.
// u.d=(nx,ny,nz,primCount) u.o=(origin xyz, voxel). Mirrored by field.js evalDensityCPU.
export const DENS_WGSL = `
struct U{d:vec4<u32>,o:vec4<f32>}
@group(0)@binding(0) var<uniform> u:U;
@group(0)@binding(1) var<storage,read> P:array<f32>;
@group(0)@binding(2) var<storage,read_write> D:array<f32>;
fn hs(a:vec3<i32>)->f32{
var h=(bitcast<u32>(a.x)*0x9E3779B1u)^(bitcast<u32>(a.y)*0x85EBCA77u)^(bitcast<u32>(a.z)*0xC2B2AE3Du);
h=h^(h>>15u);h=h*0x2C1B3C6Du;h=h^(h>>12u);h=h*0x297A2D39u;h=h^(h>>15u);
return f32(h>>8u)/16777216.0;}
fn vn(p:vec3<f32>)->f32{
let i=floor(p);let f=p-i;let w=f*f*(3.0-2.0*f);let b=vec3<i32>(i);
let a0=mix(mix(hs(b),hs(b+vec3<i32>(1,0,0)),w.x),mix(hs(b+vec3<i32>(0,1,0)),hs(b+vec3<i32>(1,1,0)),w.x),w.y);
let a1=mix(mix(hs(b+vec3<i32>(0,0,1)),hs(b+vec3<i32>(1,0,1)),w.x),mix(hs(b+vec3<i32>(0,1,1)),hs(b+vec3<i32>(1,1,1)),w.x),w.y);
return mix(a0,a1,w.z);}
fn fb(p:vec3<f32>)->f32{
let w=vec3<f32>(vn(p*0.31+vec3<f32>(11.5,3.2,7.7)),vn(p*0.31+vec3<f32>(2.1,19.4,5.3)),vn(p*0.31+vec3<f32>(8.8,1.7,13.9)))-0.5;
let q=p+w*2.4;
return (vn(q*1.7)*0.5+vn(q*3.9+vec3<f32>(5.0))*0.25+vn(q*8.3+vec3<f32>(9.0))*0.125)/0.875-0.5;}
fn sm(a:f32,b:f32,k:f32)->f32{let h=max(k-abs(a-b),0.0);return min(a,b)-h*h*0.25/max(k,0.0001);}
fn bx(q:vec3<f32>,h:vec3<f32>,r:f32)->f32{let e=abs(q)-h+r;return length(max(e,vec3<f32>(0.0)))+min(max(e.x,max(e.y,e.z)),0.0)-r;}
fn sd(b:u32,p:vec3<f32>)->f32{
let t=u32(P[b]);let c=vec3<f32>(P[b+4u],P[b+5u],P[b+6u]);let s=vec3<f32>(P[b+8u],P[b+9u],P[b+10u]);
let q=p-c;let a=u32(P[b+3u]);let x=P[b+7u];var d=0.0;
if t==0u{d=bx(q,s,x);}
else if t==1u||t==2u{
var m=q.xyz;if a==0u{m=q.yzx;}else if a==1u{m=q.xzy;}
let l=length(m.xy);var e0=l-s.x;
if t==2u{e0=abs(l-(s.x+s.y)*0.5)-(s.x-s.y)*0.5;}
let rr=P[b+11u];let e=vec2<f32>(e0,abs(m.z)-s.z)+rr;
d=min(max(e.x,e.y),0.0)+length(max(e,vec2<f32>(0.0)))-rr;
if x>0.5{d=max(d,-q.y);}}
else if t==3u{let k0=length(q/s);let k1=length(q/(s*s));d=k0*(k0-1.0)/max(k1,0.000001);}
else{
let n=P[b+11u];let tr=2.0*s.x/n;
let m0=clamp(floor((q.x+s.x)/tr),0.0,n-1.0);let m1=min(m0+1.0,n-1.0);
let h0=x*(m0+1.0)*0.5;let h1=x*(m1+1.0)*0.5;
d=min(bx(q-vec3<f32>(tr*(m0+0.5)-s.x,h0,0.0),vec3<f32>(tr*0.5,h0,s.z),0.0),
bx(q-vec3<f32>(tr*(m1+0.5)-s.x,h1,0.0),vec3<f32>(tr*0.5,h1,s.z),0.0));}
return d;}
fn dens(p:vec3<f32>)->f32{
var d=64.0;var zn=0.0;
for(var i=0u;i<u.d.w;i=i+1u){
let b=i*12u;
if P[b]>4.5{zn=max(zn,1.0-length((p-vec3<f32>(P[b+4u],P[b+5u],P[b+6u]))/vec3<f32>(P[b+8u],P[b+9u],P[b+10u])));continue;}
let v=sd(b,p);let k=P[b+2u];
if P[b+1u]<0.5{d=-sm(-d,v,k);}else{d=sm(d,v,k);}}
if abs(d)<1.5{let n=fb(p);var z=clamp(zn,0.0,1.0);z=z*z*(3.0-2.0*z);d=d+n*(0.012+1.2*z)+z*1.4*(vn(p*0.6+vec3<f32>(7.0))-0.5);}
return d;}
fn gr(p:vec3<f32>,e:f32)->vec3<f32>{
let k=vec2<f32>(1.0,-1.0);
return normalize(k.xyy*dens(p+k.xyy*e)+k.yyx*dens(p+k.yyx*e)+k.yxy*dens(p+k.yxy*e)+k.xxx*dens(p+k.xxx*e));}
@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) g:vec3<u32>){
if any(g>=u.d.xyz){return;}
D[g.x+u.d.x*(g.y+u.d.y*g.z)]=dens(u.o.xyz+vec3<f32>(g)*u.o.w);}

@group(0)@binding(3) var<storage,read_write> V:array<u32>;
@compute @workgroup_size(64)
fn proj(@builtin(global_invocation_id) g:vec3<u32>){
if g.x>=u.d.x{return;}
let o=g.x*4u;
let p0=vec3<f32>(bitcast<f32>(V[o]),bitcast<f32>(V[o+1u]),bitcast<f32>(V[o+2u]));
var p=p0;
for(var i=0;i<3;i=i+1){p=p-gr(p,0.05)*clamp(dens(p),-0.3,0.3);}
let dv=p-p0;let dl=length(dv);
if dl>0.3{p=p0+dv/dl*0.3;}
V[o]=bitcast<u32>(p.x);V[o+1u]=bitcast<u32>(p.y);V[o+2u]=bitcast<u32>(p.z);
var bi=0u;var bd=1e9;
for(var i=0u;i<u.d.w;i=i+1u){let b=i*12u;if P[b]>4.5{continue;}bd=min(bd,abs(sd(b,p)));}
for(var i=0u;i<u.d.w;i=i+1u){let b=i*12u;if P[b]>4.5{continue;}if abs(sd(b,p))<=bd+0.06{bi=i;break;}}
V[o+3u]=(pack4x8snorm(vec4<f32>(-gr(p,0.12),0.0))&0xFFFFFFu)|(bi<<24u);}
`;
// Detail volume baked at load: 64^3 rgba16f tileable value noise, 4 independent channels, one dispatch per mip (octaves above the level's resolution dropped, so far mips are band-limited, not aliased).
export const TEX_WGSL = `
@group(0)@binding(0) var o:texture_storage_3d<rgba16float,write>;
@group(0)@binding(1) var<uniform> k:vec4<u32>;
fn hu(x:u32)->u32{var h=x*747796405u+2891336453u;h=((h>>((h>>28u)+4u))^h)*277803737u;return (h>>22u)^h;}
fn lat(i:vec3<u32>,m:u32,s:u32)->f32{let w=i%vec3<u32>(m);return f32(hu(hu(hu(w.x+s*131u)^(w.y+7u))^(w.z+13u))>>8u)/16777216.0;}
fn tn(p:vec3<f32>,m:u32,s:u32)->f32{
let q=p*f32(m);let i=floor(q);let f=q-i;let w=f*f*(3.0-2.0*f);let b=vec3<u32>(i);
let a=mix(mix(lat(b,m,s),lat(b+vec3<u32>(1u,0u,0u),m,s),w.x),mix(lat(b+vec3<u32>(0u,1u,0u),m,s),lat(b+vec3<u32>(1u,1u,0u),m,s),w.x),w.y);
let c=mix(mix(lat(b+vec3<u32>(0u,0u,1u),m,s),lat(b+vec3<u32>(1u,0u,1u),m,s),w.x),mix(lat(b+vec3<u32>(0u,1u,1u),m,s),lat(b+vec3<u32>(1u,1u,1u),m,s),w.x),w.y);
return mix(a,c,w.z);}
@compute @workgroup_size(4,4,4)
fn g(@builtin(global_invocation_id) id:vec3<u32>){
let r=k.x;if any(id>=vec3<u32>(r)){return;}
let p=(vec3<f32>(id)+0.5)/f32(r);
var c=vec4<f32>(0.0);
for(var h=0u;h<4u;h=h+1u){
var a=0.0;var t=0.0;var w=1.0;var m=2u;
for(var q=0u;q<5u;q=q+1u){if m*2u<=r{a=a+w*tn(p,m,h*17u+q*5u+1u);t=t+w;}w=w*(0.55+0.05*f32(h));m=m*2u;}
c[h]=clamp((select(a/t,0.5,t<0.001)-0.5)*1.8+0.5,0.0,1.0);}
textureStore(o,id,c);}
`;
// Solid surface pass: procedural masonry. Each vertex carries the id of the primitive that made its surface (flat u8 in the 4th normal byte);
// the fragment reads that prim record (P) to build joints in the prim's own frame (planar / cylindrical / voussoir), then layers grain, cracks, moss, lichen, stains, wet.
// u.moon.xyz = unit vector TOWARD the moon, u.mc = moon light colour, u.amb.xyz = cold ambient, u.amb.w = fog density, u.fog = clear colour, u.cam.w = first ZONE record, u.moon.w = record count.
export const SOLID_WGSL = `
struct U{vp:mat4x4<f32>,cam:vec4<f32>,moon:vec4<f32>,mc:vec4<f32>,amb:vec4<f32>,fog:vec4<f32>}
@group(0)@binding(0) var<uniform> u:U;
@group(0)@binding(1) var<storage,read> P:array<f32>;
@group(0)@binding(2) var T:texture_3d<f32>;
@group(0)@binding(3) var S:sampler;
struct V{@builtin(position) p:vec4<f32>,@location(0) w:vec3<f32>,@location(1) n:vec3<f32>,@location(2) @interpolate(flat) m:u32}
@vertex fn vs(@location(0) p:vec3<f32>,@location(1) n:vec4<f32>,@location(2) m:vec4<u32>)->V{
var o:V;o.p=u.vp*vec4<f32>(p,1.0);o.w=p;o.n=n.xyz;o.m=m.w;return o;}
fn hu(x:u32)->u32{var h=x*747796405u+2891336453u;h=((h>>((h>>28u)+4u))^h)*277803737u;return (h>>22u)^h;}
fn hr(a:f32,b:f32,c:f32)->f32{return f32(hu(hu(hu(bitcast<u32>(a+0.0))^bitcast<u32>(b+0.0))+bitcast<u32>(c+0.0))>>8u)/16777216.0;}
fn bj(k:f32,s:f32,a:f32)->f32{return k+a*(hr(k,s,1.0)-0.5);}
// Running bond in (u,v) metres: block length L.x, course height L.y, irregular. Returns (distance to nearest joint, block hash, local u, local v).
fn bond(q:vec2<f32>,L:vec2<f32>,s:f32)->vec4<f32>{
let t=q.y/L.y;let j0=floor(t);var j=j0;
if t<bj(j0,s,0.7){j=j0-1.0;}else if t>=bj(j0+1.0,s,0.7){j=j0+1.0;}
let lo=bj(j,s,0.7);let hi=bj(j+1.0,s,0.7);
let Lc=L.x*(0.7+0.7*hr(j,s,2.0));
let x=q.x/Lc+hr(j,s,3.0)*9.0;let i0=floor(x);var i=i0;let s2=s*3.1+j*0.37;
if x<bj(i0,s2,0.5){i=i0-1.0;}else if x>=bj(i0+1.0,s2,0.5){i=i0+1.0;}
let l2=bj(i,s2,0.5);let h2=bj(i+1.0,s2,0.5);
return vec4<f32>(min(min(t-lo,hi-t)*L.y,min(x-l2,h2-x)*Lc),hr(i,j,s+5.0),select((x-(l2+h2)*0.5)*Lc,0.0,L.x>1e3),select((t-(lo+hi)*0.5)*L.y,0.0,L.y>1e3));}
// Broken-stone cells for rubble and breach rock: (distance to cell border, cell hash).
fn vor(p:vec3<f32>)->vec2<f32>{
let ip=floor(p);let fp=p-ip;var d1=9.0;var d2=9.0;var id=0.0;
for(var z=-1;z<2;z=z+1){for(var y=-1;y<2;y=y+1){for(var x=-1;x<2;x=x+1){
let g=vec3<f32>(f32(x),f32(y),f32(z));let c=ip+g;
let r=g+vec3<f32>(hr(c.x,c.y,c.z),hr(c.y,c.z,c.x+3.0),hr(c.z,c.x,c.y+7.0))-fp;let d=dot(r,r);
if d<d1{d2=d1;d1=d;id=hr(c.x,c.y,c.z+11.0);}else if d<d2{d2=d;}}}}
return vec2<f32>((sqrt(d2)-sqrt(d1))*0.5,id);}
fn tx(p:vec3<f32>)->vec4<f32>{return textureSample(T,S,p);}
// Dampness 0..1: strongest in the weathering ZONE records (breach, shaft).
fn damp(p:vec3<f32>)->f32{
var z=0.0;
for(var i=u32(u.cam.w);i<u32(u.moon.w);i=i+1u){let b=i*12u;if P[b]>4.5{z=max(z,1.0-length((p-vec3<f32>(P[b+4u],P[b+5u],P[b+6u]))/vec3<f32>(P[b+8u],P[b+9u],P[b+10u])));}}
z=clamp(z,0.0,1.0);return z*z*(3.0-2.0*z);}
// Moss/lichen cover 0..1. nz=(patch noise, detail noise); o = openness/occlusion (1 now; the light slice multiplies its AO in); j = joint-ness 0..1.
fn mossM(p:vec3<f32>,n:vec3<f32>,d:f32,nz:vec2<f32>,o:f32,j:f32)->f32{
let up=smoothstep(-0.1,0.9,n.y);let low=1.0-smoothstep(0.1,1.5,p.y);
let sc=0.14*up+0.6*d+0.5*low*(1.0-0.6*up)+0.5*j-0.5+(nz.x-0.5)*1.5+(nz.y-0.5)*0.4;
return smoothstep(0.0,0.2,sc)*o;}
// Floor puddles: x = puddle (flat floor, more under the breach), y = wet halo (darkened ring). nz = low-frequency noise.
fn wetM(p:vec3<f32>,n:vec3<f32>,d:f32,nz:f32)->vec2<f32>{
let fl=smoothstep(0.86,0.96,n.y)*(1.0-smoothstep(0.15,0.35,p.y));
let th=0.52-0.12*d;
return vec2<f32>(smoothstep(th,th+0.1,nz),smoothstep(th-0.16,th,nz))*fl;}
fn bump(n:vec3<f32>,p:vec3<f32>,h:f32)->vec3<f32>{
let dx=dpdx(p);let dy=dpdy(p);let r1=cross(dy,n);let r2=cross(n,dx);let det=dot(dx,r1);
var sl=sign(det)*(dpdx(h)*r1+dpdy(h)*r2)/max(abs(det),1e-12);
let l=length(sl);if l>1.4{sl=sl*1.4/l;}
return normalize(n-sl);}
@fragment fn fs(i:V)->@location(0) vec4<f32>{
let p=i.w;var n=normalize(i.n);let d=p-u.cam.xyz;let dist=length(d);
let fw=max(length(dpdx(p)),length(dpdy(p)));
// ---- masonry frame from the prim record
let b=i.m*12u;let t=u32(P[b]);let ax=u32(P[b+3u]);let cc=vec3<f32>(P[b+4u],P[b+5u],P[b+6u]);let sz=vec3<f32>(P[b+8u],P[b+9u],P[b+10u]);
let ln=p-cc;let an=abs(n);
var q=vec2<f32>(0.0);var L=vec2<f32>(1e4);var sd=f32(i.m);var ee=1e4;var rub=0.0;
if t==0u||t==4u{
var fa=0u;if an.y>an.x&&an.y>an.z{fa=1u;}else if an.z>an.x{fa=2u;}
var ext=vec2<f32>(2.0*sz.z,2.0*sz.y);q=vec2<f32>(p.z,p.y);L=vec2<f32>(1.9,0.8);
if fa==1u{q=p.xz;ext=2.0*sz.xz;L=vec2<f32>(2.5,1.9);}else if fa==2u{q=p.xy;ext=2.0*sz.xy;}
if ext.x<1.5{L.x=1e4;}if ext.y<1.2{L.y=1e4;}
sd=f32(fa*2u)+step(0.0,n[fa]);}
else if t==1u||t==2u{
var m=ln;var an2=an.x;if ax==0u{m=ln.yzx;}else if ax==1u{m=ln.xzy;an2=an.y;}else{an2=an.z;}
let ang=atan2(m.y,m.x);let rm=select(sz.x,(sz.x+sz.y)*0.5,t==2u);
if t==2u{q=vec2<f32>(ang*rm,m.z);L=vec2<f32>(0.95,1e4);}
else if an2>0.7{q=m.xy;}
else if sz.x<1.5{q=vec2<f32>(ang*sz.x,m.z);ee=sz.z-abs(m.z);}
else{q=vec2<f32>(ang*sz.x,m.z);L=vec2<f32>(1.5,1.4);}}
else if t==3u{let v=vor(p/1.15);ee=v.x*1.15;sd=v.y*97.0;rub=1.0;}
var bd=vec4<f32>(1e4,hr(sd,1.0,2.0),0.0,0.0);
if rub>0.5{bd=vec4<f32>(ee,hr(sd,5.0,9.0),0.0,0.0);}
else{bd=bond(q,L,sd);bd.x=min(bd.x,ee);if L.x>1e3&&L.y>1e3{bd.y=hr(f32(i.m),3.0,4.0);}}
// ---- detail volume (uniform control flow below)
let o1=vec3<f32>(fract(bd.y*37.1),fract(bd.y*91.7),fract(bd.y*53.3));
let sA=tx(p*0.09);let sB=tx(p*0.9+o1);let sC=tx(p*4.1+o1.yzx);let sD=tx(p*17.0+o1.zxy);
let sE=tx(vec3<f32>(p.x*2.3,p.y*0.14,p.z*2.3)+o1);
let dm=damp(p);
// joints: chipped, rounded edges, recessed dark groove
let amp=1.0/(1.0+fw*18.0);
let e2=max(bd.x+((sB.g-0.5)*0.07+(sC.g-0.5)*0.04),0.0);
let gd=1.0-smoothstep(0.004,0.022+fw,e2);
let ch=(1.0-smoothstep(0.02,0.12,e2))*smoothstep(0.35,0.7,sB.a);
var h=-0.022*(1.0-smoothstep(0.0,0.06,e2))*amp;
let aC=1.0-smoothstep(0.004,0.015,fw);let aD=1.0-smoothstep(0.0015,0.006,fw);
h=h+(sB.r-0.5)*0.05*amp+(sC.r-0.5)*0.02*amp*aC+(sD.r-0.5)*0.003*amp*aD;
h=h+dot(vec2<f32>(hr(bd.y,1.0,7.0)-0.5,hr(bd.y,2.0,7.0)-0.5)*0.05,bd.zw);
// pits and cracks
let pit=smoothstep(0.64,0.78,sC.g*0.65+sB.g*0.35)*amp*aC;h=h-pit*0.012;
let ck=abs(sB.b-0.5);let cw=max(0.008,fwidth(sB.b)*1.2);
let crack=(1.0-smoothstep(0.0,cw,ck))*(0.008/cw)*smoothstep(0.52,0.68,sA.g+sB.a*0.3)*step(0.2,hr(bd.y,4.0,8.0));
h=h-crack*0.01*amp;
// weather layers
let jn=gd*0.6+(1.0-smoothstep(0.0,0.1,e2))*0.4;
var mo=mossM(p,n,dm,vec2<f32>(sA.r*0.6+sB.r*0.4,mix(0.5,sC.a,aC)),1.0,jn);
let wt=wetM(p,n,dm,sA.b);
mo=mo*(1.0-wt.x);
let lit=smoothstep(-0.2,0.6,dot(n,u.moon.xyz));
let lv=sA.g*0.55+sB.g*0.3+sC.r*0.15;
let lich=smoothstep(0.6,0.66,lv)*smoothstep(0.3,0.6,sD.r)*(1.0-mo)*(0.35+0.65*lit)*(1.0-gd);
let wall=1.0-smoothstep(0.3,0.8,n.y);
let st=smoothstep(0.4,0.7,sE.g)*wall*(0.2+0.8*dm)*(1.0-mo);
h=h+mo*(0.012*(0.5+sC.b)+(sD.b-0.5)*0.004*aD)*amp-lich*0.002;
h=h*(1.0-wt.x*0.85);
n=bump(n,p,h);
// ---- albedo
let tint=(0.7+0.6*hr(bd.y,6.0,1.0))*mix(vec3<f32>(1.28,0.99,0.7),vec3<f32>(0.8,0.96,1.14),hr(bd.y,7.0,1.0));
var al=vec3<f32>(0.37,0.32,0.26)*tint*(0.75+0.45*sA.a)*mix(0.72,1.0,smoothstep(0.0,2.5,p.y))*(0.85+0.3*mix(0.5,sC.b,aC))*(0.88+0.24*sB.r);
al=mix(al,vec3<f32>(0.55,0.52,0.45),smoothstep(0.55,0.95,n.y)*(0.1+0.25*sA.r)*(1.0-mo));
al=al*(1.0+0.55*ch*(1.0-gd));
al=al*mix(vec3<f32>(1.0),vec3<f32>(0.5,0.5,0.45),st);
al=mix(al,vec3<f32>(0.6,0.58,0.4),lich*0.6*select(0.0,1.0,sD.b>0.5));
al=mix(al,vec3<f32>(0.52,0.58,0.46),lich*0.55*select(1.0,0.0,sD.b>0.5));
al=al*(1.0-0.65*crack*amp)*mix(1.0,0.2,gd*amp);
let mc=mix(vec3<f32>(0.025,0.08,0.012),vec3<f32>(0.12,0.23,0.035),clamp(mix(0.5,sC.a,aC)*0.8+mix(0.5,sD.a,aD)*0.5+0.1*n.y,0.0,1.0));
al=mix(al,mc,mo*0.93);
al=al*(1.0-0.5*wt.x-0.35*wt.y*(1.0-wt.x));
// ---- temporary neutral light
let l=dot(n,u.moon.xyz);
let key=u.mc.rgb*(max(l,0.0)*0.85+max(l*0.5+0.5,0.0)*0.15);
let amb=u.amb.rgb*mix(0.55,1.0,n.y*0.5+0.5);
let v=-d/dist;let fill=vec3<f32>(0.12,0.13,0.16)*max(dot(n,v),0.0);
let sp=pow(max(dot(n,normalize(u.moon.xyz+v)),0.0),mix(16.0,70.0,wt.x))*mix(0.03,0.35,wt.x)*(1.0-mo);
var c=al*(key+amb+fill)*1.5+u.mc.rgb*sp*step(0.0,l);
c=pow(1.0-exp(-c*1.3),vec3<f32>(0.4545));
return vec4<f32>(mix(c,u.fog.rgb,1.0-exp(-dist*u.amb.w)),1.0);}
`;
