// Every shader in the game. They redo the film's Blender materials in real time:
// the same wall patterns, haze, sun direction and film-like colour curve.
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DShadow;
`;

// metres from the edge of a street to where its map stops counting
export const STREET_RAMP = { near: 1, far: 3, paint: 0.3 };

const DECODE = `
uniform vec3 uLo, uSpan;                       // the box a chunk's 16-bit positions live in
vec3 octa(vec2 e){ vec3 n=vec3(e,1.-abs(e.x)-abs(e.y)); if(n.z<0.) n.xy=(1.-abs(n.yx))*vec2(n.x>=0.?1.:-1., n.y>=0.?1.:-1.); return normalize(n); }
`;

const COMMON = `
uniform vec3 uCam, uSun, uPlane;
uniform sampler2D uSky, uNoise, uWet;
uniform sampler2DShadow uShNear, uShFar;
uniform mat4 uShNearM, uShFarM;
uniform float uTime; uniform bool uLight, uNight;
uniform sampler2D uLamps;                      // red: light that the street lamps throw on the ground, green: height of what stands there
const float PI=3.14159265;
#define SUNC (uNight?vec3(.020,.025,.036):vec3(1.,.93,.84)*1.04)   // at night the moon stands where the sun was
#define AMB (uNight?vec3(.145,.122,.128):vec3(1.))                  // the glow of the city, thrown back by the sky: enough to make out walls and roofs
const vec3 LAMP=vec3(1.,.59,.24), CITY_GLOW=vec3(.025,.023,.034);   // street lamps, and the glow of the city on the air
const vec3 HSUN=vec3(.425,.452,.442), HSIDE=vec3(.214,.253,.281), HAWAY=vec3(.263,.313,.342);

vec2 hash(ivec3 q){ uvec3 v=uvec3(q)*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; return vec2(v.xy>>8u)/16777216.; }
vec2 onMap(vec2 p){ return (p+3810.)/vec2(9144.,7620.); }
float up=0.;                                                 // metres above the street, where a shader knows it
vec3 lamplight(vec3 p,vec3 n){
  vec2 q=onMap(p.xy+n.xy*2.), e=abs(q-.5); return max(e.x,e.y)>.5?vec3(0):LAMP*texture(uLamps,q).r*4.8*exp(-up/7.)*(.65+.35*n.z);
}
vec3 room(vec2 f,float l,int id,bool home){                  // the light in one window, or the mean of 2^l by 2^l of them
  ivec2 c=ivec2(floor(f/exp2(l))); id+=int(l)*131; vec2 h=hash(ivec3(c,id)), all=hash(ivec3(c.y,77,id)); float tone=mix(all.y,h.y,.25);   // one floor has one kind of lamp
  float share=home?.34:all.x>.70?.72:.10, on=mix(share,step(h.x,share),1./(1.+l*.3));   // in offices whole floors are lit, at home single rooms
  vec3 c1=home?mix(vec3(1.,.40,.10),vec3(1.,.62,.28),h.y):mix(vec3(1.,.62,.28),vec3(.82,.92,1.),smoothstep(.25,.9,tone));
  if(home&&h.y>.94) c1=vec3(.35,.55,1.);                      // a television
  return c1*on*(.16+1.5*pow(fract(h.y*17.3),1.7));
}
vec3 rooms(vec2 f,float w,int id,bool home){                 // f counts windows, w: windows per pixel. Smaller than a pixel they merge, so far walls glitter without flicker
  float l=max(log2(w*2.),0.); return mix(room(f,floor(l),id,home),room(f,floor(l)+1.,id,home),fract(l));
}
float n2(vec2 p){ return texture(uNoise,p/256.).r; }         // smooth noise, one bump per unit, fades to grey far away
vec3 skyAt(vec3 d,float lod){
  if(uNight) return mix(CITY_GLOW,vec3(.0012,.0032,.0115),pow(clamp(d.z,0.,1.),.36));
  return textureLod(uSky,vec2(atan(d.x,d.y)/(2.*PI)+.5, asin(clamp(d.z,.004,1.))/PI+.5),lod).rgb*2.; }
