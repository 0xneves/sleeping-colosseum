import { HALL_PEN, LOW_AMB, LOW_CEIL } from './light.js';
import { BOT } from './rooms.js';
import { LH } from './gen.js';
// Shared by the density and solid passes (identical SDF code, same P binding).
const SDF = `
alias V2=vec2<f32>;alias V3=vec3<f32>;alias V4=vec4<f32>;
@group(0)@binding(1) var<storage,read> P:array<f32>;
fn bx(q:V3,h:V3,r:f32)->f32{let e=abs(q)-h+r;return length(max(e,vec3(0.)))+min(max(e.x,max(e.y,e.z)),0.)-r;}
fn hs(a:vec3<i32>)->f32{
var h=(bitcast<u32>(a.x)*0x9E3779B1u)^(bitcast<u32>(a.y)*0x85EBCA77u)^(bitcast<u32>(a.z)*0xC2B2AE3Du);
h=h^(h>>15u);h=h*0x2C1B3C6Du;h=h^(h>>12u);h=h*0x297A2D39u;h=h^(h>>15u);
return f32(h>>8u)/16777216.;}
// ring stair (t 6): STAIR steps counted along the elliptic radius r = hypot(x, z*e) around the centre (e = size.y, ring centre radius = axis field), 36 angular wedges; each (step, wedge) gets its own height jitter and about 6% are sunk. aux2 = steps.
fn pr(m:f32,i:f32,n:f32)->f32{return step(hs(vec3<i32>(i32(i),36,7)),.78)*step(2.5,n)*(1.-m%2.);}
fn jt(b:u32,m:f32,i:f32,x:f32)->f32{let v=hs(vec3<i32>(i32(m),i32(i),i32(P[b+3u])));return x*(.1*(v-.5)-.6*step(.94,v));}
fn sd(b:u32,p:V3)->f32{
let t=u32(P[b]);let c=vec3(P[b+4u],P[b+5u],P[b+6u]);let s=vec3(P[b+8u],P[b+9u],P[b+10u]);
var q=p-c;let a=u32(P[b+3u]);let x=P[b+7u];var d=0.;
if t==0u{d=bx(q,s,x);if P[b+11u]<0.{d=max(-d,-q.y);}}
else if t==1u||t==2u{
var m=q.xyz;if a==0u{m=q.yzx;}else if a==1u{m=q.xzy;}
let l=length(m.xy);var e0=l-s.x;
if t==2u{e0=abs(l-(s.x+s.y)*.5)-(s.x-s.y)*.5;}
let rr=P[b+11u];let e=vec2(e0,abs(m.z)-s.z)+rr;
d=min(max(e.x,e.y),0.)+length(max(e,vec2(0.)))-rr;
if x>.5{d=max(d,-q.y);}}
else if t==3u{let k0=length(q/s);let k1=length(q/(s*s));d=k0*(k0-1.)/max(k1,.000001);}
else{
let n=P[b+11u];let tr=2.*s.x/n;var g=x;var v=0.;var i=0.;
if t==6u{let w=vec2(q.x,q.z*s.y);let f=atan2(w.y,w.x)*.1592;i=floor(f*36.);v=1.;g=x*(1.+.14*sin(f*6.28+1.3));q=vec3(length(w)-P[b+3u],q.y,0.);}
let m0=clamp(floor((q.x+s.x)/tr),0.,n-1.);let m1=min(m0+1.,n-1.);
let h0=(g*(m0+1.+v*pr(m0,i,n))+v*jt(b,m0,i,x))*.5;let h1=(g*(m1+1.+v*pr(m1,i,n))+v*jt(b,m1,i,x))*.5;
d=min(bx(q-vec3(tr*(m0+.5)-s.x,h0,0.),vec3(tr*.5,h0,s.z),0.),
bx(q-vec3(tr*(m1+.5)-s.x,h1,0.),vec3(tr*.5,h1,s.z),0.));}
return d;}
`;
// Density compute (+ `proj`: Newton-projects mesh vertices onto the zero set, writes gradient normals). Sign: negative = air, positive = rock, ~metres near the surface.
// u.d=(nx,ny,nz,primCount) u.o=(origin xyz, voxel). Mirrored by field.js evalDensityCPU.
export const DENS_WGSL = SDF + `
struct U{d:vec4<u32>,o:V4,n:V4} // n.xyz = the noise frame's origin: D for the great hall (its weathering is its own, the same in every maze), 0 for every room
@group(0)@binding(0) var<uniform> u:U;
@group(0)@binding(2) var<storage,read_write> D:array<f32>;
fn vn(p:V3)->f32{
let i=floor(p);let f=p-i;let w=f*f*(3.-2.*f);let b=vec3<i32>(i);
let a0=mix(mix(hs(b),hs(b+vec3(1,0,0)),w.x),mix(hs(b+vec3(0,1,0)),hs(b+vec3(1,1,0)),w.x),w.y);
let a1=mix(mix(hs(b+vec3(0,0,1)),hs(b+vec3(1,0,1)),w.x),mix(hs(b+vec3(0,1,1)),hs(b+vec3(1,1,1)),w.x),w.y);
return mix(a0,a1,w.z);}
fn fb(p:V3)->f32{
let w=vec3(vn(p*.31+vec3(11.5,3.2,7.7)),vn(p*.31+vec3(2.1,19.4,5.3)),vn(p*.31+vec3(8.8,1.7,13.9)))-.5;
let q=p+w*2.4;
return (vn(q*1.7)*.5+vn(q*3.9+vec3(5.))*.25+vn(q*8.3+vec3(9.))*.125)/.875-.5;}
fn sm(a:f32,b:f32,k:f32)->f32{let h=max(k-abs(a-b),0.);return min(a,b)-h*h*.25/max(k,.0001);}
fn dens(p:V3)->f32{
var d=64.;var zn=0.;
for(var i=0u;i<u.d.w;i=i+1u){
let b=i*12u;
if P[b]==5.{zn=max(zn,1.-length((p-vec3(P[b+4u],P[b+5u],P[b+6u]))/vec3(P[b+8u],P[b+9u],P[b+10u])));continue;}
let v=sd(b,p);let k=P[b+2u];
if P[b+1u]<.5{d=-sm(-d,v,k);}else{d=sm(d,v,k);}}
if abs(d)<1.5{let pn=p-u.n.xyz;let n=fb(pn);var z=clamp(zn,0.,1.);z=z*z*(3.-2.*z);d=d+n*(.012+1.2*z)+z*1.4*(vn(pn*.6+vec3(7.))-.5);}
return d;}
fn gr(p:V3,e:f32)->V3{
let k=vec2(1.,-1.);
return normalize(k.xyy*dens(p+k.xyy*e)+k.yyx*dens(p+k.yyx*e)+k.yxy*dens(p+k.yxy*e)+k.xxx*dens(p+k.xxx*e));}
@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) g:vec3<u32>){
if any(g>=u.d.xyz){return;}
D[g.x+u.d.x*(g.y+u.d.y*g.z)]=dens(u.o.xyz+V3(g)*u.o.w);}

@group(0)@binding(3) var<storage,read_write> V:array<u32>;
@compute @workgroup_size(64)
fn proj(@builtin(global_invocation_id) g:vec3<u32>){
if g.x>=u.d.x{return;}
let o=g.x*4u;
let p0=vec3(bitcast<f32>(V[o]),bitcast<f32>(V[o+1u]),bitcast<f32>(V[o+2u]));
let vx=f32(V[o+3u]>>24u)*.0065;var p=p0;
for(var i=0;i<3;i=i+1){p=p-gr(p,.05)*clamp(dens(p),-.3,.3);}
let dv=p-p0;let dl=length(dv);
if dl>.3{p=p0+dv/dl*.3;}
// feature point (dual-contouring QEF): 8 corner samples of the cell, each Newton-projected with its own normal; the least-squares
// intersection of their tangent planes puts arrises and corners on the true edge line. Skipped in weathering ZONEs (random normals).
var zw=0.;for(var i=0u;i<u.d.w;i=i+1u){let b=i*12u;if P[b]==5.{zw=max(zw,1.-length((p-vec3(P[b+4u],P[b+5u],P[b+6u]))/vec3(P[b+8u],P[b+9u],P[b+10u])));}}
if zw<.02{
var M=mat3x3<f32>(vec3(0.),vec3(0.),vec3(0.));var rb=vec3(0.);
for(var k=0u;k<8u;k=k+1u){
var q=p+(vec3(f32(k&1u),f32((k>>1u)&1u),f32(k>>2u))*2.-1.)*.14;
for(var j=0;j<2;j=j+1){q=q-gr(q,.03)*clamp(dens(q),-.3,.3);}
let n=gr(q,.03);M=M+mat3x3<f32>(n*n.x,n*n.y,n*n.z);rb=rb+n*dot(n,q);}
M=M+mat3x3<f32>(vec3(.3,0.,0.),vec3(0.,.3,0.),vec3(0.,0.,.3));
let r=rb+p*.3;let c0=M[0];let c1=M[1];let c2=M[2];let dt=dot(c0,cross(c1,c2));
let x=vec3(dot(r,cross(c1,c2)),dot(r,cross(c2,c0)),dot(r,cross(c0,c1)))/dt;
let dd=x-p;let dn=length(dd);p=p+dd*min(1.,.2/max(dn,1e-6));}
let dc=p-p0;let lc=length(dc);if lc>vx{p=p0+dc/lc*vx;}
V[o]=bitcast<u32>(p.x);V[o+1u]=bitcast<u32>(p.y);V[o+2u]=bitcast<u32>(p.z);
var bi=0u;var bd=1e9;
for(var i=0u;i<u.d.w;i=i+1u){let b=i*12u;if P[b]==5.{continue;}bd=min(bd,abs(sd(b,p)));}
for(var i=0u;i<u.d.w;i=i+1u){let b=i*12u;if P[b]==5.{continue;}if abs(sd(b,p))<=bd+.002{bi=i;}}
V[o+3u]=(pack4x8snorm(vec4(-gr(p,.12),0.))&0xFFFFFFu)|(bi<<24u);}
`;
// Detail volume baked at load: 64^3 rgba16f tileable value noise, 4 independent channels, one dispatch per mip (octaves above the level's resolution dropped, so far mips are band-limited, not aliased).
export const TEX_WGSL = `
@group(0)@binding(0) var o:texture_storage_3d<rgba16float,write>;
@group(0)@binding(1) var<uniform> k:vec4<u32>;
fn hu(x:u32)->u32{var h=x*747796405u+2891336453u;h=((h>>((h>>28u)+4u))^h)*277803737u;return (h>>22u)^h;}
fn lat(i:vec3<u32>,m:u32,s:u32)->f32{let w=i%vec3<u32>(m);return f32(hu(hu(hu(w.x+s*131u)^(w.y+7u))^(w.z+13u))>>8u)/16777216.;}
fn tn(p:vec3<f32>,m:u32,s:u32)->f32{
let q=p*f32(m);let i=floor(q);let f=q-i;let w=f*f*(3.-2.*f);let b=vec3<u32>(i);
let a=mix(mix(lat(b,m,s),lat(b+vec3(1u,0u,0u),m,s),w.x),mix(lat(b+vec3(0u,1u,0u),m,s),lat(b+vec3(1u,1u,0u),m,s),w.x),w.y);
let c=mix(mix(lat(b+vec3(0u,0u,1u),m,s),lat(b+vec3(1u,0u,1u),m,s),w.x),mix(lat(b+vec3(0u,1u,1u),m,s),lat(b+vec3(1u,1u,1u),m,s),w.x),w.y);
return mix(a,c,w.z);}
@compute @workgroup_size(4,4,4)
fn g(@builtin(global_invocation_id) id:vec3<u32>){
let r=k.x;if any(id>=vec3<u32>(r)){return;}
let p=(vec3<f32>(id)+.5)/f32(r);
var c=vec4(0.);
for(var h=0u;h<4u;h=h+1u){
var a=0.;var t=0.;var w=1.;var m=2u;
for(var q=0u;q<5u;q=q+1u){if m*2u<=r{a=a+w*tn(p,m,h*17u+q*5u+1u);t=t+w;}w=w*(.55+.05*f32(h));m=m*2u;}
c[h]=clamp((select(a/t,.5,t<.001)-.5)*1.8+.5,0.,1.);}
textureStore(o,id,c);}
`;
// Solid surface pass: procedural masonry. Vertex pulling: each triangle carries the ids of its 3 vertices' prims (flat, packed 8 bits each);
// the fragment picks the nearest of those 3 prims by evaluating their SDFs at the pixel, so a prim seam is a pixel-exact line on the real edge.
// The prim only chooses the joint frame (planar / cylindrical / voussoir); every tint, grain, moss and stain term is a continuous WORLD-space field.
// u.moon.xyz = unit vector TOWARD the moon, u.mc = moon light colour, u.amb.xyz = cold ambient, u.amb.w = fog density, u.fog = clear colour. The sector's first ZONE record and record count are in the sg uniform.
const UD = `
struct U{vp:mat4x4<f32>,cam:V4,moon:V4,mc:V4,amb:V4,fog:V4,lm:mat4x4<f32>,F:V4,R:V4,Q:V4,lh:mat4x4<f32>,hf:V4,af:V4} // lh = the set piece's own shadow map matrix (binding 16), hf = the hall + undercroft cell box (x0,z0,x1,z1; empty while the hall is not drawable: the west-end terms hkf / rt / plg / hbw), af = the ARENA's footprint box (same layout, empty until the arena is drawn): a world position inside hf OR af samples the set-piece map (inh), every other the maze map (lm, binding 8). 352 B: af at byte 336
// Per-sector grid data (quality.js sgData + render.js): o = grid origin xyz + first ZONE record, s = box size m xyz + record count, h = half a density texel in uv, k.x = the room's slot in the room-params buffer RP.
struct SG{o:V4,s:V4,h:V4,k:V4}
@group(0)@binding(15) var<uniform> sg:SG;
fn gp(p:V3)->V3{return (p-sg.o.xyz)/sg.s.xyz;}
`;
// Height fog optical depth along a view ray (shared by the post pass and the firefly vertex shader).
const FG = `
const FB=.14; // height fog: density at floor (1/m) and its exponential fall-off per metre of height
fn ss(a:f32,b:f32,x:f32)->f32{return smoothstep(a,b,x);} // scalar alias (saves bytes)
const LB=${+BOT.toFixed(2)}; // rooms.js BOT: the bottom of the ground level's grid (its rock). Below it is the LOWER level
fn lw(y:f32)->f32{return ss(LB,LB+.5,y);} // moon weight by height: 0 at and below LB (no moon under the rock: the shadow map holds no roof over a lower room), 1 from LB + .5 (the lowest ground floor is -.25)
fn fgy(y:f32)->f32{return y+${-LH}.*(1.-ss(${LH + LOW_CEIL},LB,y));} // fog height: y itself from LB up (the ground level, bit for bit); below, the height above the lower level's own floor datum (+|LH| from the lower ceiling down, a ramp up the stair)
fn ftau(y0:f32,ey:f32,t:f32,dn:f32)->f32{let k=FB*ey*t;return dn*exp(-FB*fgy(y0))*t*select((1.-exp(-k))/k,1.,abs(k)<.001)*t*t/(t*t+196.);}
fn hka()->f32{let c=u.cam.xz;return step(u.af.x,u.af.z)*(1.-ss(0.,1.5,length(max(max(u.af.xy-c,c-u.af.zw),vec2(0.)))));} // the camera-in-arena factor: 1 inside the drawn arena's footprint, 0 beyond 1.5 m outside it. v1 has ONE look for the hall, the undercroft and the arena, so every camera-level term takes max(hkf(), hka()) (the hall's west cross-fade is hkf alone, untouched); hka alone also takes v1's x > 27.5 fog factor .25 (v1 shaders.js:133)
fn hku()->f32{return ss(0.,1.5,u.cam.x-u.cam.w);} // the camera-past-the-hall factor: u.cam.w = the world x of v1's hall-local 27.5 (render.js; 1e9 while no hall is drawn), a 1.5 m ramp instead of v1's hard step (shaders.js:133, :428): fog x .25 and sky x .4 in the undercroft and the arena alike (max with hka: one factor, never twice)
fn hkf()->f32{let c=u.cam.xz;return step(u.hf.x,u.hf.z)*(1.-ss(0.,1.5,length(max(max(u.hf.xy-c,c-u.hf.zw),vec2(0.)))));} // the camera-in-hall factor (shared by the sky and the post pass): 1 inside the drawn hall's footprint, falling to exactly 0 over 1.5 m outside it (light.js HALL_BLEND); screen-space terms blend to v1's hall values by it
`;
export const SOLID_WGSL = SDF + UD + FG + `
// moon = dir, mc = moon colour, amb = sky colour, fog = (pool centre xyz, bounce), lm = moon view-projection (the baked shadow map), F/R/Q = sky ray basis (F.w = rad per pixel).
@group(0)@binding(0) var<uniform> u:U;
@group(0)@binding(8) var SM:texture_depth_2d;
@group(0)@binding(16) var SMH:texture_depth_2d;
@group(0)@binding(9) var CS:sampler_comparison;
@group(0)@binding(10) var DT:texture_3d<f32>;
@group(0)@binding(11) var SC:sampler;
@group(0)@binding(12) var OP:texture_3d<f32>;
@group(0)@binding(2) var T:texture_3d<f32>;
@group(0)@binding(3) var S:sampler;
@group(0)@binding(4) var<storage,read> I:array<u32>;
@group(0)@binding(5) var<storage,read> VB:array<u32>;
// Room params (render.js): RP[0] = (rock top y, slots, fireflies per slot, motes per slot); slot k = 9 vec4 from 1+9k: 0 lit patch centre | half x, 1 roof opening | half z, 2 floor y, ceiling y, room seed, flags (1 live, +2 END court, +4 main path), 3 sigil pos | seed, 4 sigil normal | size, 5 firefly centre | spread (0 = none), 6 cell box x0 z0 x1 z1, 7 growth seed, kind, density, 8 guide sigil pos | code (0 none, 1+atan2(n.z,n.x) mod 2pi a wall, 9 the floor).
@group(0)@binding(13) var<storage,read> RP:array<V4>;
fn rb()->u32{return 1u+u32(sg.k.x)*9u;}
fn arn()->bool{return (u32(RP[rb()+2u].w)&16u)>0u&&sg.o.x-RP[rb()].x-6.3>60.;} // this draw is the ARENA part (v1 shaders.js: sg.o.x > 60, the sector's origin in v1's hall-local frame: the sg origin minus the hall's D, the pool anchor minus light.js POOL): the part's own test, so the 0.5 m of arena mesh before its footprint box (the ramp) takes the arena terms too
fn rt(w:V3)->f32{let B=1u+u32(RP[0].y)*9u;let c=RP[B+6u];return select(RP[0].x,RP[B+2u].x+14.25,RP[B+2u].w>.5&&w.x>=c.x&&w.x<=c.z&&w.z>=c.y&&w.z<=c.w);} // the shaft roof plane (the header's RP[0].x convention, +.25 is added by the user) at a world position: inside the drawn hall's cell box the hall's (nave floor + 14.25), elsewhere the maze's
struct V{@builtin(position) p:V4,@location(0) w:V3,@location(1) @interpolate(perspective,centroid) n:V3,@location(2) @interpolate(flat) m:u32}
@vertex fn vs(@builtin(vertex_index) k:u32)->V{
var o:V;let v=I[k]*4u;let t=k/3u*3u;
let p=vec3(bitcast<f32>(VB[v]),bitcast<f32>(VB[v+1u]),bitcast<f32>(VB[v+2u]));
o.p=u.vp*vec4(p,1.);o.w=p;o.n=unpack4x8snorm(VB[v+3u]).xyz;
o.m=(VB[I[t]*4u+3u]>>24u)|((VB[I[t+1u]*4u+3u]>>24u)<<8u)|((VB[I[t+2u]*4u+3u]>>24u)<<16u);return o;}
fn hu(x:u32)->u32{var h=x*747796405u+2891336453u;h=((h>>((h>>28u)+4u))^h)*277803737u;return (h>>22u)^h;}
fn hr(a:f32,b:f32,c:f32)->f32{return f32(hu(hu(hu(bitcast<u32>(a+0.))^bitcast<u32>(b+0.))+bitcast<u32>(c+0.))>>8u)/16777216.;}
fn bj(k:f32,s:f32,a:f32)->f32{return k+a*(hr(k,s,1.)-.5);}
// Running bond in (u,v) metres: block length L.x, course height L.y, irregular (courses, lengths, rare giants and small fillers). Returns (distance to nearest joint, block hash, local u, local v).
fn bond(q:V2,L:V2,s:f32)->V4{
let t=q.y/L.y;let j0=floor(t);var j=j0;
if t<bj(j0,s,.85){j=j0-1.;}else if t>=bj(j0+1.,s,.85){j=j0+1.;}
let lo=bj(j,s,.85);let hi=bj(j+1.,s,.85);
let Lc=L.x*(.7+.7*hr(j,s,2.))*(1.+.9*step(.86,hr(j,s,4.)));
let x=q.x/Lc+hr(j,s,3.)*9.;let i0=floor(x);var i=i0;let s2=s*3.1+j*.37;
if x<bj(i0,s2,.85){i=i0-1.;}else if x>=bj(i0+1.,s2,.85){i=i0+1.;}
let l2=bj(i,s2,.85);let h2=bj(i+1.,s2,.85);
return vec4(min(min(t-lo,hi-t)*L.y,min(x-l2,h2-x)*Lc),hr(i,j,s+5.),select((x-(l2+h2)*.5)*Lc,0.,L.x>1e3),select((t-(lo+hi)*.5)*L.y,0.,L.y>1e3));}
// Broken-stone cells for rubble and breach rock: (distance to cell border, cell hash).
fn vor(p:V3)->V2{
let ip=floor(p);let fp=p-ip;var d1=9.;var d2=9.;var id=0.;
for(var z=-1;z<2;z=z+1){for(var y=-1;y<2;y=y+1){for(var x=-1;x<2;x=x+1){
let g=vec3(f32(x),f32(y),f32(z));let c=ip+g;
let r=g+vec3(hr(c.x,c.y,c.z),hr(c.y,c.z,c.x+3.),hr(c.z,c.x,c.y+7.))-fp;let d=dot(r,r);
if d<d1{d2=d1;d1=d;id=hr(c.x,c.y,c.z+11.);}else if d<d2{d2=d;}}}}
return vec2((sqrt(d2)-sqrt(d1))*.5,id);}
// Detail volume tap at scale s; the LOD comes from the world-position footprint (geometric mean of both screen axes: no grazing smear, continuous across prim seams).
var<private> G:f32;
const AMBK=${LOW_AMB}; // sky ambient factor below the ground level (light.js LOW_AMB; lw ramps it in over the stair top); 1 = unchanged
const GLOWK=1.6; // fungi light on stone and plants
// Trilinear is only C0: where a texel spans several pixels the slope (dpdx of a height read here) jumps at every texel edge and the bump shading stairs. Smoothstepping the fraction makes the field C1.
fn tx(p:V3,s:f32)->V4{let lv=clamp(G+log2(s),0.,6.);let n=64./exp2(floor(lv));let q=p*s*n+.5;let i=floor(q);let f=q-i;return textureSampleLevel(T,S,(i+f*f*(3.-2.*f)-.5)/n,lv);}
// Dampness 0..1: strongest in the weathering ZONE records (breach, shaft).
fn damp(p:V3)->f32{
var z=0.;
for(var i=u32(sg.o.w);i<u32(sg.s.w);i=i+1u){let b=i*12u;if P[b]>4.5{z=max(z,1.-length((p-vec3(P[b+4u],P[b+5u],P[b+6u]))/vec3(P[b+8u],P[b+9u],P[b+10u])));}}
z=clamp(z,0.,1.);return z*z*(3.-2.*z);}
// Moss cover 0..1: damp under the breach, on the north (-z) faces, in joints/cracks, at bases and on upper ledges; the floor only in joints and wet patches.
// nz=(patch noise, ragged-edge noise); o = openness/occlusion (1 now; the light slice multiplies its AO in); j = joint-ness 0..1.
fn mossM(p:V3,n:V3,d:f32,nz:V2,o:f32,j:f32)->f32{
let top=ss(.5,.95,n.y);let fl=top*(1.-ss(.1,.4,p.y));let vt=1.-top;
let hl=(u32(RP[rb()+2u].w)&16u)>0u;let h1=hr(RP[rb()+2u].z,3.,9.);let h2=hr(RP[rb()+2u].z,5.,9.);let h=1.-ss(0.,2.,p.y);let g=.5*d+.22*ss(-.3,.9,-n.z)*vt+.62*h*h*vt+.4*(top-fl)+select(.1+.5*h1,.5,hl)*j*(1.-.5*fl)+.3*h*(1.-ss(1.5,6.,length(p.xz-RP[rb()].xz)))*select(1.,0.,hl)+fl*select(.12*ss(.54,.68,nz.x)*(.3+.7*h2),.25*ss(.48,.62,nz.x),hl); // the great hall (hl, flag 16) takes v1's joint, floor-edge and no pool-wall terms
return ss(0.,.5,g+MX+(nz.x-.5)*1.7+(nz.y-.5)*1.1-.66-.5*sg.h.w-(1.-o)*.7);}
// Floor puddles: x = puddle (flat floor, more under the breach), y = wet halo (darkened ring). nz = low-frequency noise.
fn wetM(p:V3,n:V3,d:f32,nz:f32,j:f32,mo:f32)->V2{
let u0=sg.h.w*step(sg.h.w,.5);let k8=(u32(RP[rb()+2u].w)&8u)>0u;let fl=ss(.86,.96,n.y)*(1.-ss(.15,.35,p.y-3.3*u0-select(0.,RP[rb()].y,(u32(RP[rb()+2u].w)&16u)>0u&&u0>0.)))*select(1.,step(p.y,RP[rb()+2u].x-.1),k8); // the undercroft floor (lift .45) lies at 1.5 m in v1's frame (+ the hall's D.y here: the pool anchor's y): wetter there; flag 8 (the cistern): the sunk basin floor is all water, its causeway and rim dry
let hl=(u32(RP[rb()+2u].w)&16u)>0u;let hbx=RP[rb()+6u];let th=select(select(.81+.14*(hr(RP[rb()+2u].z,4.,9.)-.5),.69,hl)-.5*u0-.2*d-.1*j+.3*(1.-ss(select(1.,5.,hl),select(4.5,13.,hl),length(p.xz-RP[rb()].xz)))+.3*ss(.1,.45,mo)+.05*ss(6.,7.5,abs(p.z-(hbx.y+hbx.w)*.5))*select(0.,1.,hl),-1.,k8); // hl: the great hall's v1 puddle base, radius and wall-side term (its z 0 = the cell's mid z) // moonlit floor stays dry
return vec2(ss(th-.04,th+.24,nz),ss(th-.24,th,nz))*fl;}
fn bump(n:V3,p:V3,g:V2)->V3{
let dx=dpdx(p);let dy=dpdy(p);let r1=cross(dy,n);let r2=cross(n,dx);let det=dot(dx,r1);
var sl=sign(det)*(g.x*r1+g.y*r2)/max(abs(det),1e-12);
let l=length(sl);if l>1.4{sl=sl*1.4/l;}
return normalize(n-sl);}
// ---- light helpers. PX = pixel (shadow-kernel rotation).
var<private> PX:V2;
// Baked moon shadow: 8 rotated hardware-PCF taps (soft edge), q = receiver already pushed along its normal.
fn msh(q:V3)->f32{return msb(q,0.);}
fn ina(w:V3)->bool{return w.x>=u.af.x&&w.x<=u.af.z&&w.z>=u.af.y&&w.z<=u.af.w;} // inside the drawn arena's footprint box
fn inh(w:V3)->bool{return (w.x>=u.hf.x&&w.x<=u.hf.z&&w.z>=u.hf.y&&w.z<=u.hf.w)||ina(w);} // inside the drawn hall + undercroft box (the rt() test) or the arena's box: the set piece's own shadow map, else the maze's
fn sx(h:bool,uv:V2,z:f32)->f32{if h{return textureSampleCompareLevel(SMH,CS,uv,z);}return textureSampleCompareLevel(SM,CS,uv,z);}
fn msb(q:V3,b:f32)->f32{
let h=inh(q);var M=u.lm;if h{M=u.lh;}let c=M*vec4(q,1.);let uv=vec2(c.x*.5+.5,.5-c.y*.5);var kr=vec2(1.);if h{kr=vec2(${HALL_PEN[0]},${HALL_PEN[1]})*vec2(length(vec3(M[0].x,M[1].x,M[2].x)),length(vec3(M[0].y,M[1].y,M[2].y)))*(.5/.0052);} // the hall's kernel: v1's world-space radius (light.js HALL_PEN, metres along the two map axes) on the hall's own map scale; the maze keeps .0052 (x1)
if TQ.w>.5&&(c.z<0.||any(abs(c.xy)>vec2(1.))){return 1.;} // GIANT: above / outside the set-piece window the static map has nothing valid for a giant fragment: lit (v1 shaders.js:207); the giant's own map decides (gz)
let rot=6.28*fract(sin(dot(PX,vec2(12.9898,78.233)))*43758.5);var s=0.;
for(var k=0;k<6;k=k+1){let a=f32(k)*2.4+rot;s=s+sx(h,uv+vec2(cos(a),sin(a))*sqrt((f32(k)+.5)/6.)*.0052*kr,c.z-.0009-b);}
return s/6.*step(abs(c.x),1.)*step(abs(c.y),1.)*step(0.,c.z)*step(c.z,1.)*lw(q.y);} // lw: no moon below the ground level's rock (a lower room has no roof in the map); 0 (in shadow) outside the window: the sampler clamps to the edge texel and a point nearer the moon than the box reads as lit, so the surfaces the window does not cover (the hall seen from the maze, the maze seen from the hall) get no moon instead of a random one; every maze surface is inside the maze window, where this is 1
// Density field (r16f copy of the room's field): negative = air, magnitude ~ distance to rock.
fn dd(q:V3)->f32{return textureSampleLevel(DT,SC,gp(q)+sg.h.xyz,0.).r;}
var<private> GL:V4; // the last occ() texel: zenith, moon, teal glow, violet glow
fn glc(g:V4)->V3{return vec3(.22,.82,.72)*g.b+vec3(.65,.2,1.)*g.a;} // fungi light colour (x GLOWK where used)
fn hbw(p:V3)->f32{let hx=RP[rb()+6u].x;return select(0.,ss(hx+.3,hx+3.7,p.x)*max(1.-step(13.4,abs(p.z-RP[rb()].z-3.6)),step(hx+88.,p.x)),(u32(RP[rb()+2u].w)&16u)>0u);} // (the skin cut ends at hall-local x 61: the arena, z -40 .. 41, is all v1-lit) hb: the weight of v1's LIGHTING on a stone fragment: 0 for every maze fragment (the flag), for the hall's the entrance-passage ramp (0 at the seam, 1 from the nave face) times 0 on its outer north / south skins (hall-local |z| >= 13.4; local z = world z - D.z, D = pool - (-6.3, 0, -3.6)): the skin outdoors is lit like the maze, the tunnel meets the nave without a step. The texture / detail terms stay on the flag
// x = contact occlusion (field marched along the normal), y = sky openness, z = the moon cone alone (also gates shadow-map leaks at thin corners). The two cones are baked at load (light.js bakeOpen, rg8 3D, quality.js OPEN_STEP), one trilinear tap just off the surface.
fn occ(p:V3,n:V3)->V3{
var a=0.;var h=.18;
for(var i=0;i<4;i=i+1){a=a+(1.-clamp(-dd(p+n*h)/h,0.,1.))*(.4-.1*f32(i));h=h*2.2;}
let o=textureSampleLevel(OP,SC,gp(p+n*.6),0.);GL=o;
return vec3(mix(max(1.-1.2*a,.06),1.-.85*a,hbw(p)),max(o.x,o.y),o.y);} // hbw: the great hall's contact occlusion is v1's (97kb-giant shaders.js:217), not the maze retune, faded in along its entrance passage
// ---- sigils: one per room, carved on a real surface (rooms.js placeSigil: a wall; END: a ring of 8 on the dais, radius 3 around the court centre, glyph seed = room seed + k), each a mute carved glyph from its seed. A seed hash picks one of four constructions (so the END ring differs from seed to seed): five open spiral arms with a quarter missing; a crescent (seeded radius, opening and rotation) with a dot; a stem with branches leaning outward, different on each side; a winding chain of four dots joined by lines. Seeded parameters inside each; no letters, no mirror axis, no centre mark. sgl = distance to the nearest line in glyph units (9 = off the face; the depth and facing cut-offs are smooth); c = (position, size), f = (surface normal, seed); size 0 = none.
fn sar(v:V2,r:f32,a:f32,w:f32)->f32{let g=abs(fract((atan2(v.y,v.x)-a)/6.2832+.5)-.5)*6.2832;let k=max(g,w);return length(length(v)*vec2(cos(g),sin(g))-r*vec2(cos(k),sin(k)));}
fn sgm(p:V2,a:V2,b:V2)->f32{let l=b-a;return length(p-a-l*clamp(dot(p-a,l)/dot(l,l),0.,1.));}
fn cp(s:f32,k:f32)->V2{let a=6.283*(k*.22+.1*hr(s,k,6.)+hr(s,7.,6.));return(.35+.55*hr(s,k,7.))*vec2(cos(a),sin(a));}
fn sgl(p:V3,c:V4,f:V4,n:V3)->f32{
let r=p-c.xyz;let tx=select(vec3(-f.z,0.,f.x),vec3(1.,0.,0.),f.y>.5);let q=vec2(dot(r,tx),dot(r,cross(tx,f.xyz)))/max(c.w,.001);var d=9.;
if c.w>0.&&max(abs(q.x),abs(q.y))<1.2{
let s=f.w;let w=floor(hr(s,9.,1.)*4.);let e=length(q);let g=atan2(q.y,q.x);
if w<1.{let a=g/1.2566+hr(s,3.,3.);let k=floor(a);let h=hr(s,k,1.);d=select(abs(e-.4-.2*hr(s,0.,0.)-.45*pow(a-k,.7+.8*hr(s,2.,2.))+.07*h),9.,h<.25);}
else if w<2.{let a=6.283*hr(s,2.,2.);let r=.35+.55*hr(s,1.,2.);d=min(sar(q,r,a,.6+1.2*hr(s,3.,2.)),length(q-vec2(cos(a),sin(a))*r*(.2+.5*hr(s,4.,2.)))-.1);}
else if w<3.{let o=hr(s,1.,4.)-.5;let a=q.x-o-.3*sign(o);let u=abs(a);let L=select(0.,.5,a<0.);let v=(q.y-u*(.5+L))/.46+L;let k=floor(v+.5);d=min(select(9.,abs(v-k)*.35,u<.2+.9*hr(s,k,5.+L)),select(9.,u,q.y<hr(s,3.,5.)));}
else{let a0=cp(s,0.);let a1=cp(s,1.);let a2=cp(s,2.);let a3=cp(s,3.);d=min(min(sgm(q,a0,a1),sgm(q,a1,a2)),min(sgm(q,a2,a3),min(min(length(q-a0),length(q-a1)),min(length(q-a2),length(q-a3)))-.1));}
d=max(d,.32-length(q))+4.*(ss(.2,.3,abs(dot(r,f.xyz)))+1.-ss(.7,.9,dot(n,f.xyz)));}
return d;}
// the guide sigil: ONE fixed motif in every room (a ring with a notch at the top and a short tick inside it, radius .72 of its glyph size .4), same frame, depth and facing cut-offs as sgl; k = (pos, code): 0 none, 1+heading of a wall normal, 9 the floor.
fn sgg(p:V3,m:V3)->f32{let k=RP[rb()+8u];let a=k.w-1.;let f=select(vec3(cos(a),0.,sin(a)),vec3(0.,1.,0.),k.w>8.);let r=p-k.xyz;let tx=select(vec3(-f.z,0.,f.x),vec3(1.,0.,0.),f.y>.5);let q=vec2(dot(r,tx),dot(r,cross(tx,f)))/.4;
return select(9.,max(min(sar(q,.72,1.5708,.5),sgm(q,vec2(0.,.62),vec2(0.,.38))),.32-length(q))+4.*(ss(.2,.3,abs(dot(r,f)))+1.-ss(.7,.9,dot(m,f))),k.w>.5&&max(abs(q.x),abs(q.y))<1.2);}
fn sgr(p:V3,m:V3)->f32{
let B=rb();let a=RP[B+3u];let n=RP[B+4u];let c=vec4(a.xyz,n.w);let E=(u32(RP[B+2u].w)&2u)>0u;var d=sgl(p,c,vec4(n.xyz,a.w),m);
if E&&abs(p.y-a.y)<.9{for(var i=1;i<8;i=i+1){let t=f32(i)*.7854;let od=(i&1)==1;let cs=vec2(cos(t),sin(t));let ct=select(3.4*round(cs),2.4*sign(cs),od);let an=(f32(i)+select(4.,3.,od))*.7854;let nn=round(vec2(cos(an),sin(an)));d=min(d,sgl(p,vec4(a.x-3.2+ct.x+.2*nn.x,a.y-select(0.,.5,i==6),a.z+ct.y+.2*nn.y,n.w),vec4(nn.x,0.,nn.y,a.w+f32(i)),m));}}
d=min(d,sgg(p,m));d=d*select(1.,.7,E);return d;}
@fragment fn fs(i:V)->@location(0) V4{
PX=i.p.xy;let p=i.w;var n=normalize(i.n);let d=p-u.cam.xyz;
let hl=(u32(RP[rb()+2u].w)&16u)>0u;let pL=p-select(vec3(0.),RP[rb()].xyz-vec3(-6.3,0.,-3.6),hl); // pL: the position the procedural stone is keyed on (masonry bond, rubble cells): the hall's LOCAL frame (world - D, D from its params block: the pool anchor minus light.js POOL), so the hall is the same stone in every maze; = p for every room
let fx=length(dpdx(p));let fy=length(dpdy(p));let fw=max(fx,fy);G=log2(sqrt(fw*sqrt(fx*fy))*64.+1e-6);
// per-pixel prim: of the triangle's 3 vertex prims, the highest index (latest record wins) within 2 mm of the nearest surface (stable on coincident faces)
var sc=vec3(0.);var bi=0u;
for(var s=0u;s<3u;s=s+1u){sc[s]=abs(sd(((i.m>>(s*8u))&255u)*12u,p));}
let bk=min(sc.x,min(sc.y,sc.z))+.002;var mi=0u;
for(var s=0u;s<3u;s=s+1u){let c=(i.m>>(s*8u))&255u;if sc[s]<=bk&&c>mi{mi=c;}}
bi=mi;
let pk=f32(bi)+select(0.,select(0.,1.,bi>44u),hl); // pk: the masonry seed (bond, narrow-face hash): the hall's v1 prim index (v1's two vestibule prims, 44 and 45, are the hall's ONE entrance prim 44, so every later prim sits one index higher in v1; hall.test.mjs pins the map)
// base normal per pixel: gradient of the picked prim's own SDF (flat faces are flat, arrises are pixel-exact lines whatever the mesh does);
// the interpolated vertex normal is kept inside fillets (another candidate prim within 0.07 m, the 0.05 fillet band) and weathering ZONEs.
let dm=damp(p);
var o2=1e3;for(var s=0u;s<3u;s=s+1u){if ((i.m>>(s*8u))&255u)!=bi{o2=min(o2,sc[s]);}}
var na=vec3(0.);
{let b2=bi*12u;let e=.02;let kk=vec2(1.,-1.);
na=normalize(kk.xyy*sd(b2,p+kk.xyy*e)+kk.yyx*sd(b2,p+kk.yyx*e)+kk.yxy*sd(b2,p+kk.yxy*e)+kk.xxx*sd(b2,p+kk.xxx*e))*select(1.,-1.,P[b2+1u]>.5);
n=normalize(mix(na,n,max(1.-ss(.04,.07,o2),ss(0.,.15,dm))));}
// ---- masonry frame from the prim record
let b=bi*12u;let t=u32(P[b]);let ax=u32(P[b+3u]);let cc=vec3(P[b+4u],P[b+5u],P[b+6u]);let sz=vec3(P[b+8u],P[b+9u],P[b+10u]);
let ln=p-cc;let an=abs(n);
var q=vec2(0.);var L=vec2(1e4);var sk=pk;var fr=0.;var ee=1e4;var rub=0.;
if t==0u||t==4u||t==6u{
var fa=0u;if an.y>an.x&&an.y>an.z{fa=1u;}else if an.z>an.x{fa=2u;}
var ext=vec2(2.*sz.z,2.*sz.y);q=vec2(pL.z,pL.y);L=select(vec2(2.7,1.),vec2(1.4,.55),sg.h.w>.4||(arn()&&pL.x<86.&&abs(pL.z+6.3)<2.3&&pL.y<9.5)); // v1 shaders.js:250: the vomitorium ramp takes the corridor's block scale
if fa==1u{q=pL.xz;ext=2.*sz.xz;L=vec2(3.4,2.6);}else if fa==2u{q=pL.xy;ext=2.*sz.xy;}
if ext.x<1.5{L.x=1e4;}if ext.y<1.2{L.y=1e4;}
sk=f32(fa*2u)+step(0.,n[fa]);}
else if t==1u||t==2u{
var m=ln;var an2=an.x;if ax==0u{m=ln.yzx;}else if ax==1u{m=ln.xzy;an2=an.y;}else{an2=an.z;}
fr=select(0.,32.,an2>.7)+select(0.,16.,m.y>=0.&&m.x<0.);let ang=atan2(m.y,m.x);let rm=select(sz.x,(sz.x+sz.y)*.5,t==2u);
if t==2u{q=vec2(ang*rm,m.z);L=select(vec2(1.1,1e4),vec2(.5,.6),sg.h.w>.4);}
else if an2>.7{q=m.xy;}
else if sz.x<1.5{q=vec2(ang*sz.x,m.z);ee=sz.z-abs(m.z);}
else{q=vec2(ang*sz.x,m.z);L=select(vec2(2.4,1.5),vec2(.7,.8),abs(sg.h.w-.45)<.1);}}
else if t==3u{let v=vor(pL/.7);ee=v.x*.7+.012;sk=v.y*97.;rub=1.;n=normalize(n+(vec3(hr(sk,1.,1.),hr(sk,2.,1.),hr(sk,3.,1.))-.5)*.6*ss(0.,.1,ee));}
let seam=fwidth(pk*64.+sk+fr)>0.; // masonry frame (prim, box face, cylinder cap/side, rubble cell) changes inside this 2x2 quad
var bd=vec4(1e4,hr(sk,1.,2.),0.,0.);
if rub>.5{bd=vec4(ee,hr(sk,5.,9.),0.,0.);}
else{bd=bond(q,L*select(vec2(1.05+.9*hr(RP[rb()+2u].z,1.,5.),.9+.9*hr(RP[rb()+2u].z,2.,5.)),vec2(1.),hl),sk);bd.x=min(bd.x,ee);if L.x>1e3&&L.y>1e3{bd.y=hr(pk,3.,4.);}}
let one=select(1.,.25,L.x>1e3&&L.y>1e3);
let pw=fw/max(RP[rb()+4u].w,.1);let gs=(1.-ss(.05,.12+pw*1.5,sgr(p,n)))*(1.-ss(.1,.4,pw));
n=bump(n,p,vec2(dpdx(gs),dpdy(gs))*-.06);
let c=shade(p,n,d,fw,bd,one,seam,dm,1.-.3*gs,select(1.,select(.8,.5,hl),t==3u));
var sw=0.;if gs>.01{sw=msh(p+n*.05)*max(dot(n,u.moon.xyz),0.);}
return vec4(c.rgb+u.mc.rgb*vec3(.3,.45,.6)*(gs*.15+gs*(1.-gs)*1.6)*sw*.4,c.a);}
// Shared stone shading: the hall and every instanced block call this, so rubble matches the masonry. bd=(joint distance, block hash, local u, local v), ao scales albedo (contact grounding).
fn shade(p:V3,n0:V3,d:V3,fw:f32,bd:V4,one:f32,seam:bool,dm:f32,ao:f32,mr:f32)->V4{
var n=n0;let dist=length(d);
let hD=select(vec3(0.),RP[rb()].xyz-vec3(-6.3,0.,-3.6),(u32(RP[rb()+2u].w)&16u)>0u);let pq=p-hD; // pq: the procedural position (detail volume, heights): the hall's local frame (world - D), p itself for every room
// ---- detail volume: world-space only (domain-warped, rotated per octave so nothing tiles visibly)
let pt=select(pq,TQ.xyz,TQ.w>.5);let sA=tx(pt,.09);let pw=pt+(sA.rgb-.5)*.9;let pr=vec3(pw.x*.8+pw.z*.6,pw.y,pw.z*.8-pw.x*.6);
let fg=u32(RP[rb()+2u].w);let hl=(fg&16u)>0u;let sB=tx(pw,select(.7+.5*hr(RP[rb()+2u].z,8.,5.),.9,hl));let sC=tx(pr.zyx,4.1);let sD=tx(pr.yzx,17.);let sE=tx(vec3(pw.x,pw.y*.2,pw.z),.8);
// joints: chipped, rounded edges, recessed dark groove
let amp=1./(1.+fw*18.);let rk=1.-ss(.6,1.,mr);
let aC=1.-ss(.003,.013,fw);
let aD=1.-ss(.0007,.0035,fw);// finest grain fades out once it nears the pixel size: its slope comes from 2x2-quad derivatives and stairs the speckle
let flr=ss(.86,.96,n.y)*(1.-ss(.15,.35,pq.y));
let e2=max(bd.x+(sB.g-.5)*.09+(sC.g-.5)*.06+(sD.g-.5)*.03*aD,0.);
let gd=1.-ss(.006+.02*flr,.03+.03*flr+fw,e2);
let ch=(1.-ss(.02,.12,e2))*ss(.35,.7,sB.a)*select(1.,0.,seam);
var hf=-select(.07,.04,hl)*(1.-ss(0.,.07,e2))*amp-ch*.03*amp*(1.-gd);
var hc=(sB.r-.5)*.025*amp*(1.+flr)+(sC.r-.5)*.03*amp*aC+(sD.r-.5)*(.007+.012*rk)*amp*aD+(sC.r-.5)*.02*rk*amp*aC;
hf=hf+dot(vec2(hr(bd.y,1.,7.)-.5,hr(bd.y,2.,7.)-.5)*.05,bd.zw)*ss(.01,.1,e2); // block tilt fades into the joint: no height step across it
// pits and cracks (rare, patchy)
let pit=ss(.72,.84,sC.g*.65+sB.g*.35)*ss(.4,.6,sA.r)*amp*aC;hc=hc-pit*.025;
let ck=abs(sB.b-.5);let cw=max(max(.013,fwidth(sB.b)*1.2),fw*.9);
let crack=(1.-ss(0.,cw,ck))*(.013/cw)*ss(.55,.72,sA.g+sB.a*.3)*ss(.5,.7,sC.g)*step(select(.25+.5*hr(RP[rb()+2u].z,7.,5.),.3,hl),hr(bd.y,4.,8.))*(1.-ss(.004,.012,fw))*(1.-.6*sg.h.w);
hc=hc-crack*.025*amp;
// weather layers
let jn=clamp(gd*.6+(1.-ss(0.,.1,e2))*.4,0.,1.); // no crack term: its width comes from fwidth(), which would stamp 2x2 quads onto the moss edge
let rg=mix(.5,sC.a,aC)*.75+mix(.5,sD.a,aD)*.25;
let jm=jn*mix(.3,1.4,hr(bd.y,12.,3.))*(.5+sC.b+sB.r*.3);
var mo=mossM(p-vec3(0.,hD.y,0.),n,dm,vec2(sA.r*.55+sB.r*.3+sC.r*.15,rg),mr,jm);mo=clamp(mo*(1.+(rg-.5)*1.4),0.,1.);
let ng=n0;var oc=occ(p,ng);if TQ.w>.5{oc=vec3(1.25*sqrt(ao),.85,1.);}let wt=wetM(p-vec3(0.,hD.y,0.),n,dm,sA.b*.7+sB.r*.3,1.-ss(0.,.3,e2),oc.z)*select(select(0.,1.,mr>.35&&abs(mr-.9)>.01),1.,hl);
mo=mo*(1.-wt.x);
let lit=ss(-.2,.6,dot(n,u.moon.xyz));
let lv=sA.g*.55+sB.g*.3+sC.r*.15;
let lich=ss(.74,.86,lv+(rg-.5)*.1)*(1.-mo)*(.35+.65*lit)*(1.-gd);
let wall=(1.-ss(.3,.8,n.y))*(1.-HQ);
let st=ss(select(.46+.16*hr(RP[rb()+2u].z,3.,5.),.55,hl),.78,sE.g)*wall*ss(.3,.6,sA.b)*(.15+.8*dm+select(0.,.6*ss(8.8,11.2,pq.y)*(1.-ss(11.2,11.5,pq.y)),hl))*(1.-mo);
hf=hf-lich*.002; // no moss relief: a derivative bump of its steep edge stamped 2x2-quad stairs on rocks
// hc is continuous across prim seams; hf (frame groove/tilt, moss, lichen) is not, so its slope is dropped on the quads that straddle a seam
let wk=1.-wt.x*.85;
n=bump(n,p,vec2(dpdx(hc*wk)+select(dpdx(hf*wk),0.,seam),dpdy(hc*wk)+select(dpdy(hf*wk),0.,seam)));
// ---- albedo: one cold quarry (grey with a little blue/green/warm drift), small per-block value change
let hh=hr(bd.y,7.,1.)*.7+sA.b*.3;
let vv=(.72+.56*hr(bd.y,6.,1.))*(1.-.1*(1.-one))*(1.+flr*(hr(bd.y,9.,1.)-.5)*.9)*mix(vec3(1.),vec3(1.07,1.,.9)+(vec3(.9,1.,1.15)-vec3(1.07,1.,.9))*hr(bd.y,11.,1.),flr*.8);
var al=vec3(.108,.107,.102)*mix(vec3(1.12,1.,.86),vec3(.86,1.,1.14),hh)*vec3(1.,1.+(sA.r-.5)*.12,1.)*vv;
al=al*ao*(.8+.4*sA.a)*mix(.72,1.,ss(0.,2.5,pq.y))*(.85+.3*mix(.5,sC.b,aC))*(.88+.24*sB.r)*(.9+.2*sE.r)*(.86+.28*mix(.5,sD.g,aD))*(1.-.45*pit)*(1.-.3*flr*sA.g);
let top=ss(.45,.95,n.y);al=mix(al,vec3(.2,.2,.19),top*(.004+.02*sA.r)*(1.-mo));al=al*(1.-.3*rk)*(1.-.4*rk*top);
al=al*(1.+.3*ch*(1.-gd)*(1.-2.*TQ.w));al=al*(1.+flr*((sC.g-.5)*.7+(sB.g-.5)*.5)*aC);
let hx=RP[rb()+6u].x;let hb=hbw(p); // the END court's stone tint (flag 2) fades out along the hall's entrance passage (flag 16: from its seam plane to the nave face): no step at the seam
al=al*mix(vec3(1.),vec3(.6,.7,.88),max(select(0.,1.,(fg&2u)>0u),select(0.,1.-ss(hx+.3,hx+3.7,p.x),(fg&16u)>0u)))*mix(vec3(1.),select(vec3(.46,.48,.52),vec3(.55,.57,.6),hl),st)*mix(vec3(1.),(.86+.28*hr(RP[rb()+2u].z,4.,5.))*mix(vec3(1.,.97,.92),vec3(.93,.98,1.06),hr(RP[rb()+2u].z,5.,5.)),mix(1.,0.,hb)); // the per-room palette factor: the hall (v1 has none) carries the END's only along the entrance passage, on the same ramp as the tint above, 1 in the nave
al=mix(al,vec3(.26,.28,.25),lich*.5*select(0.,1.,sD.b>.35));
al=mix(al,vec3(.3,.27,.16),lich*.4*select(1.,0.,sD.b>.35));
al=al*(1.-.85*crack*amp)*mix(1.,(.1+.15*sg.h.w)*select(.6+1.3*hr(RP[rb()+2u].z,6.,5.),1.,hl),gd*amp);al=al*(1.+flr*gd*.9*ss(.5,.7,sC.g)*aC);
// moss: deep olive where thick, yellow-green only at thin edges, tonal patches
let thin=1.-ss(.15,.75,mo);
let mh=sB.g*.6+sA.b*.4;let mc=mix(mix(vec3(.034,.058,.02),vec3(.08,.085,.026),mh),mix(select(vec3(.07,.11,.045),vec3(.09,.14,.035),hl),select(vec3(.11,.115,.05),vec3(.17,.14,.045),hl),mh),thin*(.45+.55*rg))*(.7+.6*mix(.5,sC.a,aC))*(.85+.3*sB.a);
al=mix(al,mc*select(1.,.75,arn()),ss(0.,.6,mo)*.9); // v1 shaders.js:328: the arena's moss / stain colour x .75
al=al*(1.-.5*wt.x-.5*wt.y*(1.-wt.x));
// ---- light: baked moon shadow x key, cool sky ambient x openness x contact AO, fake bounce off the moon pool
let nl=dot(ng,u.moon.xyz);let l=dot(n,u.moon.xyz);
var gz=1.;if arn(){gz=gsm(p+ng*(.04+.08*(1.-clamp(nl,0.,1.))));} // GIANT: the giant's own moon shadow on the arena (giantsh.js gsm; 1 = lit when it is off); only the arena part pays the lookup
let sh=msb(p+ng*(.04+.08*(1.-clamp(nl,0.,1.))),.004*(1.-clamp(nl,0.,1.)))*gz*ss(0.,.08,nl)*max(ss(0.,.12,oc.z),max(sg.h.w,TQ.w)); // TQ.w = it is the giant (open sky: the static cone bake does not know it)
let aw=1.-.66*f32(arn());let kc=mix(u.mc.rgb,vec3(1.27,1.23,1.18),hb);let key=kc*max(l,0.)*sh*(.3+.7*oc.x)*(.72+.56*hr(bd.y,21.,3.));let ab=mix(mix(u.amb.rgb,vec3(.11,.19,.29)*aw,hb),vec3(.19),.55*sg.h.w); // v1 shaders.js:333: the arena sector (origin x > 60) takes the ambient x .34 (the arena's own box: ina; it sits in the v1 arm, so a maze fragment keeps its text; the arena has no lift, sg.h.w = 0 there); hb: the great hall's fragment takes v1's key colour, ambient, bounce (light.js V1) by its weight (0 in the maze and on the hall's outer skin, 1 in the nave); every maze fragment keeps the page-wide uniforms
let v=-d/dist;
let hz=normalize(vec3(u.moon.x,0.,u.moon.z));
let amb=ab*(mix(1.4+.9*oc.y,1.85+.5*oc.y,hb)*mix(vec3(.85,.76,.7),vec3(1.),n.y*.5+.5)*(1.+.3*dot(n,hz))+1.2*oc.y*pow(1.-max(dot(n,v),0.),4.))*oc.x*oc.x*(.45+.55*oc.x);
let pc=RP[rb()].xyz+vec3(0.,.4,0.)-p;let pl=length(pc);let bo=kc*mix(vec3(1.,.96,.88),vec3(.82,.9,1.),hb)*mix(u.fog.w,.4,hb)*clamp(dot(n,pc)/pl*.8+.2,0.,1.)/(1.+pl*pl*mix(.6,.004,hb))*oc.x;
let ws=max(wt.x,st*.8);let sp=pow(max(dot(n,normalize(u.moon.xyz+v)),0.),mix(28.,70.,ws))*mix(mix(.022,.05,hb),mix(.12,.14,hb),ws)*(.4+1.2*sC.g)*(1.-mo)*sh*select(1.,0.,abs(mr-.9)<.01)*(1.-TQ.w);
let gc=glc(GL)*mix(GLOWK,3.3,hb)*oc.x;let kl=mix(AMBK,1.,lw(p.y));
al=mix(al,vec3(dot(al,vec3(.3,.5,.2)))*vec3(1.,.97,.93),.7*step(abs(mr-.9),.01));let kb=al*(key+bo);var col=mix(kb,vec3(dot(kb,vec3(.3,.5,.2))),mix(.55,0.,hb))+al*(amb*kl+gc+sg.h.w*ab*mix(.55+.45*oc.x,.4+.6*oc.x,hb)*(.8+.4*n.y))+kc*sp;
let wa=ss(.12,.9,wt.x)*select(1.,hb,hl); // the hall's sky mirror fades in along its entrance passage with hb (0 at the seam, 1 in the nave); a maze fragment multiplies by 1
if wa>.002{ // still water: slow ripples, Fresnel sky mirror (vault where the sky is not above), moon glint, fungi tint; dark wet stone shows through at the shallow edge
let tt=u.amb.w;let r0=d/dist;let rp=tx(vec3(p.x+tt*.03,tt*.02,p.z-tt*.025),2.7).rg-.5;
let nw=normalize(vec3(rp.x*.09,1.,rp.y*.09));let rf=reflect(r0,nw);
var tq=.15;var cl=9.;for(var k=0;k<18;k=k+1){let dv=-dd(p+rf*tq);cl=min(cl,dv/tq);tq=tq+max(dv,.3);} // march the reflected ray through the hall: does it leave through the breach?
let rr=rt(p);let vis=ss(0.,.03,cl)*ss(rr-1.2,rr,p.y+rf.y*tq)*ss(-.02,.15,rf.y);
let gz=pow(1.-clamp(dot(nw,-r0),0.,1.),3.);let fr=min(1.,(.12+.88*gz));
let ha=mix(u.amb.rgb,vec3(.11,.19,.29),hb);let rs=(sky(rf,u.F.w)+ha*.5)*vis+(ha*1.1*(.4+.6*oc.y)+vec3(.03,.05,.08)*(.4+gz))*(1.-vis); // ha: the pool takes the hall's ambient too
col=mix(col,(rs+glc(GL)*.8)*fr+col*(1.-fr)*.6,wa);}
return vec4(col,dist);}
// Instanced blocks (rubble, later vegetation/shadow pass): IN = 3 vec4 per instance (pos,hash | scale,floorY | quat), GM = vec4 per vertex (pos); normals are flat, from derivatives. Same u.vp, so a shadow pass re-draws with another uniform.
@group(0)@binding(6) var<storage,read> IN:array<V4>;
@group(0)@binding(7) var<storage,read> GM:array<V4>;
struct R{@builtin(position) p:V4,@location(0) w:V3,@location(1) @interpolate(flat) m:V2}
fn qr(q:V4,v:V3)->V3{let t=2.*cross(q.xyz,v);return v+q.w*t+cross(q.xyz,t);}
@vertex fn vi(@builtin(vertex_index) k:u32,@builtin(instance_index) j:u32)->R{
let a=IN[j*3u];let s=IN[j*3u+1u];let p=a.xyz+qr(IN[j*3u+2u],GM[k].xyz*s.xyz);
return R(u.vp*vec4(p,1.),p,vec2(a.w,s.w));}
@fragment fn fi(i:R)->@location(0) V4{
PX=i.p.xy;let p=i.w;let d=p-u.cam.xyz;let a=dpdx(p);let b=dpdy(p);G=log2(sqrt(length(a)*length(b))*64.+1e-6);
var n=normalize(cross(a,b));n=n*-sign(dot(n,d));
let hl=(u32(RP[rb()+2u].w)&16u)>0u;n=normalize(n+((tx(p,6.).rgb-.5)*.6+(tx(p,25.).rgb-.5)*.3)*select(1.,0.,hl));let v=vor((p-select(vec3(0.),RP[rb()].xyz-vec3(-6.3,0.,-3.6),hl))*2.2);return shade(p+vec3(0.,select(.2,0.,hl),0.),n,d,max(length(a),length(b)),vec4(v.x*.45,hr(i.m.x,v.y,3.),0.,0.),1.,false,damp(p)*select(.5,1.,hl),mix(select(.5,.3,hl),1.,ss(0.,select(.3,.9,hl),p.y-i.m.y)),select(.9,.3,hl))+vec4(u.amb.rgb*.12*.42*(.6+.4*n.y)*select(1.,0.,hl),0.);} // hl: the great hall's rubble is v1's call (shaders.js:362 there: no lift, no normal noise, mr .3 = v1's darkening, damp and ao) // lifted 0.2 m: occ() marches the room field, and a piece 5-30 cm tall sits inside the floor's contact shadow (every side face ~0.3 occlusion = ambient x 0.06, near black); mr .9 (not .3): the .3 darkened every piece by rk, x0.42 on tops
// Foliage (src/flora.js): same IN (3 vec4 per instance: pos,hash | scale,length,kind+tint | quat) but its own buffers, GM = 2 vec4 per vertex (pos,u | normal,material). Kinds 0 grass 1 fern 2 flower 3 vine; add kinds (fungi) by branching on kd.
struct F{@builtin(position) p:V4,@location(0) w:V3,@location(1) n:V3,@location(2) c:V2,@location(3) @interpolate(flat) m:V2}
@vertex fn vf(@builtin(vertex_index) k:u32,@builtin(instance_index) j:u32)->F{
let a=IN[j*3u];let s=IN[j*3u+1u];let q=IN[j*3u+2u];let g=GM[k*2u];let h=GM[k*2u+1u];let kd=floor(s.z);let t=u.amb.w;let ph=a.w*6.28;
var am=.05;if(kd!=1.&&kd<3.){am=.07;}if(kd>3.5){am=0.;}if(kd==3.&&sg.h.w>.5){am=.015;}
let wv=vec3(sin(t*.8+ph-a.x*.3),0.,.6*sin(t*1.3+ph+a.z*.4))*(.55+.45*sin(t*.3-a.x*.15))*am*g.w*g.w*s.y;
let hl=(u32(RP[rb()+2u].w)&16u)>0u;let p=a.xyz+qr(q,g.xyz*vec3(s.x,s.y,s.x)*select(ss(.5,1.8,length(a.xyz-u.cam.xyz)),1.,hl))+wv; // flora within ~1.8 m of the eye shrinks to its root: nothing fills the foreground (not the hall's: v1 has no shrink)
return F(u.vp*vec4(p,1.),p,qr(q,h.xyz),vec2(g.w,h.w),vec2(a.w,s.z));}
@fragment fn ff(i:F)->@location(0) V4{
PX=i.p.xy;let p=i.w;let d=p-u.cam.xyz;let dl=length(d);let e=d/dl;var n=normalize(i.n);n=n*select(-1.,1.,dot(n,-e)>=0.);
let kd=floor(i.m.y);let tn=fract(i.m.y)*1.001;let hh=i.m.x;let h=i.c.x;let mt=i.c.y;let L=u.moon.xyz;let hl=(u32(RP[rb()+2u].w)&16u)>0u; // hl: the great hall's plants and fungi are v1's fixed values (97kb-giant shaders.js:371-389), whatever the maze: no palette comes from the END's hash
var al=mix(select(vec3(.03,.075,.038),vec3(.016,.05,.026),hl),select(vec3(.1,.12,.04),vec3(.07,.09,.026),hl),fract(tn*3.1+hh*.5)*(.4+.5*h));al=mix(al,vec3(.045,.064,.05),step(.68,fract(hh*5.1))*.8);al=mix(al,vec3(.12,.078,.03),step(.93,fract(hh*9.7+tn)));
if(kd==3.&&sg.h.w>.5){al=vec3(.05,.04,.03)*(.5+fract(hh*5.));}
if arn(){al=mix(al,vec3(dot(al,vec3(.3,.5,.2))),.4)*.8;} // v1 shaders.js:376: the arena's plants are desaturated .4, x .8 (the arena part only: never the hall's or the undercroft's)
var ao=mix(.3,1.,ss(0.,.55,h));
if(mt>.5){al=mix(mix(vec3(.3,.29,.26),vec3(.2,.15,.32),ss(.3,.36,tn)),vec3(.36,.26,.07),ss(.64,.7,tn));ao=1.;}
if(mt>1.8){al=vec3(.5,.26,.04);}
let og=textureSampleLevel(OP,SC,gp(p+vec3(0.,select(.3,0.,kd>2.),0.)),0.);let o=og.rg;
if kd>3.5{ // glowing fungi: emissive HDR, gills brightest, slow per-cluster pulse
let cc=select(vec3(.26,.58,.55),vec3(.38,.25,.6),tn>.5);let em=select(select(select(.05,.08,hl),select(.07+.06*h,.14+.14*h,hl),mt>.5),select(.15,.34,hl),mt>1.5)*(.82+.18*sin(u.amb.w*.6+hh*40.));
return vec4(cc*em*(1.+.3*fract(hh*7.))*(.5+.5*clamp(n.y*.7+.4,0.,1.)),dl);}
let sh=msh(p+n*.06)*ss(.1,.4,o.y);
let df=dot(n,L);let tr=max(-df,0.)*.5+pow(max(dot(e,L),0.),3.)*.6*(1.-max(df,0.));
let fk=select(u.mc.rgb,vec3(1.27,1.23,1.18),hl);let fa=select(u.amb.rgb,vec3(.11,.19,.29),hl); // fk, fa: v1's key colour and ambient (light.js V1) on the hall's plants; the maze keeps the page-wide uniforms
let key=fk*sh*(al*max(df,0.)+al*vec3(.9,1.4,.5)*1.3*tr);
let amb=mix(fa,vec3(.17),.55)*(1.9+.6*o.x)*mix(.7,1.,n.y*.5+.5)*(.4+.6*max(o.x,o.y))*ao*al*select(2.6,1.8,hl)*mix(AMBK,1.,lw(p.y));
let sp=pow(max(dot(n,normalize(L-e)),0.),24.)*.12*sh;
return vec4(key+amb+fk*sp+al*(glc(og)*select(GLOWK,3.3,hl)+sg.h.w*fa*(.4+.6*o.x)),dl);}
// ---- additive sprites per live room (render.js draws CAP slots x (fireflies + motes) instances): instances below RP[0].y*RP[0].z are fireflies (RP[0].z per slot), the rest dust motes (RP[0].w per slot). A slot with flags 0 or no firefly spread collapses its sprites.
struct Q{@builtin(position) p:V4,@location(0) c:V2,@location(1) @interpolate(flat) k:V3,@location(2) @interpolate(flat) h:f32}
fn h1(j:u32,s:u32)->f32{return f32(hu(j*747796405u+s*2891336453u+s)>>8u)/16777216.;}
@vertex fn vq(@builtin(vertex_index) k:u32,@builtin(instance_index) j:u32)->Q{
let H=RP[0];let nf=u32(H.y*H.z);let T=u32(H.y*(H.z+H.w));let ha=j>=T;let hj=j-select(0u,T,ha);let m=select(j-nf,j,j<nf);let sl=select(m/select(u32(H.w),u32(H.z),j<nf),u32(H.y),ha);let B=1u+sl*9u;let fz=j<nf||(ha&&hj<u32(RP[B+5u].w)); // ha: the great hall's instances come after every room's (j >= T): its firefly count (v1's NFF, in its block's RP[B+5].w) on its 64 anchors (RP after the hall block), then its motes
let t=u.amb.w;let ph=vec3(h1(j,1u),h1(j,2u),h1(j,3u))*6.283;let hh=h1(j,4u);var w=vec3(0.);var r0=.03;var b=0.;var cl=vec3(1.,.62,.2);
if u32(RP[B+2u].w)>0u{
if fz{ // warm fireflies drift in a loose cloud around the room's anchor (rooms without flies: spread 0)
let fl=RP[B+5u];
if fl.w>0.{
let a=select(fl.xyz+(vec3(h1(j,5u),h1(j,6u),h1(j,7u))-.5)*vec3(2.,.8,2.)*fl.w,RP[1u+(u32(H.y)+3u)*9u+hj%64u].xyz,ha);let s1=.5+.5*sin(t*.13+ph.x);let s2=.5+.5*sin(t*.41+ph.y);
w=a+vec3(1.3*sin(t*.21+ph.x)+.5*sin(t*.57+ph.y),.3+(1.1*s1+.35*s2)*(1.+1.2*hh*hh),1.3*sin(t*.17+ph.z)+.5*cos(t*.49+ph.x));
b=7.*ss(.3,.9,.5+.5*sin(t*(.45+.5*hh)+ph.z*5.));}}
else{ // dust motes ride the slanted moon beam of the room (patch cross-section carried up the moon ray to the opening); only where the shadow lookup says lit
let L=RP[B];let O=RP[B+1u];r0=.0028+.005*h1(j,5u);cl=vec3(.75,.88,1.);
let D=vec3(O.x-16.,RP[B+2u].x,O.z-.5); // the hall's local frame (world = local + D): v1's motes sit around (16 +- 7, 17, .5 +- 4) minus the moon ray, kept in 0.2 < y < 17, |x| < 23 (v1 shaders.js:402-404)
w=select(L.xyz+vec3((h1(j,6u)*2.-1.)*(L.w+.3),.05,(h1(j,7u)*2.-1.)*(O.w+.3))+u.moon.xyz*h1(j,8u)*(O.y-L.y)/u.moon.y,vec3(16.+(h1(j,6u)-.5)*14.,17.,.5+(h1(j,7u)-.5)*8.)-u.moon.xyz*h1(j,8u)*28.+D,ha)+vec3(.5*sin(t*.07+ph.x)+.15*sin(t*.19+ph.y),.4*sin(t*.05+ph.y),.5*cos(t*.06+ph.z));
PX=vec2(f32(j&255u),f32(j>>8u));let q=w-D;
let rc=min(min(max(min(11.5+sqrt(max(28.6225-q.z*q.z,0.))-q.y,5.35-abs(q.z)),(1.-length((q-vec3(16.,17.,.5))/vec3(7.4,6.,5.2)))*5.2),23.5-abs(q.x)),q.y); // v1's fade near rock (ss(1,2.8,-dd), shaders.js:404) without the density: the hall's clearance in its local frame, the floor (local y 0, clearance q.y) counting as rock too as in v1's -dd(w): the nave's barrel vault (centre y 11.5, radius 5.35), its walls, its ends (x +-23.5), and the roof breach (the ellipsoid at 16, 17, .5 of the hall's prim list) as open air
b=select(3.,2.,ha)*select(1.,step(.2,q.y)*step(q.y,17.)*step(abs(q.x),23.)*ss(1.,2.8,rc),ha)*msh(w)*(.35+.65*pow(.5+.5*sin(t*(.6+hh)+ph.x*9.),2.));}}
let ds=length(w-u.cam.xyz);let pw=u.F.w*ds;
if !fz{b=b*ss(select(1.8,.25,ha),select(5.,1.6,ha),ds)*(1.-ss(16.,40.,ds));}
let r=clamp(r0,pw*select(2.6,1.4,ha),pw*4.5);b=b*min(1.,r0*r0/(r*r));
let c=vec2(select(-1.,1.,k==1u||k>3u),select(-1.,1.,k==2u||k==3u||k==5u));
let wp=w+(normalize(u.R.xyz)*c.x+normalize(u.Q.xyz)*c.y)*r;
var o=Q(u.vp*vec4(wp,1.),c,cl*b,select(0.,1.,ha));if b<.01{o.p=vec4(2.,2.,2.,1.);}return o;}
@fragment fn fq(i:Q)->@location(0) V4{let m=max(1.-dot(i.c,i.c),0.);return vec4(i.k*select(pow(m,8.)*4.+m*m*1.1,pow(m,2.5),i.h>.5),0.);} // the hall's sprites (flag h) keep v1's shape (shaders.js:413)
// ---- night sky: drawn at depth 1 only where no geometry covers it. Stars are world-space 3-D cells (jittered, sized by the pixel footprint), moon disc + halo sit exactly on the moon vector.
struct K{@builtin(position) p:V4,@location(0) d:V2}
@vertex fn vk(@builtin(vertex_index) k:u32)->K{let x=f32((k<<1u)&2u)*2.-1.;let y=f32(k&2u)*2.-1.;return K(vec4(x,y,1.,1.),vec2(x,y));}
fn sky(d:V3,ps:f32)->V3{
let bn=exp(-pow(dot(d,mix(normalize(vec3(-u.moon.z*.7,.75,u.moon.x*.7)),vec3(.35,.8,.5),max(hkf(),hka()))),2.)*7.);let nb=.5+.5*sin(d.x*9.+2.*sin(d.z*6.+d.y*4.));
var c=mix(vec3(.005,.011,.034),vec3(.085,.115,.19),exp(-clamp(d.y,0.,1.)*1.9))+vec3(.5,.62,1.)*bn*(.35+.65*nb)*.09;
for(var k=0;k<4;k=k+1){
let s=45.*pow(2.2,f32(k));let q=d*s;let ci=floor(q);let g=hr(ci.x,ci.y,ci.z);
if g>.88-.1*bn{let r0=.05+.07*hr(ci.z,ci.y,ci.x);let r=max(r0,s*ps);let o=vec3(hr(ci.y,ci.z,ci.x),hr(ci.z,ci.x,ci.y),hr(ci.x,ci.z,ci.y))*.6+.2;
let b=(.2+26.*pow(hr(ci.x+3.,ci.z,ci.y),7.))*min(1.,r0*r0/(r*r))*ss(r,0.,length(q-ci-o));
c=c+b*mix(vec3(1.,.8,.62),vec3(.62,.8,1.),g*10.-9.);}}
let th=sqrt(max(2.*(1.-dot(d,u.moon.xyz)),0.));let mx=normalize(cross(u.moon.xyz,vec3(0.,1.,0.)));let my=cross(mx,u.moon.xyz);let md=1.-ss(.04-ps,.04+ps,th);
c=c+vec3(.6,.82,1.)*(.05*exp(-th*34.)*(1.-.9*md)+.02*exp(-th*7.)+.012*exp(-th*2.2))*14.+md*vec3(.95,.97,1.)*1.15*(.25+.75*sqrt(max(1.-th*th*625.,0.)))*(1.-.3*ss(.2,.9,.5+.5*sin(dot(d,mx)*95.+1.6*sin(dot(d,my)*70.+dot(d,mx)*40.))));
return c;}
@fragment fn fk(i:K)->@location(0) V4{return vec4(sky(normalize(u.F.xyz+i.d.x*u.R.xyz+i.d.y*u.Q.xyz),u.F.w)*(1.-.6*max(hka(),hku())),120.);} // v1 shaders.js:428: the sky is x .4 once the camera is past the hall's x 27.5 (the undercroft and the arena); here the arena term, whose 1.5 m margin makes it continuous
// Door plug (render.js): the far-proxy of a doorway whose neighbour room is not built yet. IN = 2 vec4 per instance: (centre, half width | tangent x, z, half height). Alpha = view distance, like every scene pixel.
// The quad is only a window: the pixel casts the view ray into an imaginary 6.8 m wide, 4.2 m high, 16 m long hall behind the door (a box in the door's own frame: pillars every 4 m on the walls and three arch frames across it at 4, 8, 12 m and two 1.6 m piers at 6 and 11 m (one always stands in the middle of the view: a straight look down the hall is never flat), a moon pool and a hazy shaft on its floor, corner darkening and exp fog to near black: a dark receding space, never a lit pane), so
// it has depth and parallax, no colour of its own and no edge (the quad is wider than the opening and hides in the jambs). l = (tangent offset, height above the floor, tangent x, z).
struct PL{@builtin(position) p:V4,@location(0) w:V3,@location(1) l:V4}
@vertex fn vl(@builtin(vertex_index) k:u32,@builtin(instance_index) j:u32)->PL{
var X=array<f32,6>(-1.,1.,-1.,-1.,1.,1.);var Y=array<f32,6>(-1.,-1.,1.,1.,-1.,1.);let a=IN[j*2u];let b=IN[j*2u+1u];
let p=a.xyz+vec3(b.x,0.,b.y)*a.w*X[k]+vec3(0.,b.z*Y[k],0.);return PL(u.vp*vec4(p,1.),p,V4(a.w*X[k],b.z-.35+b.z*Y[k],b.x,b.y));}
@fragment fn fv(i:PL)->@location(0) V4{let p=i.w;let r=normalize(p-u.cam.xyz);let n=V3(i.l.w,0.,i.l.z);let sn=1.-2.*step(dot(r,n),0.);
var d=V3(dot(r,V3(i.l.z,0.,i.l.w)),r.y,max(dot(r,n)*sn,.02));d=select(d,V3(1e-4),abs(d)<V3(1e-4));let s=V3(i.l.x,max(i.l.y,.02),0.);
let tv=select((V3(-3.4,0.,0.)-s)/d,(V3(3.4,4.2,16.)-s)/d,d>V3(0.));let pz=5.+3.*fract(p.x*.37+p.z*.61);var tz=min(min(tv.x,tv.y),tv.z);var fr=0.;for(var j=0.;j<2.;j+=1.){let t=(6.+j*5.)/d.z;if(t<tz&&abs(s.x+d.x*t-(1.-2.*j)*(pz-6.5)*.45)<.8){tz=t;fr=1.;}}for(var k=1.;k<4.;k+=1.){let t=k*4./d.z;let h=s+d*t;if(t<tz&&(abs(h.x)>2.3||h.y>3.3)){tz=t;fr=1.;}}let q=s+d*tz;
let m=.6+.2*(sin(q.x*2.3+q.z*1.7+sin(q.y*3.1+q.z*2.))+sin(q.z*1.9-q.y*2.6+sin(q.x*3.7)));let pb=1.-ss(.12,.26,abs(fract(q.z*.25)-.5));
let pl=exp(-q.x*q.x*.35-(q.z-pz)*(q.z-pz)*.09)*step(q.y,.01);let w2=V2(s.x,s.z-pz);let d2=V2(d.x,d.z);
let ce=length(w2+d2*clamp(-dot(w2,d2)/dot(d2,d2),0.,tz));let e=exp(-tz*.3);let ao=.3+.7*ss(0.,1.6,select(min(min(3.4-abs(q.x),4.2-q.y),q.y),2.,fr>0.));let st=V3(.042,.059,.084)*m*ao*(.4+.6*select(1.,pb,abs(q.x)>3.3||fr>0.))*(1.+fr*.5);let mo=V3(.6,.76,1.);
let c=mix(V3(.005,.011,.018),st+mo*pl*.1,e)+mo*.012*exp(-ce*ce*.8)*clamp(tz*.3,0.,1.);return vec4(c,length(p-u.cam.xyz)+min(tz,16.));}
// Far-room shell (render.js; vertex stage = vs): a coarse unprojected room mesh in dark coursed masonry, lit only by its moon well. IN = 3 vec4: (lit patch centre, half x | roof opening centre, half z | dither fade-out, 0): while it runs (the full room is drawn), shell pixels nearer than 6-14 m go first, so the swap shows only far away in fog.
// Fog is the post pass (alpha = view distance). The patch is a bright pool on the floor, walls near it take bounce, and a hazy shaft (analytic: closest approach of the view ray to the well axis) rises from it to the opening.
@fragment fn fh(i:V)->@location(0) V4{
let p=i.w;let n=normalize(i.n);let a=IN[0];let b=IN[1];let d=p-u.cam.xyz;let L=length(d);let f=IN[2].x;if hr(floor(i.p.x),floor(i.p.y),3.)<select(0.,max(f,1.-ss(6.,14.,L)),f>0.){discard;}
let m=.6+.2*(sin(p.x*2.3+p.z*1.7+sin(p.y*3.1+p.z*2.))+sin(p.z*1.9-p.y*2.6+sin(p.x*3.7)));let g=p-a.xyz-V3(0.,1.5,0.);let mo=V3(.6,.76,1.);
let pt=ss(.7,.9,n.y)*(1.-ss(.8,1.,abs(p.x-a.x)/max(a.w,.5)))*(1.-ss(.8,1.,abs(p.z-a.z)/max(b.w,.5)));
let o=(a.xz+b.xz)*.5;let r=d/L;let q=u.cam.xyz+r*clamp(dot(o-u.cam.xz,r.xz)/max(dot(r.xz,r.xz),1e-4),0.,L);let e=length(q.xz-o);
let c=V3(.042,.059,.084)*m*(.5+.5*(1.-ss(.12,.26,abs(fract(p.y*.4)-.5))))*(.6+.4*n.y+3.*exp(-dot(g,g)*.05))+mo*pt*.22*(.6+.4*m)+mo*.04*exp(-e*e*.6)*ss(a.y-.5,a.y+.5,q.y)*(1.-ss(b.y-1.,b.y,q.y))*clamp(L*.05,0.,1.);
return vec4(c,L);}
`;
export const POST_WGSL = UD + FG + `
alias V2=vec2<f32>;alias V3=vec3<f32>;alias V4=vec4<f32>;
@group(0)@binding(0) var H:texture_2d<f32>;
@group(0)@binding(1) var<uniform> u:U;
@group(0)@binding(2) var T:texture_3d<f32>;
@group(0)@binding(3) var S:sampler;
@group(0)@binding(8) var SM:texture_depth_2d;
@group(0)@binding(16) var SMH:texture_depth_2d;
@group(0)@binding(9) var CS:sampler_comparison;
fn ina(w:V3)->bool{return w.x>=u.af.x&&w.x<=u.af.z&&w.z>=u.af.y&&w.z<=u.af.w;}
fn inh(w:V3)->bool{return (w.x>=u.hf.x&&w.x<=u.hf.z&&w.z>=u.hf.y&&w.z<=u.hf.w)||ina(w);} // twin of SOLID_WGSL inh / sx: the map by position
fn sx(h:bool,uv:V2,z:f32)->f32{if h{return textureSampleCompareLevel(SMH,CS,uv,z);}return textureSampleCompareLevel(SM,CS,uv,z);}
@group(0)@binding(12) var SH:texture_2d<f32>;
@group(0)@binding(13) var BL:texture_2d<f32>;
@group(0)@binding(14) var<storage,read> RP:array<V4>; // room params (see SOLID_WGSL)
fn rt(w:V3)->f32{let B=1u+u32(RP[0].y)*9u;let c=RP[B+6u];return select(RP[0].x,RP[B+2u].x+14.25,RP[B+2u].w>.5&&w.x>=c.x&&w.x<=c.z&&w.z>=c.y&&w.z<=c.w);} // the shaft roof plane at a world position (twin of SOLID_WGSL rt): the hall's inside its cell box, else the maze's
@group(0)@binding(15) var D:texture_depth_multisampled_2d;
const STEPS=24; // moon-shaft march steps (half resolution)
fn rd(x:f32,y:f32)->V3{return normalize(u.F.xyz+x*u.R.xyz+y*u.Q.xyz);}
// view distance in m of full-res pixel q (120 = sky): the mean over the 4 MSAA depth samples of linear depth 18/(120-119.85d) times the pixel's ray length; same value the scene shader used to write into the alpha
fn dd(q:vec2<i32>)->f32{let fs=V2(textureDimensions(D));let w=u.F.xyz+(2.*(f32(q.x)+.5)/fs.x-1.)*u.R.xyz+(1.-2.*(f32(q.y)+.5)/fs.y)*u.Q.xyz;var s=0.;for(var i=0;i<4;i=i+1){let z=textureLoad(D,q,i);s=s+select(18./(120.-119.85*z)*length(w),120.,z>=1.);}return s*.25;}
fn endk(w:V3)->f32{var k=0.;for(var r=0u;r<u32(RP[0].y);r=r+1u){let B=1u+r*9u;if (u32(RP[B+2u].w)&3u)==3u{let c=RP[B+6u];k=max(k,step(c.x,w.x)*step(w.x,c.z)*step(c.y,w.z)*step(w.z,c.w)*step(w.y,rt(w)));}}return k;} // 1 inside a live END court (open sky: no shaft in-scatter, thin fog); the ceiling is the roof plane AT w (rt: the hall's only inside the hall's footprint, so the court's fog never depends on the walker's side)
fn plg(w:V3,m:f32)->f32{var k=1.;for(var r=0u;r<u32(RP[0].y);r=r+1u){let c=RP[1u+r*9u+6u];k=k*(1.-step(c.x-m,w.x)*step(w.x,c.z+m)*step(c.y-m,w.z)*step(w.z,c.w+m));}
let B=1u+u32(RP[0].y)*9u;let c=RP[B+6u];return k*(1.-step(.5,RP[B+2u].w)*step(c.x-m,w.x)*step(w.x,c.z+m)*step(c.y-m-1.2,w.z)*step(w.z,c.w+m+1.2))*(1.-step(u.af.x-m,w.x)*step(w.x,u.af.z+m)*step(u.af.y-m,w.z)*step(w.z,u.af.w+m));} // (the arena term: the drawn arena's footprint box, u.af; an empty box matches nothing) the hall term: its z extent is 1.2 m wider each side (the aisle niches reach |z| 12.7, the cell box 11.6: v1 has no haze attenuation there) // 1 = outside every live room cell by more than m (0.1 + one 16-bit depth step, d*d/(0.15*65535)): a door plug (part of the shaft haze is taken off it, so it reads as dim fogged depth, not a lit or flat pane)
@vertex fn pv(@builtin(vertex_index) k:u32)->@builtin(position) V4{return vec4(f32((k<<1u)&2u)*2.-1.,f32(k&2u)*2.-1.,0.,1.);}
// half-res moon shafts: rgb = in-scattered moonlight along the view ray, a = nearest scene distance of the 2x2 block. Fixed Bayer jitter per pixel (the bilateral blur in shf() removes it), noise drifts slowly.
@fragment fn sf(@builtin(position) p:V4)->@location(0) V4{
let q=vec2<i32>(p.xy);let fs=V2(textureDimensions(D));let dm=vec2<i32>(fs)-1;var d=120.;
for(var i=0;i<4;i=i+1){d=min(d,dd(min(q*2+vec2(i&1,i>>1),dm)));}
let e=rd(4.*p.x/fs.x-1.,1.-4.*p.y/fs.y);let O=u.cam.xyz;var tm=min(d,70.);
let hB=1u+u32(RP[0].y)*9u;let hu=step(u.hf.x,u.hf.z);let pm=RP[0].x+.25;let rh=RP[hB+2u].x+14.25+.25; // hu: the hall is drawn (u.hf non-empty) and has its own shadow map; pm =the maze's roof plane (the second level is BELOW it: no camera above the plane needs another one), rh = the hall's
let ie=1./vec2(select(e.x,1e-6,abs(e.x)<1e-6),select(e.z,1e-6,abs(e.z)<1e-6));let t0=(u.hf.xy-O.xz)*ie;let t1=(u.hf.zw-O.xz)*ie;let hs=hu*step(max(max(min(t0.x,t1.x),min(t0.y,t1.y)),0.),min(min(max(t0.x,t1.x),max(t0.y,t1.y)),tm))*max(step(u.hf.x,O.x)*step(O.x,u.hf.z)*step(u.hf.y,O.z)*step(O.z,u.hf.w),step(0.,e.x)*step(0.,t0.x)*step(t0.x,tm)*step(abs(O.z+e.z*t0.x-(u.hf.y+u.hf.w)*.5),2.2)*step(O.y+e.y*t0.x-RP[hB+2u].x,3.5)); // hs: the hall is drawn AND this ray's horizontal path crosses its footprint box before tm (slab test) AND the ray starts inside the footprint (the camera inside) or enters it through the door (crosses the seam plane x = u.hf.x going east before tm, within 2.2 m of the hall's centre z and below 3.5 m above its floor: the door is 4 m wide, its top 3 or 3.25 + .25; the literal, the hall block carries no door top): any other ray is marched exactly as before the hall existed
let ra=rh;let a0=(u.af.xy-O.xz)*ie;let a1=(u.af.zw-O.xz)*ie;let ar=step(u.af.x,u.af.z)*step(max(max(min(a0.x,a1.x),min(a0.y,a1.y)),0.),min(min(max(a0.x,a1.x),max(a0.y,a1.y)),tm)); // ar: the arena is drawn AND this ray's horizontal path crosses its footprint box before tm (slab test). The arena's cut plane ra IS the hall's (v1 has one plane for every place: shaders.js:447 cuts the march at it; the weight below drops to .22 for x > 64: see the loop), so the camera in the arena marches exactly as v1's
if e.y>.01{let cm=(pm-O.y)/e.y;tm=min(tm,select(select(cm,max(cm,(rh-O.y)/e.y),hs>.5),max(cm,(ra-O.y)/e.y),ar>.5));} // the march reaches the farther of the planes when the hall / the arena is in the window (the per-position cut is in the loop); above the level-0 roof the old plane lay behind the eye, tm went negative and the march ran backwards (blown-out band above the horizon)
let a=q&vec2(3);let bi=((a.x^a.y)&1)*8+(a.y&1)*4+(((a.x^a.y)>>1)&1)*2+((a.y>>1)&1);
var eb=vec4(0.);for(var r=0u;r<u32(RP[0].y);r=r+1u){let B=1u+r*9u;if (u32(RP[B+2u].w)&3u)==3u{eb=RP[B+6u];}}
let dt=tm/f32(STEPS);let j=(f32(bi)+.5)/16.;var s=0.;var sH=0.; // sH: the samples inside the hall's footprint, v1's beam (light.js V1)
for(var i=0;i<STEPS;i=i+1){let t=(f32(i)+j)*dt;let w=O+e*t;let ih=inh(w);var M=u.lm;if ih{M=u.lh;}let c=M*vec4(w,1.);
let sq=vec2(c.x*.5+.5,.5-c.y*.5);let l=select((sx(ih,sq,c.z-.002)*.5+.25*sx(ih,sq+vec2(.012,.008),c.z-.002)+.25*sx(ih,sq-vec2(.012,.008),c.z-.002)),sx(ih,sq,c.z-.002),ih)*step(abs(c.x),1.)*step(abs(c.y),1.)*lw(w.y); // lw: no in-scatter below the ground level's rock // inside the hall one tap (v1 shaders.js:453; the 3-tap blur is +-.4 m on the hall map, a wider softer edge) // the map BY POSITION: inside the hall's footprint the hall's own map (u.lh), elsewhere the sliding maze map (u.lm): lit air = the beams (and the open sky above the rock top)
let nz=textureSampleLevel(T,S,w*.09+vec3(u.amb.w*.011,u.amb.w*.004,0.),0.).r;
let pl=select(select(pm,rh,ih),ra,ina(w)); // roof plane PER POSITION: inside the hall's footprint the hall's, elsewhere the maze's; the cut only acts while the hall is drawn, so a hall-less march is exactly as before
let kx=(1.-.9*step(eb.x,w.x)*step(w.x,eb.z)*step(eb.y,w.z)*step(w.z,eb.w));let ky=(1.-max(hs,ar)*(1.-step(w.y,pl)));
if ih{sH=sH+l*(.35+1.3*nz)*exp(-w.y*.09-.03*t)*(1.-.78*step(u.af.x+1.63,w.x)*f32(ina(w)))*dt*kx*ky;}else{s=s+l*(.3+2.4*nz*nz)*exp(-w.y*.09-.012*t)*(.35+.65*ss(.5,4.,t))*dt*kx*ky;}}
var gl=0.; // fog glow: a soft in-scatter halo around each live room's lit patch / lower beam (closest approach of the view ray, no march)
for(var r=0u;r<u32(RP[0].y);r=r+1u){let B=1u+r*9u;if (u32(RP[B+2u].w)&3u)!=1u{continue;}
let P=RP[B].xyz+vec3(0.,.5,0.)+u.moon.xyz*.9;let ta=clamp(dot(P-O,e),0.,tm);let q=O+e*ta-P;gl=gl+exp(-dot(q,q)/6.)/(1.+.03*ta);}
let md=max(dot(e,u.moon.xyz),0.);let ph=(.62+.3*pow(md,8.))*(1.-.5*ss(.96,.995,md))*(1.-.4*ss(.4,.75,e.y)); // back/side scatter keeps shafts readable from behind; looking into the moon the glare is eased
return vec4(u.mc.rgb*vec3(.95,1.15,1.5)*s*.022*ph+vec3(1.27,1.23,1.18)*vec3(.95,1.15,1.5)*sH*.0185*ph+u.mc.rgb*vec3(.6,.85,1.3)*gl*.0055,d);}
// bloom: 4 bilinear taps, down at +-1 source texel, up (additive into the larger level) at +-.5
fn tp(uv:V2,o:f32)->V3{let r=o/V2(textureDimensions(H));
return(textureSampleLevel(H,S,uv+r*vec2(1.,1.),0.).rgb+textureSampleLevel(H,S,uv+r*vec2(-1.,1.),0.).rgb+textureSampleLevel(H,S,uv+r*vec2(1.,-1.),0.).rgb+textureSampleLevel(H,S,uv+r*vec2(-1.,-1.),0.).rgb)*.25;}
@fragment fn bd(@builtin(position) p:V4)->@location(0) V4{return vec4(tp(p.xy*2./V2(textureDimensions(H)),1.),1.);}
@fragment fn bu(@builtin(position) p:V4)->@location(0) V4{return vec4(tp(p.xy*.5/V2(textureDimensions(H)),.5)*.8,0.);}
// depth-aware upsample of the half-res shafts: BOX over 4x4 taps x depth similarity (no bleed over foreground columns). The box is load-bearing: the 4x4 Bayer jitter of sf() repeats every 4 half-res texels, and only equal weights over those 4x4 taps average all 16 jitter offsets to exactly .5 step (a tent left .47-.53 per pixel: a regular mesh on far walls where the in-scatter is strong, i.e. open-sky courts)
fn shf(q:vec2<i32>,dd:f32)->V3{
let hp=(V2(q)+.5)*.5-.5;let b=floor(hp);let dm=vec2<i32>(textureDimensions(SH))-1;var s=vec3(0.);var ws=0.;
for(var i=0;i<16;i=i+1){let tq=b+vec2(f32(i&3)-1.,f32(i>>2)-1.);let v=textureLoad(SH,clamp(vec2<i32>(tq),vec2(0),dm),0);
let w=exp(-12.*abs(v.a-dd)/(dd+1.))+1e-5;s=s+v.rgb*w;ws=ws+w;}
return s/ws;}
// scene colour in -> fog, shafts, bloom out (linear HDR). view distance a (dd) in m, 120 = sky; the colour has no alpha.
fn hook(c:V3,h:V4,px:vec2<i32>)->V3{
let fs=V2(textureDimensions(H));let a=dd(px);let e=rd(2.*(f32(px.x)+.5)/fs.x-1.,1.-2.*(f32(px.y)+.5)/fs.y);let y0=u.cam.y;var t=a;let ha=max(hka(),hku());let hk=max(hkf(),ha);
if a>100.{t=70.;if e.y>.01{let rc=rt(u.cam.xyz);t=clamp((rc+1.-y0)/e.y,0.,t);t=mix(t,clamp((RP[1u+u32(RP[0].y)*9u+2u].y-.1-y0)/e.y,0.,70.),hk);}}
let ke=max(endk(u.cam.xyz),endk(u.cam.xyz+e*t*.5));let tr=exp(-ftau(y0,e.y,t,mix(.011,.03,hk)*(1.-.75*ha))*(1.-.3*ss(.3,.8,e.y)*step(100.,a))*(1.-.7*ke));
let m=pow(max(dot(e,u.moon.xyz),0.),3.)*(1.-.5*ss(.96,.995,dot(e,u.moon.xyz)));let fc=mix(mix(vec3(.014,.034,.056),vec3(.022,.05,.08),hk),vec3(.09,.15,.24),m*.3*lw(u.cam.y));
let sh=shf(px,a)*(1.-.55*plg(u.cam.xyz+e*a,.1+a*a*1e-4)*step(a,100.));return mix(c*tr+fc*(1.-tr)+sh/(1.+1.1*dot(sh,vec3(.3,.5,.2)))+textureSampleLevel(BL,S,(V2(px)+.5)/fs,0.).rgb*mix(.06,.05,hk)*(1.-.7*step(100.,a)),vec3(.0035,.009,.012),step(100.,a)*(1.-ss(-.12,0.,e.y)));} // sky below the horizon falls to the dark fog colour (~#0d1418 after tone map): no bright flat plane or void
@fragment fn pf(@builtin(position) p:V4)->@location(0) V4{
let q=vec2<i32>(p.xy);let h=textureLoad(H,q,0);let hk=max(hkf(),hka());var c=hook(h.rgb,h,q)*mix(1.9,1.95,hk);
let l=dot(c,vec3(.3,.5,.2));c=c*mix(mix(vec3(.88,1.02,1.07),vec3(.84,1.03,1.1),hk),mix(vec3(1.04,1.,.94),vec3(1.),hk),ss(0.,.5,l));c=mix(c,vec3(l),ss(.8,3.,l)*.35);
let v=p.xy/V2(textureDimensions(H))*2.-1.;c=c*(1.-.34*dot(v,v)*.5);
c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),vec3(0.),vec3(1.));
c=pow(c,vec3(.4545));c=mix(c,c*c*(3.-2.*c),mix(.4,.3,hk))+(fract(52.98*fract(dot(p.xy,vec2(.0671,.00583))))-.5)/160.;
return vec4(c,1.);}
`;
