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
// Giant shadow: 10-tap rotated PCF (msh uses 6). Outside its map (or switched off) = lit.
fn gsm(q:V3)->f32{
if GU.on.x<.5{return 1.;}
let c=GU.lm*vec4(q,1.);let uv=vec2(c.x*.5+.5,.5-c.y*.5);
if any(abs(c.xy)>vec2(1.)){return 1.;}
let rot=6.28*fract(52.98*fract(dot(PX,vec2(.0671,.00583))));var s=0.;
for(var k=0;k<10;k=k+1){let a=f32(k)*2.4+rot;s=s+textureSampleCompareLevel(GSM,CS,uv+vec2(cos(a),sin(a))*sqrt((f32(k)+.5)/10.)*.003,c.z-.0012);}
return s/10.;}
struct GO{@builtin(position) p:V4,@location(0) w:V3,@location(1) n:V3,@location(2) l:V3,@location(3) o:V3,@location(4) v:V3,@location(5) @interpolate(flat) k:V2}
@vertex fn vg(@builtin(vertex_index) i:u32)->GO{
let b=i*11u;let pl=vec3(GV[b],GV[b+1u],GV[b+2u]);let nl=vec3(GV[b+3u],GV[b+4u],GV[b+5u]);let ky=GV[b+6u];let x=u32(ky/64.)*7u;let q=vec4(GX[x+3u],GX[x+4u],GX[x+5u],GX[x+6u]);let w=gv(x)+qr(q,pl);
return GO(u.vp*vec4(w,1.),w,qr(q,nl),pl,nl,vec3(GV[b+7u],GV[b+8u],GV[b+10u]),vec2(ky,GV[b+9u]));}
@fragment fn fg(i:GO)->@location(0) V4{
PX=i.p.xy;let p=i.w;var n=normalize(i.n);let d=p-u.cam.xyz;
let fx=length(dpdx(p));let fy=length(dpdy(p));let fw=max(fx,fy);G=log2(sqrt(fw*sqrt(fx*fy))*64.+1e-6);
let ls=i.l;let nl=normalize(i.o);let ky=i.k.x;let m=floor(ky/64.);let an=abs(nl);let kd=i.k.y;
// masonry frame in local metres: block joints on every face (stele and slabs: running bond with courses, drums: around the ring), plus each stone's own groove along its end rings (ey); the joint distance is shrunk so the grooves read at 25-55 m
var q=ls.xy;var fa=0.;var L=vec2(2.6,1.1);if an.x>an.y&&an.x>an.z{q=ls.zy;fa=1.;}else if an.y>an.z{q=ls.xz;fa=2.;}
if kd>1.5{L=vec2(3.4,1.5);}else if kd>.5{q=vec2(atan2(ls.z,ls.x)*3.,ls.y);L=vec2(1.7,1e4);}
L=L*(.8+.5*fract(ky*.618));var bd=bond(q,L,ky*3.7+fa);let jx=min(bd.x,i.v.x);bd.x=jx*.4;
let tq=ls+m*3.7;
// carved sigil seams on the two torso stones, the scene's own glyph function on the local front plane: carved relief only (no emissive, no graze: the shade's own moon light on the groove walls is all it gets)
let gs=(1.-ss(.07,.13,sgl(vec3(ls.xy,0.),vec4(0.,.5-.5*m,0.,2.7-.3*m),vec4(0.,0.,1.,5.-2.*m))))*ss(.55,.85,nl.z)*step(m,1.5)*ss(.3,.6,tx(tq,1.7).g);
// chiselled relief: hewn bumps (0.5 and 1.9 per metre) on the flat design facets, the sigil carved in
let hz=(tx(tq,.55).r-.5)*.5-.09*gs;
n=bump(n,p,vec2(dpdx(hz),dpdy(hz)));
TQ=vec4(tq,1.);MX=1.9*i.v.y*i.v.y+.6*(1.-i.v.z)+.7*ss(.55,.75,tx(tq,.21).g)+.6*(1.-ss(0.,.7,i.v.x));
let c=shade(p,n,d,fw,bd,1.,fwidth(ky)>0.,0.,(.65+.35*i.v.z)*(1.-.5*gs),1.);
var col=c.rgb;
// weathering: dark joints, cracks, rain streaks down the faces, worn pale arrises, the hollow stays a void
let tc=tx(tq,.33);var cr=(1.-ss(0.,.025,abs(tc.b-.5)))*ss(.45,.7,tc.a);cr=max(cr,(1.-ss(0.,.03,abs(tx(tq,.8).b-.5)))*ss(.5,.7,tc.g));
let gr=ss(.55,.8,tx(vec3(tq.x*.9,tq.y*.04,tq.z*.9),1.).g)*(1.-ss(.5,.9,n.y));
col=col*vec3(.86,.88,.84)*(.35+.65*ss(.01,.15,jx))*(1.-.75*cr)*(1.-.55*gr)*(1.+.25*ss(.08,.3,1.-max(an.x,max(an.y,an.z))))*(.25+.75*ss(.2,.55,i.v.z));
// rim light: the cold sky grazing the silhouette (more on faces that look up or toward the moon), so it reads against the night sky
col=col+(u.amb.rgb*.6+u.mc.rgb*.03)*pow(1.-max(dot(n,-d/length(d)),0.),4.)*(.25+.75*ss(-.1,.7,n.y*.6+dot(n,u.moon.xyz)*.8));
let fh=tx(ls*.6,1.).r;col=select(col,mix(vec3(.025,.05,.015),vec3(.09,.15,.04),fh)*(u.amb.rgb*(.6+.4*n.y)+u.mc.rgb*abs(dot(n,u.moon.xyz))*gsm(p)*.6)*.65,kd>2.5);
return V4(col,c.a);}
// dust, stateless in the giant clock T = GU.on.y (wake time GU.on.z; GX[119..] = footfall ring x, y, z, time, strength; GX[159..] = SH, 8 f32 per mass: half extents first): j < 160 grit falling off joints and undersides during the rise, then 8 footfalls x 28 puffs on a widening ground ring
fn gv(i:u32)->V3{return vec3(GX[i],GX[i+1u],GX[i+2u]);}
@vertex fn vd(@builtin(vertex_index) k:u32,@builtin(instance_index) j:u32)->Q{
let T=GU.on.y;var w=vec3(0.);var r=.2;var b=0.;let h=h1(j,4u);let g=h1(j,8u);
if j<160u{
let m=u32(h1(j,1u)*17.);let x=m*7u;let ag=fract(T*.25+h)*4.;let ts=T-ag-GU.on.z;
var l=vec3(h1(j,5u),h1(j,6u),h1(j,7u))*2.-1.;l=l/max(abs(l.x),max(abs(l.y),abs(l.z)))*gv(m*8u+159u);
w=gv(x)+qr(vec4(GX[x+3u],GX[x+4u],GX[x+5u],GX[x+6u]),l)+vec3(.5*sin(ag*1.7+h*40.),-.9*ag-.25*ag*ag,.5*cos(ag*1.3+h*30.));
r=.1+.25*g;b=ss(0.,1.5,ts)*(1.-ss(15.8,17.8,ts))*ss(0.,.3,ag)*(1.-ag*.25);}
else{
let f=(j-160u)/28u;let e=119u+f*5u;let ag=T-GX[e+3u];let s=GX[e+4u];let a=(f32((j-160u)%28u)+h)*.2244;
let R=(1.5+6.*(1.-exp(-ag*1.4)))*(.6+.6*s)*(.8+.4*g);
w=gv(e)+vec3(R*cos(a),.5+.6*ag*h,R*sin(a));r=(1.+ag*.8)*(.9+.6*g);
b=select(0.,s*exp(-ag*.7)*ss(0.,.15,ag)*.35,ag>=0.&&ag<6.);}
let rr=max(r,u.F.w*length(w-u.cam.xyz)*1.4);
let c=vec2(select(-1.,1.,k==1u||k>3u),select(-1.,1.,k==2u||k==3u||k==5u));
var o=Q(u.vp*vec4(w+(normalize(u.R.xyz)*c.x+normalize(u.Q.xyz)*c.y)*rr,1.),c,(u.mc.rgb*.2+u.amb.rgb*.6)*b*min(1.,r*r/(rr*rr)));if b<.01{o.p=vec4(2.,2.,2.,1.);}return o;}
`;
// <GIANT