vec3 hazeColor(vec3 d){
  if(uNight) return CITY_GLOW;
  vec2 f=normalize(d.xy+1e-5); float c=dot(f,normalize(uSun.xy));
  vec3 h=mix(HSIDE,HSUN,pow(max(c,0.),2.)); return mix(h,HAWAY,max(-c,0.));
}
vec3 env(vec3 r,float rough){                                // what a shiny surface sees: sky above, blurred city below
  return mix(hazeColor(r)*.42, skyAt(r,rough*7.), smoothstep(-.06,.10,r.z));
}
vec3 calm(vec3 c){                                           // the photo's own shadows are crushed to black and teal, its sunny paving to white: pull both to plain paving
  float shade=(1.-smoothstep(.03,.15,c.r))*smoothstep(-.012,.004,c.b-c.g*.8), l=dot(c,vec3(.2,.5,.3));
  c=mix(c,vec3(.165,.158,.147)+l*.9,shade);
  float hi=max(c.r,max(c.g,c.b)), teal=smoothstep(.12,.45,(min(c.g,c.b*1.05)-c.r)/max(hi,.01))*smoothstep(.75,.9,c.b/max(c.g,.01));
  c=mix(c,vec3(1.04,1.,.95)*l,teal*.85); hi=max(c.r,max(c.g,c.b)); float grey=1.-smoothstep(.12,.35,(hi-min(c.r,min(c.g,c.b)))/max(hi,.01));
  return c/(1.+grey*hi*.9);
}
vec3 lawn(vec3 c){                                           // the photo was taken before spring and is too bright: real grass green, keeping its light and dark spots
  float turf=smoothstep(.02,.10,(c.g-max(c.r*.985,c.b))/max(c.g,.02));
  return mix(c,vec3(.082,.128,.034)*(.55+1.1*min(dot(c,vec3(.2,.5,.3)),.75))+vec3(.030,.012,.0)*smoothstep(.95,1.02,c.r/max(c.g,.01)),turf*.88);
}
vec3 grain(sampler2D photo,vec2 q,float m,vec3 p){         // the photo (at q, m per metre) up close: ragged edges, then specks and cracks, or tufts where it is green
  float d=length(uCam-p), near=1.-smoothstep(60.,420.,d), close=1.-smoothstep(30.,170.,d);
  vec3 c=texture(photo,q+close*m*.4*(texture(uNoise,p.xy*.0085).rg+texture(uNoise,p.xy*.031).gb-1.)).rgb;
  float green=smoothstep(.0,.03,c.g-max(c.r,c.b)); c=calm(c);
  if(near<=0.) return c;
  float mid=n2(p.xy*1.7)-.5, fine=n2(p.xy*7.)-.5, tiny=n2(p.xy*23.)-.5;
  float crack=(1.-smoothstep(.0,.02,abs(n2(p.xy*.23)-.5)))*smoothstep(.45,.6,n2(p.xy*.09));
  float hard=mid*.3+fine*.45+close*(tiny*.9-crack*.3), soft=mid*.5+(n2(vec2(p.x*9.,p.y*3.5))-.5)*.9+close*tiny*.7;
  return c*(1.+near*mix(hard*.5,soft,green));
}
float shMap(sampler2DShadow s,vec3 p,float px){
  return .25*(texture(s,p+vec3(px,px*.4,0))+texture(s,p+vec3(-px,-px*.4,0))+texture(s,p+vec3(px*.4,-px,0))+texture(s,p+vec3(-px*.4,px,0)));
}
float shadow(vec3 p,vec3 n){
  if(uNight) return 1.;                                      // the moon is too weak for its shadows to show between the lamps
  vec3 q=(uShNearM*vec4(p+n*.5,1.)).xyz*.5+.5; float s;
  vec2 e=abs(q.xy-.5); float edge=smoothstep(.44,.49,max(e.x,e.y));
  s=edge<1.?shMap(uShNear,q,.00022):1.;
  if(edge>0.){ vec3 f=(uShFarM*vec4(p+n*2.,1.)).xyz*.5+.5; e=abs(f.xy-.5); s=mix(s,max(e.x,e.y)>.5?1.:shMap(uShFar,f,.0002),edge); }   // no shadows beyond the city
  vec3 d=uPlane-p; float t=dot(d,uSun);                       // soft spot under your own plane
  if(t>0.) s*=1.-.6*exp(-max(length(d-uSun*t)-2.5,0.)*.5)*exp(-t/260.);
  return s;
}
vec3 light(vec3 p,vec3 n,vec3 v,vec3 alb,float rough,float metal,float spec,float ao){
  float nl=max(dot(n,uSun),0.), sh=nl>0.?shadow(p,n):0., nv=max(dot(n,v),0.);
  vec3 amb=mix(vec3(.115,.115,.108),vec3(.20,.235,.29),n.z*.5+.5)*AMB*ao;
  vec3 c=alb*(1.-metal)*(SUNC*nl*sh+amb);
  vec3 f0=mix(vec3(.08*spec),alb,metal), F=f0+(max(vec3(1.-rough),f0)-f0)*pow(1.-nv,5.);
  c+=env(reflect(-v,n),rough)*F*ao;
  if(uNight) c+=alb*(1.-metal)*lamplight(p,n);
  float a=max(rough*rough,.02), h=max(dot(n,normalize(v+uSun)),0.), d=h*h*(a*a-1.)+1.;
  return c+F*min(a*a/(PI*d*d)*.8*nl*sh,4.);
}
vec2 waves(vec2 q,vec2 d,float len){                         // slopes of one train of wind waves: noise stretched along the crests, long waves run faster, as on real water
  vec2 e=vec2(-d.y,d.x), h=texture(uNoise,vec2(dot(q,d)-uTime*1.25*sqrt(len),dot(q,e)*.5)/(len*128.)).rg-.5;
  return d*h.x+e*h.y*.5;
}
vec3 shore(vec3 p,vec3 r){                                   // the lights of the city in the water: seven looks along the mirrored ray, which waves flatten to long streaks, each farther and more blurred
  vec2 d=normalize(r.xy); float rise=.4*r.z/max(length(r.xy),.02), t=24., left=1.; vec3 c=vec3(0);
  for(int i=0;i<7;i++){
    vec2 q=onMap(p.xy+d*t), e=abs(q-.5); if(max(e.x,e.y)>.5) break;
    float h=t*rise; vec2 s=textureLod(uLamps,q,max(log2(t*.035),0.)).rg; float wall=smoothstep(h-6.,h+14.,s.g*255.-4.);
    c+=left*(LAMP*s.r*s.r*exp(-h/16.)*1.1+vec3(1.,.62,.30)*wall*.22); left*=1.-wall; t*=1.8;
  }
  float lane=n2(vec2(atan(d.y,d.x)*110.,p.x*.004)); return c*(.12+1.9*smoothstep(.48,.80,lane));   // single lights, so single streaks with dark water between
}
vec3 water(vec3 p,vec3 v,vec2 wq){                           // wq: where p is on the wet map
  float sh=shadow(p,vec3(0,0,1));
  if(v.z>.01) p=uCam-v*(uCam.z-.45)/v.z;                      // the ground model has steps in the river: look through them at the flat water
  float dist=length(uCam-p), k=1./(1.+dist*.0016), t=uTime; vec2 q=p.xy, b=abs(wq-.5);
  float open=mix(smoothstep(.5,.98,textureLod(uWet,wq,5.5).r),1.,smoothstep(.46,.5,max(b.x,b.y)));   // 0 at the bank, 1 from some 60 m out and beyond the map
  float harbour=smoothstep(300.,1100.,q.x);
  vec2 wind=texture(uNoise,(q-vec2(4.,-1.2)*t)*vec2(3.1e-5,4.7e-5)).rg; float gust=smoothstep(.25,.75,wind.x);   // gusts wander over the water and roughen it
  // the current, slower along the banks: two copies of the ripples take turns, so neither is seen to stretch or jump back
  vec2 flow=mix(vec2(1.4,.79),vec2(.5,-.4),harbour)*(.15+.85*open); float f=fract(t/8.), m=abs(f*2.-1.);
  vec2 g=mix(texture(uNoise,(q-flow*8.*(f-.5))*.0026).rg,texture(uNoise,(q-flow*8.*(fract(f+.5)-.5))*.0026+.37).ba,m)-.5;
  g/=sqrt(m*m+(1.-m)*(1.-m));                                // a blend of two is flatter than one: keep the height steady
  g+=waves(q,vec2(.99,.14),6.)*.7+waves(q,vec2(.72,-.69),2.7)*.8;
  if(!uLight) g+=waves(q,vec2(.90,-.44),.6)*1.3;
  g*=mix(.35,1.,open)*(.5+.8*gust)*.15;
  vec2 a=vec2(dot(q,vec2(.19,-.05)),dot(q,vec2(.13,-.19)))-t*vec2(1.39,1.5)+wind*9.;   // swell from passing ships
  g+=(vec2(.97,-.25)*cos(a.x)+vec2(.56,-.83)*cos(a.y))*.018*open*(.3+.7*harbour);
  vec3 n=normalize(vec3(g*k,1.)); vec3 r=reflect(-v,n); r.z=abs(r.z);
  float F=.02+.98*pow(1.-max(dot(n,v),0.),5.);
  vec3 c=mix(vec3(.007,.017,.016),mix(vec3(.006,.024,.028),vec3(.005,.021,.031),harbour),open)*(.5+sh)*(uNight?.05:1.)*(1.+dot(g,uSun.xy)*2.5)+env(r,.45)*F;   // blurred past the photo's compression squares, which show as hard-edged patches
  c+=SUNC*sh*min(pow(max(dot(r,uSun),0.),mix(90.,420.,k))*1.6,3.)*(F+.05);
  if(uNight) c+=shore(p,r)*F;
  float near=1.-smoothstep(200.,600.,dist);
  if(near>0.&&open<.9&&!uLight){                              // a thin line of foam laps at the bank
    float e=(textureLod(uWet,wq,2.).r-.5)*7., w=n2(q*.12);
    c+=vec3(.15,.17,.17)*(uNight?.06:1.)*(.3+sh)*near*(1.-smoothstep(.0,.4,abs(e-1.1-.6*sin(t*.9+w*14.))))*smoothstep(.4,.65,n2(q*1.7+t*.2)*.5+n2(q*5.3-t*.3)*.5);
  }
  return c;
}
vec3 film(vec3 c){                                            // AgX, medium-high contrast, as in the film; constants as in three.js (MIT, see NOTICE)
  const mat3 A=mat3(.6274,.0691,.0164,.3293,.9195,.0880,.0433,.0113,.8956), B=mat3(1.6605,-.1246,-.0182,-.5876,1.1329,-.1006,-.0728,-.0083,1.1187);
  const mat3 I=mat3(.856627,.137319,.111898,.0951212,.761242,.0767994,.0482516,.101439,.811302);
  const mat3 O=mat3(1.1271006,-.1413298,-.1413298,-.1106066,1.1578237,-.1106066,-.0164939,-.0164939,1.2519364);
  c=I*(A*max(c,0.)); c=clamp((log2(max(c,1e-10))+12.47393)/16.5,0.,1.);
  vec3 x=c*c, y=x*x; c=15.5*y*x-40.14*y*c+31.96*y-6.868*x*c+.4298*x+.1191*c-.00232;
  c=pow(max(c,0.),vec3(1.12)); c=max(mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,1.12),0.);
  c=B*pow(max(O*c,0.),vec3(2.2)); c=clamp(c,0.,1.);
  return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));
}
out vec4 o;
void finish(vec3 c,vec3 p){
  vec3 d=p-uCam; float l=length(d); c=mix(hazeColor(d),c,exp(-l/6500.));
  c=film(c*1.4); o=vec4(c+(fract(sin(dot(gl_FragCoord.xy,vec2(12.99,78.23)))*43758.5)-.5)/255.,1.);
}
`;

export const building = {
  vs:
    HEAD +
    DECODE +
    `
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aNor; layout(location=2) in uvec4 aFace; layout(location=3) in uvec2 aWall;
uniform mat4 uVP; out vec3 vP; out vec3 vN; flat out vec3 fN; flat out uvec4 fA; flat out uvec2 fW;
void main(){ vP=uLo+uSpan*aPos; if(aFace.x==15u) vP.z+=.12; vN=fN=octa(aNor); fA=aFace; fW=aWall; gl_Position=uVP*vec4(vP,1.); }`,   // the lawn pokes a few centimetres through the Frog Pond
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vN; flat in vec3 fN; flat in uvec4 fA; flat in uvec2 fW;
uniform vec3 uLo; uniform sampler2D uPhoto; uniform vec3 uBox; uniform vec4 uWetBox;
uniform vec3 uPal[33]; uniform vec4 uGrid[11]; uniform vec2 uGloss[11]; uniform vec3 uSolid[44]; uniform vec2 uSolidGloss[44];
// share of the pixel covered by a stripe of width w in every unit of x; stays smooth however small the pattern gets
float stripeI(float x,float w){ return floor(x)*w+clamp(fract(x)-.5+w*.5,0.,w); }
float stripe(float x,float w,float fw){ x=fract(x)+1.; fw=max(fw,1e-4); return clamp((stripeI(x+fw*.5,w)-stripeI(x-fw*.5,w))/fw,0.,1.); }
// night: how bright the room behind a pane is where this look ends: on lamps in the ceiling, a wall or the floor. q: metres from the lower corner of the room, look: along the wall, up, into the room
float roomDepth(vec2 q,vec2 size,vec3 look,float deep){
  look=mix(look,vec3(1e-3),lessThan(abs(look),vec3(1e-3))); vec3 at=vec3(q,0.), t=(step(0.,look)*vec3(size,deep)-at)/look; t.z=deep/max(look.z,.02);
  float m=min(t.x,min(t.y,t.z)); vec3 p=at+look*m; float far=1.-.45*p.z/deep;
  if(m==t.y) return look.y>0.?(abs(fract(p.z/2.)-.5)<.17&&abs(fract(p.x/1.5)-.5)<.36?2.6:.75)*far:mix(.22,.62,step(.45,fract(p.z/2.4+.2))*step(.25,fract(p.x/1.9)))*far;   // lamps above, desks below
  return (m==t.z?.85:.6)*(.55+.45*p.y/size.y)*far;
}
// night: what a pane mirrors: the buildings around, their windows run together, and the street
vec3 mirrored(vec3 p,vec3 r){
  float l=max(length(r.xy),.05), t=22., left=1.; vec2 d=r.xy/l; vec3 c=vec3(0);
  for(int i=0;i<5;i++){
    vec2 at=p.xy+d*t, q=onMap(at), e=abs(q-.5); float h=p.z+t*r.z/l; if(max(e.x,e.y)>.5) break;
    vec2 s=textureLod(uLamps,q,max(log2(t*.06),0.)).rg;
    float hit=smoothstep(-14.,14.,s.g*255.-h), low=1.-smoothstep(0.,16.,h);
    c+=left*(hit*vec3(1.,.70,.42)*(.05+.16*n2(vec2(dot(at,vec2(-d.y,d.x))/14.,h/40.)))+low*LAMP*s.r*.6);
    left*=(1.-hit)*(1.-low); t*=1.7;
  }
  return c;
}
void main(){
  int cls=int(fA.x); vec3 v=normalize(uCam-vP), n=normalize(cls==8?vN:fN), gn=fN;
  if(dot(n,v)<0.&&cls!=8) n=-n;
  vec2 tn=length(gn.xy)>1e-4?normalize(vec2(-gn.y,gn.x)):vec2(1,0);
  float u=dot(vP.xy,tn), z=vP.z-(float(fA.z)*.25-8.), bh=float(fA.w), seed=float(fA.y)/255.;
  float du=fwidth(u), dz=fwidth(z);
  float wet=texture(uWet,(vP.xy-uWetBox.xy)*uWetBox.zw).r;
  vec3 alb, glow=vec3(0); float rough=.8, metal=0., spec=.4, ao=1.;
  up=cls<11?z:cls>40&&cls<47?99.:0.;                         // cornices and roof boxes are high up, all other solid things stand on the ground
  if(cls>=11){
    alb=uSolid[cls-11]; rough=uSolidGloss[cls-11].x; metal=uSolidGloss[cls-11].y;
    if(cls==15){                                                // pools: clear shallow water with small ripples
      alb=vec3(.026,.062,.064)*(.75+.5*n2(vP.xy*.13)); spec=.6;
      n=normalize(vec3((waves(vP.xy,vec2(.9,.44),.5)+waves(vP.xy,vec2(-.35,.94),1.1))*.16,1.));
    }
    if(cls>15&&cls<22) alb=mix(vec3(.044,.112,.024),alb*(.5+.9*n2(vP.xy*9.)),smoothstep(.40,.56,n2(vP.xy*2.3+7.)));   // flower beds
  } else if(cls==8){ alb=uPal[24]; metal=1.; rough=.24; if(uNight) glow=alb*(.30+.25*dot(n,v)); }   // the dome of the State House stands in floodlight
  else {
    float roof=smoothstep(.55,.75,abs(gn.z));
    vec4 g=uGrid[cls]; float ws=g.x, fh=g.y, a=g.z, b=g.w;       // window pitch, floor height, window width and height
    vec3 base=uPal[cls*3+(seed<.34?0:seed<.67?1:2)];
    bool curtain=cls==0||cls==5;
    float rA=fract(seed*13.7), rB=fract(seed*29.3), rC=fract(seed*7.1);
    if(cls==10) base*=(.55+.6*rA)*(1.-.22*stripe(z/.2,.25,dz/.2));   // painted boards: every house its own shade
    if(!curtain){ ws*=rA*.5+.8; fh*=rB*.18+.92; a=min(a*(rC*.6+.75),.9); if(cls==1&&rC>.8) a=.96; }
    float width=float(fW.y)/50.;                                // of this wall, so only whole windows fit between its corners
    if(fW.y>0u){ float want=ws; ws=width/max(floor(width/ws+.4),1.); if(!curtain) a=width<.6?0.:min(a*want,ws-min(.3,ws*.3))/ws; u=dot(vP.xy-uLo.xy,tn)-(float(fW.x)/32.-1000.); }
    float street=!curtain&&bh>7.5&&b>0.?4.1:0.;                  // the street floor is taller than the others
    if(street>0.) fh=(bh-street-1.3)/max(floor((bh-street-1.3)/fh+.5),1.);
    vec3 into=vec3(-dot(v.xy,tn),-v.z,abs(dot(v.xy,normalize(gn.xy+1e-5))));     // the look from the eye through the wall
    bool low=z<street; float fu=u/ws, fv=low?z/street:(z-street)/fh, wu=du/ws, wv=dz/(low?street:fh);
    vec2 r=mix(hash(ivec3(floor(fu),floor(fv),int(fA.y+fW.x*7u)+(low?999:0))),vec2(.5),smoothstep(.25,.9,max(wu,wv)));
    float top=1.-smoothstep(bh-1.7-dz,bh-1.5+dz,z);
    float dirt=(.78+.44*n2(vec2(u,z)*.35))*(.90+.2*n2(vec2(u*3.,z*.08)));
    if(curtain){
      float glass=(1.-stripe(fu+.5,a*2.,wu))*(1.-stripe(fv+.5,a*2.*ws/fh,wv))*top;
      float span=stripe(fv+.5-b*.5,b,wv);
      vec3 gl=base*mix(1.,.55,span)*(r.x*.35+.82);
      alb=mix(vec3(.32,.35,.38),gl,glass); rough=mix(.35,uGloss[cls].x+r.y*.03,glass); metal=mix(.9,uGloss[cls].y,glass); spec=mix(.5,1.,glass);
      n=normalize(n+vec3(tn*(r.x-.5),r.y-.5)*.022*glass);       // panes are never perfectly in line
      if(uNight){
        float px=max(du,dz), nv=max(dot(n,v),0.);
        glow=rooms(vec2(fu/3.,fv),max(wu/3.,wv),int(fA.y),false)*mix(roomDepth(vec2(fract(fu/3.)*ws*3.,fract(fv)*fh),vec2(ws*3.,fh),into,7.),.68,smoothstep(.25,.9,px))*1.1*(1.-.85*span);
        glow=(glow+mirrored(vP,reflect(-v,normalize(n+normalize(fN)*sign(dot(fN,v))*1.5)))*((cls==5?.26:.13)+.80*pow(1.-nv,5.)))*glass;
      }
    } else {
      bool old=cls==2||cls==3||cls==4||cls==7;
      base*=mix(vec3(1.10,.97,.90),vec3(.90,1.,1.07),rA)*(.80+.42*rC);    // no two houses quite alike
      float tall=low?street:fh, px=max(du,dz), near=b>0.&&a>0.?1.-smoothstep(.10,.26,px):0.;
      vec3 trim=cls==2?mix(vec3(.50,.45,.37),vec3(.30,.17,.12),step(.7,rC)):cls==3?base*1.45:min(base*1.3,vec3(.8));
      float win=b>0.&&a>0.?stripe(fu,a,wu)*stripe(fv,b,wv)*top*smoothstep(.4,.8,z):0.;
      vec3 gl=mix(vec3(.0123,.0212,.0331),vec3(.013,.0203,.0176),rB), wall=base*dirt; gl=mix(gl,vec3(.102,.087,.065),smoothstep(.84,.88,r.x));
      gl=mix(gl*(rA*.6+.7),vec3(.042,.045,.048),smoothstep(.68,.72,r.y));
      if(old){
        wall*=1.-(cls==2?.16:.07)*(1.-smoothstep(.02,.06,px))*max(stripe(z/(cls==2?.075:.45),.16,dz/(cls==2?.075:.45)),0.);   // courses of brick or stone
        wall*=.88+.24*n2(vec2(u*3.1,z*11.));
        float belt=smoothstep(street-.16-dz,street-.16+dz,z)*(1.-smoothstep(street+.14-dz,street+.14+dz,z))*step(.1,street), foot=1.-smoothstep(1.-dz,1.+dz,z);
        wall=mix(wall,trim*dirt,max(belt,foot*.8));
      }
      alb=wall*(1.+.35*(b>0.?stripe(fv+b*.5+.04,.05,wv)*stripe(fu,min(a+.08,1.),wu)*top:0.));
      alb=mix(alb,gl,win); rough=mix(uGloss[cls].x,.06,win); metal=mix(uGloss[cls].y,0.,win); spec=mix(.35,1.,win); float open=win;
      if(near>0.&&z<bh-1.1){                                    // close by, every window is a hole in the wall with a frame, blinds, a lintel and a sill
        vec2 q=(vec2(fract(fu),fract(fv))-.5)*vec2(ws,tall), h=.5*vec2(a*ws,b*tall); float e=max(px,.012);
        bool door=low&&old&&r.x>.78, shop=low&&!old; if(door){ q.y+=tall*.5-1.75; h=vec2(min(h.x,.65),1.35); } if(shop){ h=vec2(ws*.5-.12,tall*.5-.55); q.y+=.2; }
        float arch=old&&rB>.55&&!shop?.22:0.; vec3 wn=normalize(vec3(gn.xy,0.)); if(dot(wn,v)<0.) wn=-wn;
        float deep=old?.24:.14; vec2 look=vec2(dot(v.xy,tn),v.z)/max(dot(v,wn),.12), sun=vec2(dot(uSun.xy,tn),uSun.z)/max(dot(uSun,wn),.12);
        vec2 g=q-look*deep, sh=g+sun*deep;                       // the spot on the glass that this ray meets, and where the sun ray to it crosses the wall
        #define INSIDE(p,m) (clamp((h.x-(m)-abs((p).x))/e+.5,0.,1.)*clamp((h.y-(m)-arch*(p).x*(p).x/(h.x*h.x)-(p).y)/e+.5,0.,1.)*clamp((h.y-(m)+(p).y)/e+.5,0.,1.))
        float hole=INSIDE(q,0.), pane=INSIDE(g,0.), glass=INSIDE(g,.07), lit=dot(uSun,wn)>0.?mix(.35,1.,INSIDE(sh,0.)):1.;
        float bars=clamp((.035-abs(g.y-(old?0.:h.y*.35)))/e+.5,0.,1.); if(h.x>.45||!old) bars=max(bars,clamp((.022-abs(g.x))/e+.5,0.,1.));
        vec3 frame=rC<.45?vec3(.55,.53,.48):rC<.75?vec3(.035,.035,.034):vec3(.10,.075,.05);
        float blind=r.y>.35&&!low?clamp((g.y-h.y*(1.-1.5*fract(r.y*7.3)))/e+.5,0.,1.):0.;
        vec3 inside=mix(gl,vec3(.27,.25,.21)*(.6+.5*fract(r.x*5.7)),blind*.75);
        if(door){ inside=mix(vec3(.07,.022,.016),vec3(.02,.032,.026),step(.5,fract(r.x*9.1)))*(.8+.4*step(abs(abs(g.x)-h.x*.45),h.x*.28)); bars=0.; }
        vec3 c=mix(frame,inside,glass*(1.-bars))*lit; c=mix(base*.42,c,pane); c=mix(wall,c,hole);
        if(old&&!door){                                          // stone over and under the hole, with the shade it throws
          float over=clamp((h.x+.12-abs(q.x))/e+.5,0.,1.)*clamp((h.y+.24-arch*.6*q.x*q.x/(h.x*h.x)-q.y)/e+.5,0.,1.)*step(0.,q.y), under=clamp((h.x+.14-abs(q.x))/e+.5,0.,1.)*clamp((h.y+.15+q.y)/e+.5,0.,1.)*step(q.y,0.);
          float shade=clamp((h.x+.10-abs(q.x))/e+.5,0.,1.)*clamp((h.y+.30+q.y)/e+.5,0.,1.)*step(q.y,-h.y);
          c=mix(c,mix(wall*(1.-.4*shade),trim*dirt,max(over,under)),1.-hole);
        }
        float shiny=hole*pane*glass*(1.-bars)*(door?0.:1.);
        alb=mix(alb,c,near); rough=mix(rough,mix(uGloss[cls].x,.06,shiny),near); metal*=1.-near; spec=mix(spec,mix(.35,1.-.55*blind,shiny),near); open=mix(open,shiny*(1.-.6*blind)*(.75+.5*(g.y+h.y)/tall),near);
      }
      if(uNight) glow=low&&!old?vec3(1.,.80,.55)*open*step(.2,rA)*(.6+r.x):rooms(vec2(fu,fv),max(wu,wv),int(fA.y+fW.x*7u)+(low?999:0),cls==2||cls==3||cls==10)*open*mix(1.45*roomDepth(vec2(fract(fu)*ws,fract(fv)*tall),vec2(ws,tall),into,4.),1.,smoothstep(.12,.45,px));
      if(cls==9&&fA.w==1u&&(vP.x<-1900.||vP.x>1500.||vP.y<-1500.||vP.y>1400.)){   // big sheds outside the race box: metal siding, loading doors, on some a dark band
        base=seed<.25?vec3(.42,.44,.45):seed<.5?vec3(.66,.65,.60):seed<.75?vec3(.30,.37,.43):vec3(.55,.51,.44);
        float door=stripe(u/8.5,.4,du/8.5)*smoothstep(.4-dz,.4+dz,z)*(1.-smoothstep(4.2-dz,4.2+dz,z)), band=rB<.5?smoothstep(6.1-dz,6.1+dz,z)*(1.-smoothstep(6.9-dz,6.9+dz,z)):0.;
        float shade=mix(step(.7,hash(ivec3(floor(u/8.5),0,int(fA.y))).x),.3,smoothstep(.25,.9,du/8.5));
        alb=mix(base*dirt*(1.-.1*stripe(u/.9,.3,du/.9))*(1.-.22*band),mix(vec3(.07,.075,.08),vec3(.22,.23,.24),shade),door);
      }
    }
    if(cls==9&&fW.y>0u){                                       // a parking garage: open decks between concrete rails and columns
      float open=stripe(z/3.1-.12,.5,dz/3.1)*(1.-stripe(u/7.5,.07,du/7.5))*(1.-smoothstep(bh-1.5-dz,bh-1.3+dz,z));
      alb=mix(base*dirt*1.15,vec3(.016,.017,.019)*(1.+2.*step(.7,hash(ivec3(floor(u/2.6),floor(z/3.1),fA.y)).x)),open);
      if(uNight) glow=vec3(.80,.92,.80)*open*.22*(.6+.8*stripe(u/7.5+.5,.4,du/7.5));
    }
    float slant=cls==2||cls==3||cls==4||cls==7?smoothstep(.12,.18,abs(gn.z)):0.;                                  // steep roofs and spires: slates, not stretched windows
    if(slant>0.){ float row=.3; alb=mix(alb,mix(vec3(.085,.083,.086),base*.55,step(.6,rA))*dirt*(1.-.25*stripe(z/row,.2,dz/row)),slant); rough=mix(rough,.75,slant); metal*=1.-slant; spec=mix(spec,.35,slant); }
    ao=mix(mix(.55,1.,smoothstep(0.,22.,z)),1.,roof);          // streets are darker near the ground
    vec3 tar=grain(uPhoto,(vP.xy-uBox.xy)*uBox.z,uBox.z,vP); float tl=dot(tar,vec3(.25,.55,.2));   // the photo's roofs are stained and tinted: keep a fifth of the colour, tone the bright ones down
    tar=mix(tl*(seed<.4?vec3(1.02,1.,.96):seed<.75?vec3(.92,.90,.88):vec3(.72,.70,.69)),tar,.2)/(1.+1.1*tl);
    vec3 deck=mix(tar,vec3(.262,.238,.202),wet);    // piers sit where the photo only shows flat water
    if(abs(gn.z)>.55&&abs(gn.z)<.96){                          // rows of slates on pitched roofs, .32 m apart up the slope
      float row=.32*length(gn.xy);
      deck*=1.-.18*stripe(z/row,.2,dz/row)*(1.-smoothstep(60.,120.,length(uCam-vP)));
    }
    glow*=(1.-roof)*(1.-slant); alb=mix(alb,deck,roof); rough=mix(rough,.8,roof); metal*=1.-roof; spec=mix(spec,.3,roof);
  }
  finish(light(vP,n,v,alb,rough,metal,spec,ao)+glow,vP);
}`,
};

