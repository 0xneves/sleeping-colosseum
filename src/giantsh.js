// GIANT> WGSL of the stone giant, appended to SOLID_WGSL (same module: it reuses the scene's shade, msh, bond, hr, qr and sgl). Template literals only, no ${} (build.mjs minifies this file like shaders.js).
// Bindings: 16 GU (giant shadow matrix + on flag), 17 GSM (giant shadow depth), 18 GV (vertices, 11 f32 each, see giantgfx.js), 19 GX (17 masses x [pos, quat]). Entries: vg (scene + shadow pass vertex), fg (scene fragment).
export const GIANT_WGSL = `
struct GS{lm:mat4x4<f32>,on:V4}
@group(0)@binding(16) var<uniform> GU:GS;
@group(0)@binding(17) var GSM:texture_depth_2d;
@group(0)@binding(18) var<storage,read> GV:array<f32>;
@group(0)@binding(19) var<storage,read> GX:array<f32>;
// TQ: stone-pattern position (mass-LOCAL, so the masonry never swims while the giant moves; w = 1 while a giant fragment is shaded), MX: extra moss (grew on what pointed up while it lay dormant)
var<private> TQ:V4;
var<private> MX:f32;
// Giant shadow: same 6-tap rotated PCF as msh. Outside its map (or switched off) = lit.
fn gsm(q:V3)->f32{
if GU.on.x<.5{return 1.;}
let c=GU.lm*vec4(q,1.);let uv=vec2(c.x*.5+.5,.5-c.y*.5);
if any(uv<vec2(0.))||any(uv>vec2(1.)){return 1.;}
let rot=6.28*fract(52.98*fract(dot(PX,vec2(.0671,.00583))));var s=0.;
for(var k=0;k<6;k=k+1){let a=f32(k)*2.4+rot;s=s+textureSampleCompareLevel(GSM,CS,uv+vec2(cos(a),sin(a))*sqrt((f32(k)+.5)/6.)*.0028,c.z-.0006);}
return s/6.;}
struct GO{@builtin(position) p:V4,@location(0) w:V3,@location(1) n:V3,@location(2) l:V3,@location(3) o:V3,@location(4) v:V3,@location(5) @interpolate(flat) k:V2}
@vertex fn vg(@builtin(vertex_index) i:u32)->GO{
let b=i*11u;let pl=vec3(GV[b],GV[b+1u],GV[b+2u]);let nl=vec3(GV[b+3u],GV[b+4u],GV[b+5u]);let ky=GV[b+6u];let x=u32(ky/64.)*7u;
let q=vec4(GX[x+3u],GX[x+4u],GX[x+5u],GX[x+6u]);let w=vec3(GX[x],GX[x+1u],GX[x+2u])+qr(q,pl);
return GO(u.vp*vec4(w,1.),w,qr(q,nl),pl,nl,vec3(GV[b+7u],GV[b+8u],GV[b+10u]),vec2(ky,GV[b+9u]));}
@fragment fn fg(i:GO)->@location(0) V4{
PX=i.p.xy;let p=i.w;var n=normalize(i.n);let d=p-u.cam.xyz;
let fx=length(dpdx(p));let fy=length(dpdy(p));let fw=max(fx,fy);G=log2(sqrt(fw*sqrt(fx*fy))*64.+1e-6);
let ls=i.l;let nl=normalize(i.o);let ky=i.k.x;let m=floor(ky/64.);let an=abs(nl);
// masonry frame in local metres: stele faces get running-bond joints, every stone gets its groove along its own end rings (ey) and its own tone
var q=ls.xy;var fa=0.;if an.x>an.y&&an.x>an.z{q=ls.zy;fa=1.;}else if an.y>an.z{q=ls.xz;fa=2.;}
var bd=vec4(i.v.x,hr(ky,3.,4.),0.,0.);
if i.k.y>1.5{bd=bond(q,vec2(2.3,1e4),ky*3.7+fa);bd.x=min(bd.x,i.v.x);}
// carved sigil seams on the two torso stones, the scene's own glyph function on the local front plane: relief and a faint moon-graze only (no emissive)
let gs=(1.-ss(.07,.13,sgl(vec3(ls.xy,0.),select(vec4(0.,.5,0.,1.8),vec4(0.,0.,0.,1.5),m>.5),vec4(0.,0.,1.,select(5.,3.,m>.5)))))*ss(.55,.85,nl.z)*step(m,1.5);
n=bump(n,p,vec2(dpdx(gs),dpdy(gs))*-.05);
TQ=vec4(ls+m*vec3(5.3,2.1,3.7),1.);MX=1.35*i.v.y*i.v.y;
let c=shade(p,n,d,fw,bd,1.,fwidth(ky)>0.,0.,i.v.z*(1.-.5*gs),1.);
let v=-d/length(d);
var col=c.rgb+u.mc.rgb*vec3(.3,.45,.6)*gs*msh(p+n*.05)*max(dot(n,u.moon.xyz),0.)*.06;
// rim light: the cold sky grazing the silhouette (more on faces that look up or toward the moon), so it reads against the night sky
col=col+(u.amb.rgb*1.1+u.mc.rgb*.05)*pow(1.-max(dot(n,v),0.),4.)*(.25+.75*ss(-.1,.7,n.y*.6+dot(n,u.moon.xyz)*.8));
return V4(col,c.a);}
`;
// <GIANT
