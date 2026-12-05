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
V[o+3u]=pack4x8snorm(vec4<f32>(-gr(p,0.12),0.0));}
`;
// Solid surface pass. u.moon.xyz = unit vector TOWARD the moon, u.mc = moon light colour, u.amb.xyz = cold ambient, u.amb.w = fog density, u.fog = clear colour.
export const SOLID_WGSL = `
struct U{vp:mat4x4<f32>,cam:vec4<f32>,moon:vec4<f32>,mc:vec4<f32>,amb:vec4<f32>,fog:vec4<f32>}
@group(0)@binding(0) var<uniform> u:U;
struct V{@builtin(position) p:vec4<f32>,@location(0) w:vec3<f32>,@location(1) n:vec3<f32>}
@vertex fn vs(@location(0) p:vec3<f32>,@location(1) n:vec4<f32>)->V{
var o:V;o.p=u.vp*vec4<f32>(p,1.0);o.w=p;o.n=n.xyz;return o;}
@fragment fn fs(i:V)->@location(0) vec4<f32>{
let n=normalize(i.n);let d=i.w-u.cam.xyz;let l=dot(n,u.moon.xyz);
let key=u.mc.rgb*(max(l,0.0)*0.85+max(l*0.5+0.5,0.0)*0.15);
let amb=u.amb.rgb*mix(0.55,1.0,n.y*0.5+0.5);
let fill=vec3<f32>(0.2,0.22,0.26)*max(dot(n,-normalize(d)),0.0);
var c=vec3<f32>(0.55,0.5,0.45)*(key+amb+fill);
c=pow(1.0-exp(-c*1.3),vec3<f32>(0.4545));
return vec4<f32>(mix(c,u.fog.rgb,1.0-exp(-length(d)*u.amb.w)),1.0);}
`;