export const ground = {
  vs:
    HEAD +
    DECODE +
    `
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aNor;
uniform mat4 uVP; out vec3 vP; out vec3 vN;
void main(){ vP=uLo+uSpan*aPos; vN=octa(aNor); gl_Position=uVP*vec4(vP,1.); }`,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vN; uniform sampler2D uPhoto, uStreets, uStreetsFar, uAsphalt; uniform vec3 uBox, uStreetBox; uniform vec4 uWetBox;
void main(){
  vec3 v=normalize(uCam-vP), c=vec3(0); vec2 wq=(vP.xy-uWetBox.xy)*uWetBox.zw; float wet=smoothstep(.35,.65,texture(uWet,wq).r);
  // streets: metres inside the edge of the road and of the sidewalk, from the sharp map near the plane and the coarse one beyond
  vec2 q=(vP.xy-uStreetBox.xy)*uStreetBox.z, e=abs(q), f=fwidth(vP.xy); float px=max(length(f)*.6,.05), far=smoothstep(.42,.48,max(e.x,e.y));
  vec4 near=far<1.?texture(uStreets,q+.5):vec4(0); vec2 edge=(near.rg*2.-1.)*${STREET_RAMP.near.toFixed(1)};
  if(far>0.) edge=mix(edge,(texture(uStreetsFar,wq).rg*2.-1.)*${STREET_RAMP.far.toFixed(1)},far);
  vec2 in2=smoothstep(-px,px,edge); float road=in2.x, walk=in2.y*(1.-road);
  if(wet>=1.){ finish(water(vP,v,wq),vP); return; }           // open water hides the land under it
  if(road+walk*.9<.99){
    vec2 pq=(vP.xy-uBox.xy)*uBox.z; vec3 round=textureLod(uPhoto,pq,log2(14.*uBox.z*float(textureSize(uPhoto,0).x))).rgb;   // the 14 m around: a park is green all over, a lot only in smudges
    float park=smoothstep(.03,.08,(round.g-max(round.r*.985,round.b))/max(round.g,.02));
    c=grain(uPhoto,pq,uBox.z,vP); float l=dot(c,vec3(.25,.55,.2)), bare=1.-park*smoothstep(.01,.05,c.g-max(c.r,c.b)); c=mix(c,lawn(c),park);
    l=mix(dot(round,vec3(.25,.55,.2)),l,mix(.3,1.,park)); vec3 pave=mix(c,vec3(1.04,1.,.92)*l,mix(1.,.82,park))/(1.+1.3*l);   // yards and paving: less blotchy
    if(px<.8){ vec4 a=texture(uAsphalt,vP.xy/11.); pave*=(.78+.44*a.r)*(1.-.45*a.g*smoothstep(.45,.62,n2(vP.xy*.07+31.))); }
    c=mix(c,pave,bare);
    vec2 bb=vec2(dot(vP.xy,vec2(.925,.38)),dot(vP.xy,vec2(-.38,.925)));      // Back Bay's front gardens and yards: hedges, ivy and brick paths
    if(bb.x>-1900.&&bb.x<-640.&&bb.y>-235.&&bb.y<170.){
      float bed=n2(vP.xy*.33); vec3 green=vec3(.042,.075,.020)*(.6+.9*n2(vP.xy*2.7)), brick=vec3(.150,.092,.070)*(.85+.3*n2(vP.xy*6.));
      c=mix(c,mix(brick,green,smoothstep(.36,.46,bed)),bare*.85);
    }
  }
  if(road+walk>0.){
    float wide=n2(vP.xy*.045); vec3 tar=vec3(.072,.069,.066)*(.80+.4*wide), stone=vec3(.253,.243,.226)*(.9+.2*wide);
    if(px<.8){                                                // near enough to see what it is made of
      vec4 a=texture(uAsphalt,vP.xy/11.); float b=texture(uAsphalt,vP.yx*vec2(.031,-.031)).b;
      tar*=(.72+.56*a.r)*(.86+.28*b);
      tar*=1.-.16*smoothstep(.56,.60,n2(vP.yx*vec2(.11,.17)));    // patches of newer, darker asphalt
      tar*=1.-.6*a.g*smoothstep(.45,.62,n2(vP.xy*.07+31.));     // cracks, where the road is old
      tar*=mix(.72,1.,smoothstep(.0,.7,edge.x))*1.5;            // dirt in the gutter
      stone*=(.80+.24*a.r)*(.84+.3*b)*1.18;
      float curb=smoothstep(-.32-px,-.32+px,edge.x)*(1.-far); stone=mix(stone,vec3(.40,.39,.375)*(.85+.3*a.r),curb*.8);
      vec2 line=smoothstep(.5-px*.8,.5+px*.8,near.ba+.12*(1.-min(px*4.,1.)))*(1.-far)*(.62+.38*smoothstep(.25,.5,a.b+.25*a.r))*(1.-smoothstep(.25,.8,px));
      tar=mix(tar,vec3(.60,.59,.56),line.x*.85); tar=mix(tar,vec3(.55,.36,.05),line.y*.85);
    } else tar*=1.38;
    c=mix(mix(c,stone,walk*.9),tar,road);
  }
  vec3 col=light(vP,normalize(vN),v,c,.85,0.,.3,1.);
  finish(wet>0.?mix(col,water(vP,v,wq),wet):col,vP);
}`,
};

// pieces of data/streets.bin, drawn from above into a map: how far inside the edge each point is, one channel per kind
export const street = {
  vs:
    HEAD +
    `
layout(location=0) in vec2 aPos; layout(location=1) in vec4 aLine; layout(location=2) in vec2 aKind;
uniform vec4 uMap; uniform vec2 uRamp; out vec2 vP; flat out vec4 fL; flat out vec3 fK;
void main(){
  float ramp=aKind.y<1.5?uRamp.x:uRamp.y, r=aKind.x+ramp; vec2 d=aLine.zw-aLine.xy; d/=max(length(d),1e-4);
  vP=(aPos.x<0.?aLine.xy:aLine.zw)+d*aPos.x*r+vec2(-d.y,d.x)*aPos.y*r; fL=aLine; fK=vec3(aKind,ramp); gl_Position=vec4((vP-uMap.xy)*uMap.zw,0.,1.);
}`,
  fs:
    HEAD +
    `
in vec2 vP; flat in vec4 fL; flat in vec3 fK; out vec4 o;
void main(){
  vec2 d=fL.zw-fL.xy, p=vP-fL.xy; float in1=fK.x-length(p-d*clamp(dot(p,d)/max(dot(d,d),1e-6),0.,1.));
  o=vec4(equal(ivec4(int(fK.y)),ivec4(0,1,2,3)))*clamp(.5+.5*in1/fK.z,0.,1.);
}`,
};

// one square of asphalt that repeats without a seam, drawn once at the start: grit, cracks, stains
export const asphalt = {
  vs: HEAD + `out vec2 vT; void main(){ vT=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.); gl_Position=vec4(vT*2.-1.,0.,1.); }`,
  fs:
    HEAD +
    `
