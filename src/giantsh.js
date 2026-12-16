// GIANT> WGSL of the stone giant, appended to SOLID_WGSL (same module: it reuses the scene's shade, msh, bond, hr, qr and sgl). Template literals only, no ${} (build.mjs minifies this file like shaders.js).
// Bindings (v2: 16 is the set-piece shadow map, so v1's four move up by one): 17 GU (giant shadow matrix + on flag), 18 GSM (giant shadow depth), 19 GV (vertices, 11 f32 each, see giantgfx.js), 20 GX (17 masses x [pos, quat], WORLD frame). Entries: vg (scene + shadow pass vertex), fg (scene fragment).
// Light constants: v1's moon key colour GK and sky ambient GA (v1 render.js MC / AMB). v2's uniforms u.mc / u.amb are the maze's retuned values; the arena's fragments take v1's through shade's hb weight (hbw = 1 in the arena), so the giant's own extra terms use them directly.
export const GIANT_WGSL = `
struct GS{lm:mat4x4<f32>,on:V4}
@group(0)@binding(17) var<uniform> GU:GS;
@group(0)@binding(18) var GSM:texture_depth_2d;
@group(0)@binding(19) var<storage,read> GV:array<f32>;
@group(0)@binding(20) var<storage,read> GX:array<f32>;
const GK=vec3(1.27,1.23,1.18);
const GA=vec3(.11,.19,.29);
// TQ: stone-pattern position (mass-LOCAL, so the masonry never swims while the giant moves; w = 1 while a giant fragment is shaded), MX: extra moss (grew on what pointed up while it lay dormant)
var<private> TQ:V4;
var<private> MX:f32;
var<private> HQ:f32;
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
let ls=i.l;let nl=normalize(i.o);let ky=i.k.x;let m=floor(ky/64.);let an=abs(nl);let kd=i.k.y;if kd>2.5&&(m==7.||m==10.){discard;}
// masonry frame in local metres: block joints on every face (stele and slabs: running bond with courses, drums: around the ring), plus each stone's own groove along its end rings (ey); the joint distance is shrunk so the grooves read at 25-55 m
var q=ls.xy;var fa=0.;var L=vec2(2.6,1.1);if an.x>an.y&&an.x>an.z{q=ls.zy;fa=1.;}else if an.y>an.z{q=ls.xz;fa=2.;}
if kd>1.5{L=vec2(3.4,1.5);}else if kd>.5{q=vec2(atan2(ls.z,ls.x)*3.,ls.y);L=vec2(1.7,1e4);}
L=L*(.8+.5*fract(ky*.618))*(1.+.7*step(3.5,m));var bd=bond(q,L,ky*3.7+fa);let hd=step(3.5,m)*step(m,4.5);let fl=hd*ss(.5,.9,nl.z);let av=mix(i.v.z,1.,.75*fl);let jx=select(min(bd.x,i.v.x),9.,hd>.5);bd.x=jx*.4;HQ=hd;
let tq=ls+m*3.7;
// carved sigil seams on the two torso stones, the scene's own glyph function on the local front plane: carved relief only (no emissive, no graze: the shade's own moon light on the groove walls is all it gets)
let gs=(1.-ss(.07,.13,sgl(vec3(ls.xy,0.),vec4(0.,.5-.5*m,0.,2.7-.3*m),vec4(0.,0.,1.,5.-2.*m),vec3(0.,0.,1.))))*ss(.55,.85,nl.z)*step(m,1.5)*ss(.15,.4,tx(tq,.6).g);
// chiselled relief: hewn bumps (0.5 and 1.9 per metre) on the flat design facets, the sigil carved in
let hz=(tx(tq,.55).r-.5)*.5-.16*gs;
n=bump(n,p,vec2(dpdx(hz),dpdy(hz)));
TQ=vec4(tq,1.);MX=2.6*i.v.y*i.v.y+.6*(1.-i.v.z)+.7*ss(.55,.75,tx(tq,.21).g)+.6*(1.-ss(0.,.7,i.v.x));
let c=shade(p,n,d,fw,bd,1.,fwidth(ky)>0.,0.,(.65+.35*av)*(1.-.6*gs),1.);
// fill: sky ambient plus the pale moonlit floor's bounce onto down and sideways faces (the occlusion terms alone leave them black); the brow hollow keeps its own dark through the mesh ao
var col=c.rgb+vec3(.07,.07,.065)*(.35+.65*av)*(vec3(dot(GA,vec3(.34)))*(.8+.4*n.y)+GK*.07*exp(-max(p.y-5.8,0.)/11.)*(.6-.4*n.y));
// weathering: dark joints, cracks, rain streaks down the faces, worn pale arrises, the hollow stays a void
let tc=tx(tq,.33);var cr=(1.-ss(0.,.03,abs(tc.b-.5)))*ss(.45,.7,tc.a);cr=max(cr,(1.-ss(0.,.035,abs(tx(tq,.8).b-.5)))*ss(.5,.7,tc.g));cr=max(cr,(1.-ss(0.,.05,abs(tx(tq,.15).b-.5)))*ss(.5,.75,tc.a));
let gr=ss(.55,.8,tx(vec3(tq.x*.9,tq.y*.04,tq.z*.9),1.).g)*(1.-ss(.5,.9,n.y));
let lu=dot(col,vec3(.3,.45,.25));col=mix(vec3(lu),col,.45)*vec3(.9,.92,.84);
col=col*(.35+.65*ss(.01,.15,jx))*(1.-.7*cr*(1.-fl))*(1.-.4*gs)*(1.-.5*gr*(1.-hd))*(1.-.22*ss(.08,.3,1.-max(an.x,max(an.y,an.z))))*(.25+.75*ss(.2,.55,av));col=mix(col,col*vec3(.5,.7,.35),.6*(1.-ss(0.,1.6,p.y-5.8)));
// grime and moss patches like the paving: dark streaks under the edges, olive patches on what looks up
col=mix(col,col*vec3(.42,.58,.3),.55*ss(.5,.72,tx(tq,.16).g)*(.4+.6*n.y)*(1.-hd));col=col*(1.+fl*.7);col=mix(col,vec3(dot(col,vec3(.33))),.5*fl)+hd*ss(.25,.6,-nl.y)*ss(.1,.5,nl.z)*GK*.03;
// rim light: the cold sky grazing the silhouette (more on faces that look up or toward the moon), so it reads against the night sky
col=col+(GA*.3)*pow(1.-max(dot(n,-d/length(d)),0.),4.)*(.25+.75*ss(-.1,.7,n.y*.6+dot(n,u.moon.xyz)*.8));
let gh=tx(ls*.6,1.).r;col=select(col,mix(vec3(.025,.05,.015),vec3(.09,.15,.04),gh)*(GA*(.6+.4*n.y)+GK*abs(dot(n,u.moon.xyz))*gsm(p)*.6)*.65,kd>2.5);
return V4(col,c.a);}
// dust: angular stone shards (rotated, stretched triangles and quads, dark like the stone) and soft grey dust puffs hugging the floor, lit by the moon (alpha blended, never additive), stateless in the giant clock T = GU.on.y (wake time GU.on.z; GX[119..] = footfall ring x, y, z, time, strength; GX[159..] = SH, 8 f32 per mass: half extents first): j < 48 debris falling off joints and undersides during the rise (gravity, lands, fades; every third one a dust puff), then 8 footfalls x 20 (12 dust puffs + 8 shards thrown outward), then 4 soft contact shadows under the plinths (dark where planted, faint and wide when lifted)
fn gv(i:u32)->V3{return vec3(GX[i],GX[i+1u],GX[i+2u]);}
struct D{@builtin(position) p:V4,@location(0) c:V2,@location(1) @interpolate(flat) k:V4,@location(2) s:V3}
@vertex fn vd(@builtin(vertex_index) k:u32,@builtin(instance_index) j:u32)->D{
let T=GU.on.y;var w=vec3(0.);var r=.2;var b=0.;var al=1.;var fl=0.;let h=h1(j,4u);let g=h1(j,8u);var cl=vec3(.05,.052,.046)*(.7+.6*g);
if j<48u{
let m=u32(h1(j,1u)*17.);let x=m*7u;let ag=fract(T*.33+h)*3.;let ts=T-ag-GU.on.z;
var l=vec3(h1(j,5u),h1(j,6u),h1(j,7u))*2.-1.;l=l/max(abs(l.x),max(abs(l.y),abs(l.z)))*gv(m*8u+159u);
r=.12+.5*g*g*g;w=gv(x)+qr(vec4(GX[x+3u],GX[x+4u],GX[x+5u],GX[x+6u]),l)+vec3(.9*sin(h*40.),0.,.9*cos(h*30.))*ag-vec3(0.,4.9*ag*ag,0.);w.y=max(w.y,5.8+r);
b=ss(0.,1.5,ts)*(1.-ss(15.8,17.8,ts))*ss(0.,.1,ag)*(1.-ss(2.,3.,ag));al=-1.;
if j%3u==0u{r=1.4+.6*ag;w.y=5.95;cl=vec3(.12,.115,.105);al=1.;b=b*.3*(1.-ss(.3,2.5,ag));}}
else if j<208u{
let f=(j-48u)/20u;let e=119u+f*5u;let ag=T-GX[e+3u];let s=GX[e+4u];let i=(j-48u)%20u;let a=(f32(i)+h)*.3141;let v=select(1.,0.,ag>=0.&&ag<6.);
if i<12u{let R=(1.2+4.5*(1.-exp(-ag*2.)))*(.6+.6*s)*(.8+.4*g);
w=gv(e)+vec3(R*cos(a),.25+.5*ag*h,R*sin(a));r=(1.3+ag*1.1)*(.9+.6*g);cl=vec3(.12,.115,.105);
b=select(0.,s*(1.-ss(0.,1.5,ag))*ss(0.,.08,ag)*.45,v<.5);}
else{r=.12+.55*g*g*g;let vx=(2.+5.*(1.-g))*(.6+.6*s);let q=1.5+4.*h*s;let d=(1.-exp(-ag*1.8))/1.8*vx;
w=gv(e)+vec3((1.6+d)*cos(a),q*ag-4.9*ag*ag,(1.6+d)*sin(a));w.y=max(w.y,GX[e+1u]+r);
b=select(0.,s*(1.-ss(2.,3.2,ag))*ss(0.,.04,ag),v<.5);al=-1.;}}
else{let x=(7u+3u*(j-208u))*7u;let z=gv(((7u+3u*(j-208u))*8u)+159u);let hg=max(GX[x+1u]-z.y-5.8,0.);
w=vec3(GX[x],5.92,GX[x+2u]);r=length(z.xz)*(1.5+.35*hg);b=.9*exp(-hg*.8);cl=vec3(.004);fl=1.;}
let rr=max(r,u.F.w*length(w-u.cam.xyz)*1.4);
let c=vec2(select(-1.,1.,k==1u||k>3u),select(-1.,1.,k==2u||k==3u||k==5u));
let ap=.7+.7*h1(j,3u);let an=h1(j,9u)*6.28;let tr=select(1.,1.375,h1(j,2u)>.5);
PX=vec2(f32(j&255u),f32(j>>8u));let lt=GK*msh(w)*gsm(w)*.55+mix(GA,vec3(.17),.55)*2.6;
let o=D(u.vp*vec4(w+select(normalize(u.R.xyz)*c.x+normalize(u.Q.xyz)*c.y,vec3(c.x,0.,c.y),fl>.5)*rr,1.),c,vec4(select(cl*lt,cl,fl>.5),b*al*min(1.,r*r/(rr*rr))),vec3(vec2(cos(an)*c.x-sin(an)*c.y,sin(an)*c.x+cos(an)*c.y)*vec2(ap,1./ap)*tr,tr));
if b<.01{return D(vec4(2.,2.,2.,1.),c,o.k,o.s);}return o;}
@fragment fn fd(i:D)->@location(0) V4{
let q=1.-dot(i.c,i.c);
if i.k.w<0.{let s=i.s.xy;if select(max(abs(s.x),abs(s.y)),max(s.y,max(-.87*s.x-.5*s.y,.87*s.x-.5*s.y)),i.s.z>1.2)>.55{discard;}return V4(i.k.rgb*(.75+.5*dot(s,vec2(dot(u.moon.xyz,normalize(u.R.xyz)),dot(u.moon.xyz,normalize(u.Q.xyz))))+.3*step(0.,s.x+.3*s.y)),-i.k.w);}
return V4(i.k.rgb,i.k.w*pow(max(q,0.),1.5));}
`;
// <GIANT