in vec2 vT; out vec4 o;
vec2 h2(vec2 p,float n){ p=mod(p,n); uvec2 v=uvec2(p)*1664525u+1013904223u; v.x+=v.y*1664525u; v.y+=v.x*1664525u; v^=v>>16u; v.x+=v.y*1664525u; v.y+=v.x*1664525u; v^=v>>16u; return vec2(v>>8u)/16777216.; }
float bump(vec2 t,float n){ vec2 p=t*n, i=floor(p), f=p-i; f=f*f*(3.-2.*f); return mix(mix(h2(i,n).x,h2(i+vec2(1,0),n).x,f.x),mix(h2(i+vec2(0,1),n).x,h2(i+1.,n).x,f.x),f.y); }
float crack(vec2 t,float n){                                 // distance to the border between scattered cells
  vec2 p=t*n, i=floor(p); float a=9., b=9.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g=i+vec2(x,y); float d=distance(p,g+h2(g,n)); if(d<a){ b=a; a=d; } else b=min(b,d); }
  return (b-a)/n;
}
void main(){
  vec2 t=vT+(vec2(bump(vT,24.),bump(vT+.5,24.))-.5)*.02;
  float grit=bump(vT,512.)*.45+bump(vT,200.)*.3+bump(vT,60.)*.25;
  float cracks=max(1.-smoothstep(.0008,.0030,crack(t,4.)),.7*(1.-smoothstep(.0006,.0022,crack(t,15.)))*smoothstep(.5,.65,bump(vT,5.)));
  o=vec4(grit,cracks,bump(vT,4.)*.5+bump(vT,9.)*.3+bump(vT,21.)*.2,1.);
}`,
};

export const farLand = {
  vs: ground.vs,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vN; uniform sampler2D uPhoto; uniform vec3 uBox;
void main(){
  vec2 q=(vP.xy-uBox.xy)*uBox.z; vec3 c=texture(uPhoto,abs(mod(q,2.)-1.)).rgb;   // one real neighbourhood, mirrored so its edges meet
  vec3 col=light(vP,vec3(0,0,1),normalize(uCam-vP),c,.9,0.,.3,1.);
  if(uNight) col+=(c*.3+.06)*LAMP*3.4*texture(uLamps,onMap(uBox.xy+abs(mod(q,2.)-1.)/uBox.z)).r;   // the lamps of that neighbourhood, mirrored with it
  finish(col,vP);
}`,
};

export const sea = {
  vs: ground.vs,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vN; uniform vec4 uWetBox;
void main(){
  vec2 wq=(vP.xy-uWetBox.xy)*uWetBox.zw, b=abs(wq-.5); float e=max(b.x,b.y);
  if(vP.z<.4&&e+2.*fwidth(e)<.499) discard;                    // the open sea runs under the city too, where the ground covers all of it
  finish(water(vP,normalize(uCam-vP),wq),vP);
}`,
};

const TREE_VS = `
layout(location=0) in vec3 aPos; layout(location=1) in vec4 aNor; layout(location=2) in vec4 aAt; layout(location=3) in vec2 aRot; layout(location=4) in vec2 aLeaf;
uniform mat4 uVP; out vec2 vLeaf;
vec3 spin(vec3 p){ float c=cos(aRot.x), s=sin(aRot.x); return vec3(c*p.x-s*p.y,s*p.x+c*p.y,p.z*(.88+.24*fract(aRot.y*7.3))); }`; // some trees are taller than others
export const tree = {
  vs:
    HEAD +
    TREE_VS +
    `
out vec3 vP; out vec3 vN; out vec3 vL; flat out vec2 fK; out float vUp;
void main(){ vL=aPos; vUp=aPos.z*aAt.w; vLeaf=aLeaf; vP=aAt.xyz+spin(aPos)*aAt.w; vN=spin(aNor.xyz); fK=vec2(aNor.w,aRot.y); gl_Position=uVP*vec4(vP,1.); }`,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vN; in vec3 vL; in vec2 vLeaf; flat in vec2 fK; in float vUp; uniform sampler2D uLeaves;
void main(){
  vec3 v=normalize(uCam-vP), m=abs(cross(dFdx(vL),dFdy(vL))); bool leaf=vLeaf.x>-.5;     // not >0: on the rim of a triangle it can fall just below
  // the solid body has the same leaves painted on, from its flattest side: the full middle of the picture, mirrored over and over
  vec2 q=m.z>max(m.x,m.y)?vL.xy:m.x>m.y?vL.yz:vL.xz; vec4 t=texture(uLeaves,leaf?vLeaf:.22+.56*abs(fract(q*.19)*2.-1.)); float a=1., w=fwidth(t.b);
  if(leaf){
    a=clamp((t.b-.42)/clamp(w,.02,.8)+.5,0.,1.);
    a*=smoothstep(.12,.4,abs(dot(normalize(cross(dFdx(vP),dFdy(vP))),v))); if(!(a>=.1)) discard;  // seen from its edge a sprig would be a streak
  } else t.r*=mix(.2,1.15,t.b);
  float depth=min(length(vN),1.), r=fK.y, clump=n2(vL.xy*1.3+vL.z*vec2(.9,1.7)+r*90.);
  vec3 n=normalize(normalize(vN)+(t.g-.5)*vec3(1.1,-.8,.5));
  vec3 c=r<.45?mix(vec3(.037,.091,.023),vec3(.070,.168,.032),r/.45):r<.8?mix(vec3(.070,.168,.032),vec3(.105,.156,.030),(r-.45)/.35):mix(vec3(.105,.156,.030),vec3(.159,.262,.045),(r-.8)/.2);
  if(fK.x>1.5) c=mix(vec3(.147,.254,.036),vec3(.36,.456,.102),r);
  bool bark=fK.x>.5&&fK.x<1.5; c*=(clump*.7+.75)*(.35+1.3*t.r);
  if(bark) c=vec3(.105,.084,.064)*(.5+n2(vec2(atan(vN.y,vN.x)*9.,vL.z*1.5)));
  float nl=dot(n,uSun), sh=shadow(vP,n*1.5), thru=bark?0.:pow(max(-dot(v,uSun),0.),2.)*depth;    // leaves let the sun through when you look towards it
  vec3 col=c*(SUNC*sh*((max(nl*.8+.2,0.)*.95+.05)*depth+thru*vec3(.55,.6,.2))+mix(vec3(.10,.105,.085),vec3(.20,.235,.27),n.z*.5+.5)*AMB*depth*depth);
  if(uNight){ up=vUp*.6; col+=c*vec3(1.,.8,.7)*lamplight(vP,vec3(0,0,1))*.4; }
  finish(col,vP); o.a=a;
}`,
};

// cars: one mesh, placed by records like those of cars.bin and bent into the types of traffic.js: sedan, hatchback, SUV, pickup, van, box truck
export const car = {
  vs:
    HEAD +
    `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in float aPaint;
layout(location=3) in vec3 aAt; layout(location=4) in vec4 aLook; layout(location=5) in float aType;
uniform mat4 uVP; uniform vec3 uCam; uniform float uNear; out vec3 vP; out vec3 vN; out vec3 vL; flat out vec4 fC; flat out int fT;
const vec4 SIZE[6]=vec4[6](vec4(4.7,1.82,1.45,.6),vec4(4.2,1.78,1.5,.58),vec4(4.7,1.9,1.75,.6),vec4(5.6,1.98,1.85,.6),vec4(5.1,1.98,1.95,.54),vec4(7.2,2.3,3.2,.62)); // length, width, height, how high the body reaches
const vec4 CABIN[6]=vec4[6](vec4(-.37,.23,-.23,.06),vec4(-.49,.23,-.41,.06),vec4(-.49,.23,-.45,.1),vec4(-.09,.27,-.06,.14),vec4(-.49,.35,-.47,.2),vec4(-.5,.2,-.5,.2)); // from, to at its foot, then at the roof
void main(){
  int t=int(aType+.5); vec4 s=SIZE[t], c=CABIN[t]; vec3 size=s.xyz, q=aPos, n=aNor/size;
  if(aPos.z>1.5){
    bool roof=aPos.z>2.5; vec2 e=roof?c.zw:c.xy; q.x=aPos.x>0.?e.y:e.x; q.z=roof?1.:s.w; if(t==5) q.y=sign(q.y)*.5;
    float run=(aPos.x>0.?c.y-c.w:c.z-c.x)*size.x;
    n=aNor.z>.99?vec3(0,0,1):abs(aNor.x)>.5?vec3(sign(aNor.x)*(1.-s.w)*size.z,0,run):vec3(0,sign(aNor.y),t==5?0.:.2);
  } else q.z*=s.w;
  vec3 at=vec3(aAt.xy*.15-3810.,aAt.z*.01-10.), p=q*size;
  float k=1.-smoothstep(430.,640.,distance(uCam,at)), a=aLook.x*3.14159265/256.;    // far cars sink into the photo, which shows them too
  mat2 m=mat2(cos(a),sin(a),-sin(a),cos(a));
  vP=at+vec3(m*p.xy,p.z*k); vN=vec3(m*n.xy*k,n.z); vL=vec3(q.xy,p.z); fC=vec4(pow(aLook.yzw/255.,vec3(2.2)),aPaint); fT=t;
  gl_Position=k>0.&&distance(uCam,at)>uNear?uVP*vec4(vP,1.):vec4(0.);
}`,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vN; in vec3 vL; flat in vec4 fC; flat in int fT; uniform bool uMoving;
void main(){
  bool paint=fC.a>.5, low=vL.z<.3;                           // tyres and the shade under the body
  if(fT==3&&vL.x<-.1&&vL.x>-.47&&abs(vL.y)<.42) paint=false; // the bed of a pickup
  if(fT==5&&vL.x>.27&&vL.z>1.15&&vL.z<1.95) paint=false;     // the cab of a truck, whose load is in a white box
  vec3 c=low?vec3(.012):fT==5&&vL.x<.2&&vL.z>.95?vec3(.62,.62,.6):paint?fC.rgb:vec3(.012,.018,.025);
  vec3 glow=uNight&&uMoving&&abs(vL.x)>.47&&vL.z>.45&&vL.z<.95?(vL.x>0.?vec3(2.,1.9,1.7):vec3(1.2,.03,.02)):vec3(0);
  finish(light(vP,normalize(vN),normalize(uCam-vP),c,paint?.35:.08,0.,paint?.5:1.,1.)+glow,vP);
}`,
};

// cars close by: a mesh for each type
export const nearCar = {
  vs:
    HEAD +
    `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in float aPart;
layout(location=3) in vec3 aAt; layout(location=4) in vec4 aLook; layout(location=5) in float aMoving;
uniform mat4 uVP; uniform vec3 uSun; out vec3 vP; out vec3 vN; out vec3 vL; out vec4 vS; flat out float fOn; flat out vec3 fC; flat out int fPart;
void main(){
  vec3 at=vec3(aAt.xy*.15-3810.,aAt.z*.01-10.), p=aPos, n=aNor; float a=aLook.x*3.14159265/256.;
  mat2 m=mat2(cos(a),sin(a),-sin(a),cos(a)); fPart=int(aPart+.5); vL=aPos; fOn=aMoving;
  if(fPart==7){                                                // a soft patch that reaches from the car to where the shadow of its roof falls
    vec2 fall=-uSun.xy/uSun.z*aNor.z*.55, half_=aNor.xy+.3; vec2 f=vec2(dot(fall,m[0]),dot(fall,m[1])), q=aPos.xy*(half_+abs(f)*.5)+f*.5;
    p=vec3(q,.05); n=vec3(0,0,1); vS=vec4(q-f*.5,half_+abs(f)*.5);
  }
  vP=at+vec3(m*p.xy,p.z); vN=vec3(m*n.xy,n.z); fC=pow(aLook.yzw/255.,vec3(2.2)); gl_Position=uVP*vec4(vP,1.);
}`,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vN; in vec3 vL; in vec4 vS; uniform vec4 uBulbs; flat in vec3 fC; flat in float fOn; flat in int fPart;
void main(){
  if(fPart==7){ vec2 e=smoothstep(vec2(0),vec2(.55),vS.zw-abs(vS.xy)); o=vec4(0.,0.,0.,.62*e.x*e.y*(.35+.65*shadow(vP,vec3(0,0,1)))); return; }
  vec3 c=fPart==0?vec3(.010,.015,.021):fPart==1?fC:fPart==2?vec3(.014):fPart==3?vec3(.30,.31,.32):vec3(.62,.62,.6), glow=vec3(0);
  if(fPart==1&&abs(vL.y)>.46){
    if(vL.x>uBulbs.x-.38&&abs(vL.z-uBulbs.y)<.09){ c=vec3(.75,.77,.8); glow=vec3(3.,2.9,2.6); }
    if(vL.x<uBulbs.z+.2&&abs(vL.z-uBulbs.w)<.1){ c=vec3(.36,.012,.01); glow=vec3(1.6,.04,.03); }
  }
  float rough=fPart==0?.07:fPart==1?.24:fPart==3?.35:fPart==2?.8:.4;
  finish(light(vP,normalize(vN),normalize(uCam-vP),c,rough,0.,fPart==2?.2:fPart==1?.7:1.,1.)+(uNight?glow*fOn:vec3(0)),vP);
}`,
};

// motor boats, yachts and moored sailboats, stretched to their length
export const boat = {
  vs:
    HEAD +
    `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in float aPart; layout(location=3) in vec4 aAt; layout(location=4) in float aSeed;
uniform mat4 uVP; out vec3 vP; out vec3 vN; out float vZ; flat out vec3 fHull; flat out vec3 fCloth; flat out int fPart; flat out float fOn;
float pick(float n){ return fract(sin(n*91.7+aSeed*13.7)*4375.85); }
void main(){
  fOn=step(.6,pick(3.)); float L=aAt.w; vec3 p=aPos*vec3(L,L,1.); fPart=int(aPart+.5); if(fPart==5) p.z=1.3+aPos.z*L; vZ=p.z;
  mat2 m=mat2(cos(aAt.z),sin(aAt.z),-sin(aAt.z),cos(aAt.z)); float h=pick(1.), c=pick(2.);
  vP=vec3(aAt.xy+m*p.xy,p.z+.3); vN=vec3(m*(aNor.xy/L),aNor.z);
  fHull=h<.68?vec3(.70,.69,.66):h<.86?vec3(.016,.03,.075):h<.93?vec3(.10,.012,.014):vec3(.02,.075,.06);
  fCloth=c<.5?vec3(.02,.05,.14):c<.75?vec3(.42,.38,.30):c<.9?vec3(.02,.09,.06):vec3(.16,.02,.025);
  gl_Position=uVP*vec4(vP,1.);
}`,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vN; in float vZ; flat in vec3 fHull; flat in vec3 fCloth; flat in int fPart; flat in float fOn;
void main(){
  vec3 c=fPart==0?vec3(.010,.015,.021):fPart==1?vZ<.38?vec3(.05,.016,.014):fHull:fPart==2?vec3(.70,.69,.66):fPart==3?vec3(.34,.21,.11):fPart==4?fCloth:vec3(.42,.43,.44);
  finish(light(vP,normalize(vN),normalize(uCam-vP),c,fPart==0?.07:fPart==1?.22:fPart==4?.9:.4,0.,fPart==0?1.:fPart==1?.6:.35,1.)+(uNight&&fPart==0?vec3(1.,.62,.28)*fOn:vec3(0)),vP);   // someone is on board of some
}`,
};

// people: one mesh that walks, placed by people.js
export const person = {
  vs:
    HEAD +
    `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec2 aPart;
layout(location=3) in vec4 aAt; layout(location=4) in vec3 aWalk;
uniform mat4 uVP; uniform vec3 uCam, uSun; out vec3 vP; out vec3 vN; out vec2 vQ; flat out vec4 fC;
float pick(float n){ return fract(sin(n*91.7+aWalk.z*417.3)*4375.85); }
void main(){
  float k=1.-smoothstep(330.,420.,distance(uCam,aAt.xyz)), size=.9+.17*pick(1.), a=aAt.w;    // far ones shrink away
  mat2 m=mat2(cos(a),sin(a),-sin(a),cos(a)); vec3 p=aPos;
  if(aPart.x>3.5){ vec2 d=normalize(uSun.xy); p=vec3(-d*p.x*1.7*size*length(uSun.xy)/uSun.z+vec2(-d.y,d.x)*p.y*.24,.1); vN=vec3(0,0,1); }
  else {
    float hip=aPart.x>1.5&&aPart.x<2.5?.88:1.42, t=sin(aWalk.x)*aPart.y*.48*aWalk.y; p.x+=(hip-p.z)*sin(t); p.z=hip-(hip-p.z)*cos(t);
    if(aPart.y==0.) p.z+=abs(cos(aWalk.x))*.03*aWalk.y;
    p.xy=m*p.xy; p*=size; vN=vec3(m*aNor.xy,.25);
  }
  vP=aAt.xyz+p*k; vQ=aPos.xy;
  float w=pick(2.), h=pick(3.), g=pick(4.);
  vec3 top=h<.3?vec3(.02,.025,.035):h<.45?vec3(.55,.54,.5):h<.6?vec3(.18,.19,.2):h<.72?vec3(.03,.07,.2):h<.8?vec3(.35,.03,.03):h<.88?vec3(.05,.13,.08):h<.95?vec3(.33,.23,.12):vec3(.55,.3,.04);
  vec3 low=g<.4?vec3(.03,.045,.09):g<.75?vec3(.018):g<.9?vec3(.27,.21,.14):vec3(.13);
  vec3 skin=mix(vec3(.52,.32,.22),vec3(.075,.038,.022),w*w), hair=pick(5.)<.7?vec3(.018,.012,.009):pick(6.)<.6?vec3(.16,.09,.04):vec3(.3,.28,.26);
  fC=vec4(aPart.x<.5?skin:aPart.x<1.5?top*(.8+.4*pick(7.)):aPart.x<2.5?low:hair,aPart.x>3.5?1.:0.);
  gl_Position=k>0.?uVP*vec4(vP,1.):vec4(0.);
}`,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vN; in vec2 vQ; flat in vec4 fC;
void main(){
  if(fC.a>.5){ o=vec4(0.,0.,0.,.5*shadow(vP,vec3(0,0,1))*(1.-smoothstep(.35,1.,abs(vQ.y)))*(1.-smoothstep(.75,1.,vQ.x))); return; }
  finish(light(vP,normalize(vN),normalize(uCam-vP),fC.rgb,.8,0.,.3,1.),vP);
}`,
};

export const sprawl = {
  vs:
    HEAD +
    `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aAt; layout(location=3) in vec4 aSize;
uniform mat4 uVP; out vec3 vP; flat out vec3 vN; flat out float vR;
void main(){ float c=cos(aAt.z), s=sin(aAt.z); mat2 m=mat2(c,s,-s,c); vP=vec3(aAt.xy+m*(aPos.xy*aSize.xy),.4+aPos.z*aSize.z); vN=vec3(m*aNor.xy,aNor.z); vR=aSize.w; gl_Position=uVP*vec4(vP,1.); }`,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; flat in vec3 vN; flat in float vR;
void main(){
  vec3 c=vR<.3?vec3(.254,.102,.065):vR<.5?vec3(.371,.337,.279):vR<.7?vec3(.195,.181,.165):vR<.85?vec3(.552,.503,.423):vec3(.156,.069,.045);
  if(vN.z>.5) c=vec3(.266,.258,.239);
  vec3 glow=vec3(0);
  if(uNight&&vN.z<.5){ vec2 f=vec2(dot(vP.xy,vec2(-vN.y,vN.x))/3.,vP.z/3.1), w=fwidth(f); glow=rooms(f+500.,max(w.x,w.y),int(vR*4096.),true)*.45; }
  finish(light(vP,vN,normalize(uCam-vP),c,.8,0.,.3,1.)+glow,vP);
}`,
};

export const sky = {
  vs:
    HEAD +
    `uniform vec3 uR,uU,uF; out vec3 vD; void main(){ vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); vD=uF+uR*p.x+uU*p.y; gl_Position=vec4(p,1.,1.); }`,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vD;
void main(){
  vec3 d=normalize(vD); float s=max(dot(d,uSun),0.);
  if(d.z*30000.<-uCam.z) discard;                            // the flat layers are there (they reach at least 34 km): they leave no depth, so the sky would cover them
  vec3 c=mix(hazeColor(d),skyAt(d,0.),smoothstep(-.005,.05,d.z));
  if(uNight){
    vec3 q=d*150., g=floor(q); vec2 h=hash(ivec3(g)+512), k=hash(ivec3(g.zxy)+900);   // one star in some of the cells around the eye
    float w=max(length(fwidth(q)),.02), far=length(cross(q-g-.5-(vec3(h,k.x)-.5)*.6,d));
    c+=mix(vec3(1.,.8,.6),vec3(.7,.85,1.),k.x)*step(.975,k.y)*(.02+.7*pow(fract(k.y*377.),7.))*(1.-smoothstep(w*.3,w*.95,far))*smoothstep(.03,.4,d.z);
    float r=length(d-uSun)/.011; vec2 m=(d-uSun).xy*260.;       // the moon, twice its true size, with its dark plains
    c=mix(c,vec3(1.5,1.45,1.3)*(.55+.6*n2(m+40.)),1.-smoothstep(.93,1.05,r)); c+=vec3(.05,.055,.065)*exp(-r*.35);
  } else c+=SUNC*(pow(s,9000.)*12.+pow(s,350.)*.35+pow(s,12.)*.05);
  c=film(c*1.4); o=vec4(c+(fract(sin(dot(gl_FragCoord.xy,vec2(12.99,78.23)))*43758.5)-.5)/255.,1.);
}`,
};

export const solid = {
  vs:
    HEAD +
    `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aCol;
uniform mat4 uVP, uModel; out vec3 vP; out vec3 vN; out vec3 vC; out float vZ;
void main(){ vZ=aPos.z; vP=(uModel*vec4(aPos,1.)).xyz; vN=mat3(uModel)*aNor; vC=aCol; gl_Position=uVP*vec4(vP,1.); }`,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vN; in vec3 vC; in float vZ; uniform vec3 uGlow; uniform float uAlpha; uniform bool uTrain;
void main(){
  vec3 n=normalize(vN), v=normalize(uCam-vP); if(dot(n,v)<0.) n=-n;
  if(uAlpha<1.){ float edge=pow(1.-abs(dot(n,v)),1.5); o=vec4(uGlow,uAlpha*(.45+.55*edge)); return; }
  vec3 c=vC; float nl=max(dot(n,uSun),0.);
  c=c*(SUNC*nl+mix(vec3(.13),vec3(.24,.28,.34),n.z*.5+.5)*AMB)+env(reflect(-v,n),.15)*(.04+.5*pow(1.-max(dot(n,v),0.),5.));
  if(uNight){ c+=vC*(uTrain?lamplight(vP,n):vec3(.07,.06,.05)); if(uTrain&&vZ>2.&&vZ<3.&&vC.r<.1) c=vec3(1.05,1.,.82); }   // the windows of the T are lit
  finish(c,vP);
}`,
};

export const beam = {
  vs:
    HEAD +
    `
layout(location=0) in vec3 aPos; uniform mat4 uVP; uniform vec3 uCam, uAt; uniform float uTop; out vec2 vT;
void main(){ vec2 side=normalize(vec2(uCam.y-uAt.y,uAt.x-uCam.x)); float w=max(5.,distance(uCam.xy,uAt.xy)*.0028); vT=aPos.xy; gl_Position=uVP*vec4(uAt.xy+side*aPos.x*w,uAt.z+aPos.y*(uTop-uAt.z),1.); }`,
  fs: HEAD + `in vec2 vT; uniform vec3 uGlow; out vec4 o; void main(){ o=vec4(uGlow,pow(1.-abs(vT.x),1.6)*.55*(1.-vT.y)); }`,
};

export const foam = {
  vs:
    HEAD +
    `
layout(location=0) in vec2 aPos; layout(location=1) in vec3 aAt; uniform mat4 uVP; out vec3 vP; out vec3 vT;
void main(){ vP=vec3(aPos,.5); vT=aAt; gl_Position=uVP*vec4(vP,1.); }`,
  fs:
    HEAD +
    COMMON +
    `
in vec3 vP; in vec3 vT;                                        // vT: side -1..1, age 0..1, how close the plane was
void main(){
  float s=abs(vT.x), start=smoothstep(0.,.02,vT.y), arms=smoothstep(.4,.7,s)*(1.-smoothstep(.65,1.,s)), churn=(1.-smoothstep(.1,.6,s))*exp(-vT.y*7.);
  float bubbles=n2(vP.xy*1.3)*.4+n2(vP.xy*4.1)*.3+n2(vP.xy*11.)*.3, a=(arms*1.1+churn*1.5)*start*vT.z*pow(1.-vT.y,1.5);
  finish(vec3(.80,.86,.88)*(SUNC*.55*shadow(vP,vec3(0,0,1))+.28*AMB),vP); o.a=clamp(a*(bubbles*2.6-.55),0.,.9);
}`,
};

export const spray = {
  vs:
    HEAD +
    `
layout(location=0) in vec4 aPos; uniform mat4 uVP; uniform float uPx; out float vA;
void main(){ vA=1.-aPos.w; gl_Position=uVP*vec4(aPos.xyz,1.); gl_PointSize=min(uPx*(.10+.30*aPos.w)/gl_Position.w,uPx*.03); }`,
  fs: HEAD + `in float vA; uniform bool uNight; out vec4 o; void main(){ float r=length(gl_PointCoord-.5)*2.; o=vec4(vec3(.93,.96,.97)*(uNight?.25:1.),(1.-smoothstep(.2,1.,r))*vA*.6); }`,
};

// night only: a point of light with a soft halo. Far ones stay a few pixels wide and get weaker instead
export const glow = {
  vs:
    HEAD +
    `
layout(location=0) in vec4 aPos; layout(location=1) in vec3 aCol; uniform mat4 uVP; uniform float uPx; out vec3 vC;
void main(){ gl_Position=uVP*vec4(aPos.xyz,1.); float d=max(gl_Position.w,1.), s=aPos.w*uPx*.5/d, least=uPx*.0036; gl_PointSize=min(max(s,least),uPx*.05); vC=aCol*pow(min(s/least,1.),.6)*exp(-d/3200.); }`,
  fs: HEAD + `in vec3 vC; out vec4 o; void main(){ float r=min(length(gl_PointCoord-.5)*2.,1.); o=vec4(vC*(1.4*exp(-r*r*6.)+.2*(1.-r)*(1.-r)),1.); }`,
};

// night only: what the headlights and tail lights of a moving car throw on the road
export const headlight = {
  vs:
    HEAD +
    `
layout(location=0) in vec2 aPos; layout(location=3) in vec3 aAt; layout(location=4) in vec4 aLook; uniform mat4 uVP; uniform vec3 uCam; out vec2 vQ; flat out float fK;
void main(){
  vec3 at=vec3(aAt.xy*.15-3810.,aAt.z*.01-9.75); float a=aLook.x*3.14159265/256.; mat2 m=mat2(cos(a),sin(a),-sin(a),cos(a));
  vQ=vec2(aPos.x*15.+9.,aPos.y*5.); fK=1.-smoothstep(430.,640.,distance(uCam,at)); gl_Position=fK>0.?uVP*vec4(at+vec3(m*vQ,0.),1.):vec4(0.);
}`,
  fs:
    HEAD +
    `
in vec2 vQ; flat in float fK; out vec4 o;
void main(){
  float x=vQ.x, w=.9+max(x,0.)*.13, front=smoothstep(2.,6.,x)*(1.-smoothstep(6.,23.,x))*exp(-vQ.y*vQ.y/(w*w)), back=exp(-dot(vQ+vec2(3.4,0.),vQ+vec2(3.4,0.))*.5);
  o=vec4((vec3(.42,.39,.32)*front+vec3(.30,.02,.01)*back)*fK,1.);
}`,
};

// the pool of light under each street lamp, drawn from above into the map of lights
export const pool = {
  vs:
    HEAD +
    `layout(location=0) in vec3 aPos; uniform float uSize; void main(){ gl_Position=vec4((aPos.xy+3810.)/vec2(9144.,7620.)*2.-1.,0.,1.); gl_PointSize=uSize; }`,
  fs: HEAD + `out vec4 o; void main(){ vec2 q=(gl_PointCoord-.5)*48.; float d=dot(q,q); o=vec4(pow(1.+d/42.,-1.7)*(1.-smoothstep(300.,576.,d))); }`,
};

// night only: the finished picture once more, crisper, and with the glare of bright lights around them, taken from its small copies. No point gets much brighter or darker than what is beside it, so lights have no rims
export const sharpen = {
  vs: asphalt.vs,
  fs:
    HEAD +
    `
uniform sampler2D uPicture; out vec4 o;
vec3 glare(vec2 q,float l){                                  // four looks at a small copy, so its squares do not show
  vec2 e=exp2(l)*.6/vec2(textureSize(uPicture,0)); vec3 s=vec3(0);
  for(int i=0;i<4;i++) s+=textureLod(uPicture,q+e*vec2(i<2?-1.:1.,(i&1)==0?-1.:1.),l).rgb; s*=.25; return s*s;
}
vec3 at(int x,int y){ return texelFetch(uPicture,clamp(ivec2(gl_FragCoord.xy)+ivec2(x,y),ivec2(0),textureSize(uPicture,0)-1),0).rgb; }
void main(){
  vec3 c=at(0,0), a=at(1,0), b=at(-1,0), f=at(0,1), g=at(0,-1), lo=min(c,min(min(a,b),min(f,g))), hi=max(c,max(max(a,b),max(f,g))), room=(hi-lo)*.2;
  vec2 q=gl_FragCoord.xy/vec2(textureSize(uPicture,0)); c=clamp(c+(c*4.-a-b-f-g)*.6,lo-room,hi+room);
  vec3 s=(glare(q,2.5)*.35+glare(q,4.)*.5+glare(q,5.5)*.6)*vec3(1.,.86,.70); o=vec4(1.-(1.-clamp(c,0.,1.))*(1.-min(s,.5)),1.);
}`,
};

const NOTHING = HEAD + 'void main(){}';
export const depth = {
  vs: HEAD + DECODE + `layout(location=0) in vec3 aPos; uniform mat4 uVP; void main(){ gl_Position=uVP*vec4(uLo+uSpan*aPos,1.); }`,
  fs: NOTHING,
};
export const treeDepth = {
  vs: HEAD + TREE_VS + 'void main(){ vLeaf=aLeaf; gl_Position=uVP*vec4(aAt.xyz+spin(aPos)*aAt.w,1.); }',
  fs: HEAD + 'in vec2 vLeaf; uniform sampler2D uLeaves; void main(){ if(vLeaf.x>-.5&&texture(uLeaves,vLeaf).b<.45) discard; }',
};
// draws the city from straight above and writes heights instead of colours: (z + 10 m) x 64 in two bytes
export const heights = {
  vs:
    HEAD +
    DECODE +
    `layout(location=0) in vec3 aPos; uniform mat4 uVP; out float vZ; void main(){ vec3 p=uLo+uSpan*aPos; vZ=p.z; gl_Position=uVP*vec4(p,1.); }`,
  fs: HEAD + `in float vZ; out vec4 o; void main(){ float h=floor((vZ+10.)*64.); o=vec4(floor(h/256.)/255.,mod(h,256.)/255.,0.,1.); }`,
};
