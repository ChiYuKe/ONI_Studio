// World positions are in cells, with row zero at the top. Both passes use the same SIM texture.
export const vertex=`#version 300 es
precision highp float;
layout(location=0) in vec4 rect;
layout(location=1) in vec4 uv;
layout(location=2) in vec2 flags;
uniform vec4 camera;
uniform bool objects;
uniform float seconds;
out vec2 pos;
out vec2 tex;
flat out float kind;
void main(){
  vec2 corner=vec2(gl_VertexID & 1,gl_VertexID >> 1);
  vec2 pixel=corner;
  pos=camera.xy+corner*camera.zw;
  if(objects){
    vec2 local=corner-.5;
    if(flags.x==1.)local=vec2(-local.y,local.x);
    if(flags.x==2.)local=-local;
    if(flags.x==3.)local=vec2(local.y,-local.x);
    if(flags.x==5.)local.x=-local.x;
    if(flags.x==6.)local.y=-local.y;
    pos=rect.xy+(local+.5)*rect.zw;
    pixel=(pos-camera.xy)/camera.zw;
  }
  tex=uv.xy+uv.zw*corner;
  kind=flags.y;
  if(objects && kind<0.){
    // Float mod can return count at exact loop boundaries (e.g. 41/41),
    // sampling the next clip for one frame. Keep atlas addressing integral.
    uint tick=uint(floor(seconds*uv.z));
    uint index=uint(uv.x)+(tick+uint(uv.w))%uint(uv.y);
    // Negative sprite kinds encode the current idle atlas grid width.
    uint grid=uint(-kind);
    uint rows=(uint(uv.y)+grid-1u)/grid;
    tex=(vec2(index%grid,index/grid)+corner)/vec2(grid,rows);
  }
  gl_Position=vec4(pixel*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
}`

const common=`#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D sim;
uniform highp usampler2D palette;
uniform highp usampler2D worldData;
uniform float seconds;
uniform uint waste;
uniform vec2 pod;
uniform float pixels;
uniform bool grid;
in vec2 pos;
out vec4 result;
uvec4 cell(vec2 p){
  ivec2 i=ivec2(floor(p));
  return texelFetch(sim,clamp(i,ivec2(0),textureSize(sim,0)-1),0);
}
uvec4 material(uint id){return texelFetch(palette,ivec2(int(id),0),0);}
uvec4 world(vec2 p){
  return texelFetch(worldData,clamp(ivec2(floor(p)),ivec2(0),textureSize(worldData,0)-1),0);
}
float podLight(){
  vec2 d=pos-pod-vec2(.5,-1.5);
  return pow(max(0.,1.-length(d)/5.),1.55);
}
vec3 lines(vec3 c){
  vec2 d=fract(pos)*pixels;
  return grid && pixels>=6. && min(d.x,d.y)<1. ? mix(c,vec3(1),.16):c;
}
uvec4 properties(uint id){return texelFetch(palette,ivec2(int(id),1),0);}
`

const surface=`
uniform sampler2D liquidMask;
uniform sampler2D sceneColor;
uniform sampler2D steam;
uniform sampler2D liquids;
uniform sampler2D oilAtlas;
uniform float scrollSpeeds[11];
// Catmull-Rom over 4x4 cell centres. Combine the two positive middle
// coefficients in each dimension with the sampler's bilinear filter.
vec4 waterField(vec2 p){
  vec2 size=vec2(textureSize(liquidMask,0));
  vec2 base=floor(p-.5)+.5,f=p-base;
  vec2 a=-.5*f*(1.-f)*(1.-f),d=-.5*f*f*(1.-f);
  vec2 middle=1.-a-d,c=f*(.5+f*(2.-1.5*f));
  vec2 lo=(base-1.)/size,mid=(base+c/middle)/size,hi=(base+2.)/size;
  vec3 xs=vec3(lo.x,mid.x,hi.x),ys=vec3(lo.y,mid.y,hi.y);
  vec3 wx=vec3(a.x,middle.x,d.x),wy=vec3(a.y,middle.y,d.y);
  vec4 value=vec4(0);
  for(int y=0;y<3;y++)for(int x=0;x<3;x++)
    value+=wx[x]*wy[y]*textureLod(liquidMask,vec2(xs[x],ys[y]),0.);
  return value;
}
// Klei/Liquid's horizontal sine distortion with the freeze/boil overrides.
float distort(float temperature){
  float warm=clamp(temperature*10.,0.,1.);
  float boil=max(0.,(temperature-.8)*5.);
  float y=float(textureSize(sim,0).y)-pos.y;
  float phase=6.2832*y*mix(1.,.84,boil)+seconds*mix(1.,1.002,boil);
  return sin(phase*warm)*warm*mix(.018,.048,boil);
}
// Water.mat uses five steps for waves and four for caustics with Unity's _Time.x (seconds / 20).
// Keep the phase in world cells so zoom and tiled exports share one pattern.
float waterFocus(vec2 wp,float frequency,float speed,int steps){
  vec2 phase=fract(wp*(frequency/20.))*6.2831853-250.;
  vec2 ray=phase;
  float energy=1.;
  for(int i=1;i<=steps;i++){
    float t=seconds*(speed/20.)*(1.-3.5/float(i));
    ray=phase+cos(t+vec2(-ray.x,ray.x))+sin(t+vec2(ray.y,-ray.y));
    vec2 slope=vec2(sin(t+ray.x),cos(t+ray.y))*200./phase;
    // Equivalent to 1 / length(1 / slope), including zero crossings.
    energy+=abs(slope.x*slope.y)*inversesqrt(max(dot(slope,slope),1e-12));
  }
  float focus=1.17-pow(energy/float(steps),1.4);
  focus*=focus;
  focus*=focus;
  return focus*focus;
}
vec3 waterLight(vec2 wp,float depth,float shore){
  float t=1.21*seconds;
  float shafts=0.,arc=0.;
  vec2 source=pod+vec2(.5,-1.5),delta=pos-source;
  float r=length(delta);
  if(r<10.){
    // Angular samples spread out from the lens. Test solid occupancy along
    // the light path so rock blocks the fan while mesh remains permeable.
    vec2 direction=delta/max(.01,r);
    vec2 angular=direction*.57+vec2(.025*sin(.54*t),.014*cos(.6*t));
    float fan=textureLod(steam,angular,4.).r;
    float streaks=textureLod(steam,angular*.47+vec2(.23,t*.004),2.).r;
    float visible=1.;
    vec2 size=vec2(textureSize(liquidMask,0));
    for(int i=1;i<=6;i++)visible*=1.-textureLod(liquidMask,(source+delta*(float(i)/7.))/size,0.).r;
    float falloff=visible*(1.-smoothstep(2.,10.,r));
    float spread=cos(10.*direction.y+.64*sin(t*.42)+1.7*direction.x);
    shafts=falloff*(.18+.38*smoothstep(-.3,1.,spread)+.98*smoothstep(.25,.61,fan)+.42*smoothstep(.31,.59,streaks));
    // A moving caustic envelope forms where the spreading rays converge.
    // Sample along and across the fan, not along the screen or cell grid.
    vec2 axis=normalize(vec2(.26+.16*sin(t*.37),1.));
    float along=dot(delta,axis),across=dot(delta,vec2(axis.y,-axis.x));
    float crest=along+.012*across*across-4.85-.65*sin(t*.59+across*.17+.92)-.15*cos(t*.85+across*.51+1.7);
    float envelope=.5+.5*cos(1.17*across*.49+2.45+.83*sin(.7*t)-.28*t);
    float width=.14+.14*(1.-envelope)+.5/pixels;
    float d=crest/width;
    arc=sqrt(falloff)*envelope*(.63*exp(-d*d)+.52*exp(-.068*d*d));
  }
  float caustics=1.2*waterFocus(wp,1.17,1.21,4)*(.78+.22*depth)*(1.+.33*shafts)+1.04*arc;
  return (vec3(.29,.58,.64)*caustics+vec3(.048,.17,.22)*shafts)*(1.-.85*shore);
}
`

const geologyPass=`
uniform sampler2D rocks;
uniform highp sampler2DArray stars;
uniform vec4 skyView;
uniform float daylight;
uniform int background;
uniform bool textured;

vec4 skyLayer(vec2 uv,float layer,float lod){
  vec4 night=textureLod(stars,vec3(uv,layer),lod);
  vec4 day=textureLod(stars,vec3(uv,layer+3.),lod);
  return mix(night,day,daylight);
}
// skyView supplies the sampling origin separately from the moving canvas.
// Both axes use viewport width so the star field keeps its aspect ratio.
vec3 spaceSky(){
  vec2 uv=(pos-skyView.xy+.5*skyView.zw)*1.5/skyView.z;
  vec2 pan=skyView.xy/vec2(textureSize(sim,0))-vec2(0.,1.);
  float lod=log2(1.5*float(textureSize(stars,0).x)/(skyView.z*pixels));
  vec3 sky=skyLayer(uv*3.,0.,lod+log2(3.)).rgb;
  vec4 farStars=skyLayer(uv+.01*pan,1.,lod);
  vec4 nearStars=skyLayer(uv+.02*pan,2.,lod);
  return mix(mix(sky,farStars.rgb,farStars.a),nearStars.rgb,nearStars.a);
}

vec3 art(int slot,vec2 p,float period){
  vec2 start=vec2(slot%16,slot/16)*256.;
  float lod=clamp(log2(256./(period*pixels)),0.,5.);
  float inset=exp2(ceil(lod))*.54;
  vec2 uv=start+inset+fract(p/period)*(256.-2.*inset);
  return textureLod(rocks,uv/vec2(textureSize(rocks,0)),lod).rgb;
}
uniform sampler2D shineAtlas;
uniform vec4 shineView;
vec2 shineSample(int slot,vec2 uv,float lod){
  vec2 origin=vec2(slot%8,slot/8)*256.;
  float inset=.54*exp2(ceil(lod));
  vec2 at=origin+inset+fract(uv)*(256.-2.*inset);
  return textureLod(shineAtlas,at/vec2(textureSize(shineAtlas,0)),lod).rg;
}
vec3 reflection(uint id,vec2 wp,float period){
  ivec2 addr=ivec2(int(id),textureSize(palette,0).y-3);
  uvec4 slots=texelFetch(palette,addr,0);
  if(slots.x==0u)return vec3(0);
  vec4 st=vec4(texelFetch(palette,addr+ivec2(0,1),0))*.01;
  vec4 tint=vec4(texelFetch(palette,addr+ivec2(0,2),0))/255.;
  vec2 uv=wp/period;
  float lod=log2(256./(period*pixels));
  float coverage=shineSample(int(slots.x)-1,uv,clamp(lod,0.,5.)).r;
  vec2 center=shineView.xy;
  vec2 noiseUV=uv*st.xy+(center+shineView.w*.05)*st.zw;
  vec2 n=shineSample(int(slots.y),noiseUV,clamp(lod+log2(max(st.x,st.y)),0.,5.))*2.-1.;
  float angle=dot(center,vec2(.2,.1));
  vec2 screen=(wp*vec2(1.,-1.)-center)/shineView.zw+.5;
  vec2 wave=sin(screen*(float(slots.z)*.01))*2.-1.;
  vec2 rotated=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*wave;
  return tint.rgb*tint.a*coverage*clamp(dot(rotated,n),0.,1.);
}
vec3 zoneColor(uint id){
  return vec3(texelFetch(palette,ivec2(16,6+int(id)),0).rgb)/255.;
}
vec3 zoneLight(uvec4 ids,vec4 weights){
  vec3 a=zoneColor(ids.x);
  if(all(equal(ids,ids.xxxx)))return a;
  return a*weights.x+zoneColor(ids.y)*weights.y+zoneColor(ids.z)*weights.z+zoneColor(ids.w)*weights.w;
}
vec3 backdrop(uint id,vec2 wp){
  if(id==254u)return spaceSky();
  if(id==255u)return vec3(.036,.052,.068);
  return art(background+int(id),wp,20./1.1);
}
// BackwallArray blends sampled colours, never texture indices. Explicit space
// is transparent to the sky; unassigned cells between worlds stay dark.
vec3 zoneBackground(uvec4 ids,vec4 weights,vec2 wp){
  if(all(equal(ids,ids.xxxx)))return backdrop(ids.x,wp);
  bvec4 sky=equal(ids,uvec4(254));
  vec3 col=vec3(0);
  for(int i=0;i<4;i++){
    if(!sky[i])col+=weights[i]*backdrop(ids[i],wp);
  }
  if(!any(sky))return col;
  // The game's coverage test is alpha^2 > 0.5. Feather over one screen pixel.
  float cover=dot(weights,vec4(not(sky)));
  float edge=min(.25,.5/pixels);
  float fade=smoothstep(sqrt(.5)-edge,sqrt(.5)+edge,cover);
  return col*fade+spaceSky()*(1.-cover*fade);
}
uint groundId(vec2 p){
  uvec4 m=cell(p);
  return material(m.r).a==3u && m.b==0u?m.r:0u;
}
uniform sampler2D groundMasks;
uniform sampler2D steam;
uniform vec3 gasTime;
uniform sampler2D gasField;

vec3 zoneTint(vec3 rgb,vec3 zone,float strength){
  // Use the zone hue/saturation at the original material lightness (Klei/Substance).
  float l=(max(rgb.r,max(rgb.g,rgb.b))+min(rgb.r,min(rgb.g,rgb.b)))*.5;
  float z=(max(zone.r,max(zone.g,zone.b))+min(zone.r,min(zone.g,zone.b)))*.5;
  return mix(rgb,l+(zone-z)*(min(l,1.-l)/max(.001,min(z,1.-z))),strength);
}
vec2 maskAt(int bits,vec2 uv,uvec4 data){
  if(bits==15)return vec2(1);
  uvec3 entry=texelFetch(palette,ivec2(bits,6+int(data.r)),0).rgb;
  int slot=int(entry.x+((entry.y*data.b)>>8));
  if(entry.z==1u)uv=vec2(1.-uv.y,uv.x);
  if(entry.z==2u)uv=1.-uv;
  if(entry.z==3u)uv=vec2(uv.y,1.-uv.x);
  // The 8px gutter is black. Level 3 is the last mip aligned to the inner rectangle.
  float lod=clamp(log2(176./pixels),0.,3.);
  float pad=.5*exp2(ceil(lod));
  vec2 at=vec2(slot%16,slot/16)*192.+8.+clamp(uv*176.,pad,176.-pad);
  return textureLod(groundMasks,at/vec2(textureSize(groundMasks,0)),lod).rg;
}
uint rankOf(uint id){
  if(id==0u || material(id).a!=3u)return 0u;
  return max(properties(id).g,1u);
}
// One cell-centred quad per four neighbours, in top-left, top-right, bottom-left, bottom-right order.
vec4 geology(uvec4 ids,vec2 uv,uvec4 data,vec3 zone,vec2 wp,float openAir,bool wall){
  uvec4 order=uvec4(rankOf(ids.x),rankOf(ids.y),rankOf(ids.z),rankOf(ids.w));
  if(all(equal(order,uvec4(0))))return vec4(0);
  uint chosen=0u,highest=0u;
  vec2 mask=vec2(0);
  int shape=0;
  for(int i=0;i<4;i++){
    uint rank=order[i];
    if(rank<=highest)continue;
    ivec4 activeCells=ivec4(greaterThanEqual(order,uvec4(rank)));
    int bits=activeCells.x*8+activeCells.y*4+activeCells.z*2+activeCells.w;
    vec2 v=maskAt(bits,uv,data);
    if(v.y>.6){chosen=ids[i];highest=rank;mask=v;shape=bits;}
  }
  if(highest==0u)return vec4(0);
  uvec4 prop=properties(chosen);
  vec3 color=prop.x>0u?art(int(prop.x)-1,wp,max(1.,float(prop.b)*.25)):vec3(material(chosen).rgb)/255.;
  float edge=shape==15?0.:min(.71,pow(1.55*openAir,3.))*(wall?.35:1.);
  color*=.235+edge;
  color+=reflection(chosen,wp,max(1.,float(prop.b)*.25));
  color=zoneTint(color*mask.r,zone,.4);
  return vec4(color,1.);
}
vec3 gasAt(vec2 p){
  uvec4 m=material(cell(p).r);
  return m.a==1u || m.a==2u?vec3(m.rgb)/255.:vec3(0);
}
// Klei/Flow integrates the same velocity into two UV offsets, resetting the
// invisible layer at each half cycle. Use explicit mip levels under divergent control flow.
float gasDetail(vec2 worldPos,vec2 offset,float scale,float danger){
  vec2 uv=(worldPos/scale+offset)*vec2(1.,-1.);
  vec2 detail=textureLod(steam,uv,max(0.,log2(1024./(pixels*scale)))).rg;
  return mix(detail.r,detail.g,danger);
}
vec3 atmosphere(vec3 back,vec3 zone,vec2 p,vec2 uv,vec2 origin){
  vec4 field=textureLod(gasField,pos/vec2(textureSize(gasField,0)),0.);
  if(field.r<=0.)return back;
  vec3 tint=mix(mix(gasAt(origin),gasAt(origin+vec2(1,0)),uv.x),
                mix(gasAt(origin+vec2(0,1)),gasAt(origin+1.),uv.x),uv.y);
  vec2 flow=(field.ba*255.-128.)/127.*.21;
  vec2 minFlow=vec2(.0001,-.0001);
  float bg=gasDetail(p,(flow+minFlow)*(.5*gasTime.y),17.,field.g);
  float fg=gasDetail(p,(flow-minFlow)*(.5*gasTime.z),25.,field.g);
  float phase=abs(fract(gasTime.x*.25)-.5)*2.;
  float detail=mix(bg,fg,phase);
  // GasTest.mat: opacity range (1,1), RGB24 zone alpha=1, space scale 2, alpha .5.
  float alpha=.5*min(1.,detail*detail*field.r*2.);
  vec3 lit=tint*sqrt(mix(.8455882,1.,clamp(podLight(),0.,1.)));
  // TerrainBG draws Gas and GasFront over the natural backdrop.
  return mix(back,zoneTint(lit,zone,.1),alpha*(2.-alpha));
}
`

const materials=`
vec3 fluid(int id,float depth){
  vec3 a=vec3(texelFetch(palette,ivec2(id,2),0).rgb);
  vec3 b=vec3(texelFetch(palette,ivec2(id,3),0).rgb);
  vec3 c=vec3(texelFetch(palette,ivec2(id,4),0).rgb);
  if(dot(c,c)==0.)c=b;
  return mix(mix(a,b,smoothstep(0.,.45,depth)),c,smoothstep(.45,1.,depth))/255.;
}
vec3 liquidSample(int slice,vec2 p){
  // SubstanceTexture.None is zero; the texture array starts with Magma.
  if(slice<0 || slice>=11)return vec3(0);
  float lod=clamp(log2(61./pixels),0.,5.);
  float inset=exp2(ceil(lod))*.5/512.;
  vec2 uv=vec2(slice%4,slice/4)+clamp(fract(p*.12-vec2(0.,seconds*scrollSpeeds[slice])),inset,1.-inset);
  return textureLod(liquids,uv*.25,lod).rgb;
}
float particles(int slice,vec2 p){
  vec2 sampleRG=liquidSample(slice,p).rg;
  return sampleRG.r+sampleRG.g;
}
// A covered film fills the geometry, but its optical contribution increases
// toward the floor. Only the liquid immediately above can show through it.
struct Mixture {
  vec3 dye;
  float heat,opaque,clearWater,silt,caustics,glow,chlorine,oil;
};
int contribute(inout Mixture mixIn,vec2 q,uvec4 m,float h,float w){
  int slice=int(properties(m.r).a)-1;
  vec3 tint=fluid(int(m.r),h);
  mixIn.dye+=w*tint;
  mixIn.heat+=w*float(world(q).a)/255.;
  if(slice==3 || slice==0 || slice==1)mixIn.opaque+=w;
  if(slice==2 || slice==10)mixIn.silt+=w;
  // Brine fades to white at depth. Classify by surface tint, not interpolated dye.
  if(slice<0 || slice==6){
    uvec3 top=texelFetch(palette,ivec2(int(m.r),2),0).rgb;
    if(top.b>top.r && top.g>top.r)mixIn.clearWater+=w;
  }
  uvec4 effects=texelFetch(palette,ivec2(int(m.r),5),0);
  mixIn.caustics+=w*float(effects.r);
  mixIn.chlorine+=w*float(effects.g);
  mixIn.oil+=w*float(effects.a);
  if(m.r==waste)mixIn.glow+=w*float(m.b)/255.;
  return slice;
}
float bubbles(vec2 uv,float radius){
  vec2 id=floor(uv);
  float seed=fract(52.982*fract(dot(id,vec2(.06711,.00583))));
  vec2 center=.2+.6*fract(vec2(17.1,36.7)*seed);
  float d=length(fract(uv)-center)/radius;
  return step(.48,seed)*(1.-smoothstep(.62,1.,d))*(.36+.64*smoothstep(.3,.7,d));
}
`
export const terrain=common+geologyPass+`
void main(){
  gl_FragDepth=1.;
  uvec4 center=cell(pos),info=material(center.r);
  vec3 base=vec3(info.rgb)/255.;
  if(!textured){result=vec4(lines(base),1);return;}
  vec2 wp=pos-vec2(0,textureSize(sim,0).y);
  vec2 o=floor(pos-.5)+.5,uv=pos-o;
  vec2 a=o,b=o+vec2(1,0),c=o+vec2(0,1),d=o+1.;
  uvec4 wa=world(a),data=world(b),wc=world(c),wd=world(d);
  vec4 weights=vec4(1.-uv.x,uv.x,1.-uv.x,uv.x)*vec4(1.-uv.y,1.-uv.y,uv.y,uv.y);
  vec3 zone=zoneLight(uvec4(wa.r,data.r,wc.r,wd.r),weights);
  uvec4 ids=uvec4(groundId(a),groundId(b),groundId(c),groundId(d));
  vec4 solids=vec4(notEqual(ids,uvec4(0)));
  float openAir=1.-dot(solids,weights);
  vec4 ground=geology(ids,uv,data,zone,wp,openAir,false);
  if(ground.w>.99){gl_FragDepth=0.;result=vec4(lines(ground.rgb),1);return;}
  vec3 col=zoneBackground(uvec4(cell(a).g,cell(b).g,cell(c).g,cell(d).g),weights,wp);
  uvec4 walls=uvec4(wa.g,data.g,wc.g,wd.g);
  float freeWall=dot(vec4(equal(walls,uvec4(0))),weights);
  vec4 wall=geology(walls,uv,data,zone,wp,freeWall*openAir,true);
  col=mix(col,wall.rgb,wall.w);

  col=atmosphere(col,zone,wp*vec2(1.,-1.),uv,o);
  result=vec4(col+vec3(.46,.82,.85)*podLight(),0.);
}`

export const liquid=common+surface+materials+`
uniform vec4 camera;
void main(){
  vec2 screen=gl_FragCoord.xy/vec2(textureSize(sceneColor,0));
  vec4 scene=textureLod(sceneColor,screen,0.);
  result=vec4(lines(scene.rgb),1.);
  if(scene.a>.99)return;
  vec2 mapSize=vec2(textureSize(liquidMask,0));
  vec4 local=textureLod(liquidMask,pos/mapSize,0.);
  if(local.g<=0.)return;
  // Covered cells are full. At a free edge combine the interpolated liquid
  // amount with the solid and gas masks before testing the waterline.
  vec4 field=local.g>.999 && local.a>.999?local:waterField(pos);
  if(field.g<.01)return;
  float gas=1.-field.r-field.g;
  float exposed=smoothstep(.0,.45,local.b);
  float value=pow(clamp(field.a,0.,1.),2.2)+field.r-gas;
  vec2 wp=vec2(pos.x,mapSize.y-pos.y);
  // Waves affect the free surface only. Limit displacement on thin films.
  if(exposed>0. && value<1.){
    float wave=5.*waterFocus(wp,1.,2.,5);
    value+=.48*wave/(.8+wave)*exposed*local.a;
    // Let a shallow film reach above the irregular silhouette of its floor.
    value+=exposed*(1.-smoothstep(.04,.32,local.a))*max(0.,field.r)*1.25;
  }
  float range=mix(.04,.09,clamp((camera.w*.5-4.)/16.,0.,1.));
  float wet=smoothstep(.31-range,.31+range,value);
  // The free boundary can face sideways under an overhang. A film on
  // solid ground also has a free surface even where its alpha falls.
  float air=max(0.,1.-local.r-local.g);
  float boundary=max(exposed,smoothstep(.0,.16,air));
  float rim=boundary*(1.-smoothstep(.31,1.,value));
  vec2 o=floor(pos-.5)+.5,uv=pos-o;
  vec2 f=smoothstep(vec2(0),vec2(1),uv);
  vec4 weights=vec4(1.-f.x,f.x,1.-f.x,f.x)*vec4(1.-f.y,1.-f.y,f.y,f.y);
  float total=0.,depth=0.;
  Mixture blend=Mixture(vec3(0.),0.,0.,0.,0.,0.,0.,0.,0.);
  ivec4 slices=ivec4(-1),upperSlices=ivec4(-1);
  vec4 upperWeights=vec4(0.);
  for(int i=0;i<4;i++){
    vec2 q=o+vec2(i&1,i>>1);
    uvec4 m=cell(q);
    if(material(m.r).a!=2u){weights[i]=0.;continue;}
    float w=weights[i];
    float h=clamp(((float(m.a)-49.)/32.+pos.y-q.y)/5.,0.,1.);
    if(m.b<255u && q.y>=1.){
      vec2 above=q-vec2(0,1);
      uvec4 other=cell(above);
      if(other.r!=m.r && material(other.r).a==2u){
        float amount=float(m.b)/255.;
        float film=(1.-amount)*mix(.22,1.,smoothstep(.0,.75,float(other.b)/255.));
        float floorTint=mix(.52,.84,smoothstep(.0,.35,amount))*smoothstep(-.45,.5,pos.y-q.y);
        upperWeights[i]=w*film*(1.-floorTint);
        upperSlices[i]=contribute(blend,above,other,h,upperWeights[i]);
        weights[i]-=upperWeights[i];
      }
    }
    slices[i]=contribute(blend,q,m,h,weights[i]);
    depth+=w*h;
    total+=w;
  }
  if(total<.0001)return;
  depth/=total;
  vec3 dye=blend.dye/total;
  float heat=blend.heat/total,opaque=blend.opaque/total,clearWater=blend.clearWater/total;
  float silt=blend.silt/total,glow=blend.glow/total,caustics=blend.caustics/total;
  float light=podLight();
  float shore=smoothstep(.02,.60,field.r);
  float object=1.-abs(2.*scene.a-1.);
  float scatter=exposed*smoothstep(.0,.85,local.a)*(1.-object)*(1.-opaque);
  vec3 dry=scene.rgb+scatter*dye*(.23+light*.45+.36*clearWater);
  if(wet<=0.){result=vec4(lines(dry),1.);return;}
  vec2 ripple=vec2(distort(heat),.12*rim);
  vec4 through=textureLod(sceneColor,screen+ripple/camera.zw,0.);
  if(through.a>.85)through=scene;
  object=1.-abs(2.*through.a-1.);
  vec2 refracted=wp+ripple;
  float detail=0.,magma=0.;
  for(int i=0;i<4;i++){
    if(slices[i]==0)magma+=weights[i];
    else if(slices[i]>0)detail+=weights[i]*particles(slices[i],refracted);
    if(upperSlices[i]==0)magma+=upperWeights[i];
    else if(upperSlices[i]>0)detail+=upperWeights[i]*particles(upperSlices[i],refracted);
  }
  detail/=total;
  float shade=(.72-.10*depth+.14*clearWater)*(1.-.32*shore);
  vec3 body=dye*shade;
  // Keep steam noise for turbid liquids and brine, away from focused water.
  float haze=max(0.,clearWater-caustics);
  if(haze+silt>0.){
    float t=1.21*seconds;
    vec2 phase=1.17*refracted;
    vec2 drift=sin(phase+t)+cos(phase.yx*1.2-t*.73);
    float noise=textureLod(steam,refracted*.16+.025*drift,1.).r;
    float rays=textureLod(steam,vec2((wp.x+.16*wp.y)*.14,wp.y*.03)+drift*.012,1.).r;
    body+=haze*vec3(.05,.18,.22)*((noise-.32)+.65*(rays-.32));
    body+=dye*silt*(.15*(noise-.40)-.90*(detail-.075));
  }
  body+=clearWater*vec3(.055,.095,.13)*smoothstep(.15,.9,depth);
  body+=caustics*vec3(.044,-.055,-.11)*depth;
  body+=light*(.35*dye+vec3(.06,.10,.11));
  body+=vec3(.23,.36,.015)*smoothstep(.02,.88,glow);
  // Crude oil gets its own dark base and iridescent texture below.
  float dark=opaque*(1.-smoothstep(.0,.34,max(dye.r,max(dye.g,dye.b))));
  float oil=clamp(blend.oil/total,0.,1.);
  dark*=1.-oil;
  body+=dark*vec3(.095,.115,.12);
  if(oil>0.){
    // Unity UVs scroll upwards in a bottom-origin texture. Keep the oil
    // colour and premultiplied highlights aligned in the top-down atlas.
    vec2 uv=refracted*vec2(.12,-.12)+vec2(0.,seconds*scrollSpeeds[3]);
    float lod=clamp(log2(61./pixels),0.,5.);
    float inset=exp2(ceil(lod))*.5/512.;
    uv.y=.5*clamp(fract(uv.y),inset,1.-inset);
    vec3 film=textureLod(oilAtlas,uv,lod).rgb;
    vec3 reflection=textureLod(oilAtlas,uv+vec2(0.,.5),lod).rgb;
    body+=oil*(vec3(.022,.013,.004)+.28*film+.16*reflection);
  }
  float alpha=mix(.77,.95,opaque)-.24*dark;
  alpha=mix(alpha,.43+.04*depth+.23*opaque,object);
  alpha=mix(alpha,.98,oil);
  // Keep the pod's emissive core white through the transparent water layer.
  float emission=smoothstep(.8,.99,min(through.r,min(through.g,through.b)))*smoothstep(.0,.25,light);
  alpha*=1.-emission*(1.-opaque);
  vec3 water=mix(through.rgb,body,alpha);
  if(caustics>0.){
    float transmission=caustics*(1.-.82*object)*(1.-emission);
    water+=waterLight(wp,depth,shore)*transmission;
  }
  water+=detail*mix(.065*dye,vec3(.32,.35,.38),clearWater)*(1.-.52*object);
  if(magma>0.){
    // Preserve the native orange cores and yellow veins even deep below the surface.
    // The atlas is top-down, while the liquid pass uses upward-positive world Y.
    vec3 lava=liquidSample(0,vec2(refracted.x,-refracted.y));
    vec3 hot=vec3(1.,.19+.71*lava.g,.08+.76*lava.b);
    float contact=smoothstep(.01,.55,local.r);
    hot=mix(hot,vec3(1.,.265,.135),.78*contact);
    water=mix(water,mix(hot,through.rgb,.32*object),clamp(magma/total,0.,1.));
  }
  // Suspended microbubbles are visible in cold chlorine too, independently of boiling.
  if(blend.chlorine>0.){
    float amount=blend.chlorine/total*(1.-.7*object);
    vec2 p=refracted+vec2(.025*sin(wp.y*3.+seconds),-seconds*.19);
    float fine=bubbles(p*6.7,.18)+bubbles((p+vec2(.41,-seconds*.12))*4.3,.15);
    float bright=bubbles((p+vec2(.1,-seconds*.23))*2.8,.15);
    float flecks=(fine*.095+bright*.16)*smoothstep(4.,22.,pixels);
    float meniscus=exposed*(1.-smoothstep(.34,1.,value));
    water+=amount*(vec3(.12,.13,.04)*(1.-.85*shore)+vec3(.94,1.,.57)*(flecks+.28*meniscus));
  }
  float boil=(heat-.8)*5.;
  if(boil>.178 && pixels>5.){
    vec2 p=refracted+vec2(.01*sin(6.2832*wp.y+seconds),0.);
    float small=bubbles(p/.83333-vec2(0.,seconds*1.36),.052);
    float large=bubbles(p/1.25-vec2(0.,seconds*2.54),.088);
    water+=.147*small*smoothstep(.178,1.,boil)+.298*large*smoothstep(.323,1.,boil);
  }
  vec3 sheen=mix(vec3(.98),dye,.18)+light*.18;
  water=mix(water,sheen,rim*.91);
  result=vec4(lines(mix(dry,water,wet)),1.);
}`

export const sprite=common+`
uniform bool planTint;
uniform vec4 focus;
uniform sampler2D objectsAtlas;
uniform sampler2D entityAtlas;
uniform sampler2D vistaAtlas;
uniform vec3 vistaView;
// Each layer packs its atlas rect, local bounds, UV transform and motion.
uniform vec4 vistaLayers[128];
vec4 vistaSample(int index,vec2 local,vec2 eye){
  vec4 rect=vistaLayers[index],box=vistaLayers[index+1];
  vec4 st=vistaLayers[index+2],motion=vistaLayers[index+3];
  // Invert the game's vertex displacement around the world-space camera.
  vec2 point=(local+eye*motion.xy)/(1.+motion.xy);
  vec2 uv=(point-box.xy)/box.zw;
  if(any(lessThan(uv,vec2(0))) || any(greaterThan(uv,vec2(1))))return vec4(0);
  uv=uv*st.xy+st.zw-eye*motion.zw;
  uv=mix(clamp(uv,0.,1.),fract(uv),notEqual(motion.zw,vec2(0)));
  vec2 size=vec2(textureSize(vistaAtlas,0));
  vec2 footprint=rect.zw*st.xy/(box.zw*(1.+motion.xy)*pixels);
  float lod=clamp(log2(max(footprint.x,footprint.y)),0.,5.);
  vec2 inset=vec2(.5*exp2(ceil(lod)));
  return textureLod(vistaAtlas,(rect.xy+clamp(uv*rect.zw,inset,rect.zw-inset))/size,lod);
}
vec4 vistaColor(int group,vec2 local){
  int count=int(vistaLayers[group].x),start=group+1;
  // Mask and outline are fixed. Export tiles share a centred view per vista.
  vec2 eye=(vistaView.xy-(pos-local))*vistaView.z;
  float mask=vistaSample(start,local,vec2(0)).a;
  vec4 color=vec4(0);
  for(int i=1;i<count;i++){
    bool border=i==count-1;
    if(!border && mask==0.)continue;
    vec4 layer=vistaSample(start+4*i,local,eye);
    if(border)color*=mask;
    color=vec4(layer.rgb*layer.a,layer.a)+color*(1.-layer.a);
  }
  return vec4(color.rgb/max(color.a,.00001),color.a);
}
uniform sampler2D idleAtlas;
uniform sampler2D meshAtlas;
uniform sampler2D podAtlas;
uniform sampler2D poiDoorAtlas;
uniform sampler2D artifactAtlas;
uniform sampler2D metalSpec;
uniform sampler2D metalNormal;
uniform vec4 metalRect;
uniform vec4 camera;
in vec2 tex;
flat in float kind;
void main(){
  if(focus.a<0.){
    bool wall=focus.a< -1.5 && world(pos).g!=0u;
    result=wall?vec4(focus.rgb,.56):vec4(.028,.043,.072,.73);
    return;
  }
  float light=podLight();
  vec4 c;
  if(kind<0.)c=texture(idleAtlas,tex);
  else if(kind==3.)c=texture(podAtlas,tex);
  else if(kind==7.)c=texture(artifactAtlas,tex);
  else if(kind==6.)c=texture(poiDoorAtlas,tex);
  else if(kind>=9.)c=vistaColor(int(kind-9.),tex);
  else if(kind==8.)c=texture(entityAtlas,tex);
  else if(kind>=4.)c=texture(meshAtlas,tex);
  else c=texture(objectsAtlas,tex);
  if(kind!=3. && c.a<.015)discard;
  if(kind==4. || kind==5.){
    // Mesh and rivets sit in the foreground, with liquid visible through the cutouts.
    c.rgb*=kind==4.?vec3(.68,.56,.50):vec3(.99,.89,.83);
  }else{
    c.rgb+=vec3(.14,.21,.20)*light;
  }
  if(kind==3.){
    // Local coordinates from the selected KAnim frame, in cells from the base.
    vec2 d=vec2((tex.x-.5)*4.5,4.25-tex.y*4.5);
    float lens=length(d-vec2(-.02,2.96));
    float width=.84-.22*smoothstep(1.25,2.15,d.y)+.035*cos(11.*d.y);
    float core=max(abs(d.x)-width,abs(d.y-1.22)-.91);
    float plasma=1.-smoothstep(-.12,.09,core);
    float bloom=exp(-max(.0,core)*3.5)+exp(-lens*lens*2.6);
    vec3 shell=c.rgb*.81+vec3(.09,.21,.25)*bloom+vec3(.96,.91,.69)*(1.-smoothstep(.12,.37,lens));
    float alpha=c.a+(1.-c.a)*max(plasma,min(.68,.6*bloom));
    vec3 inner=mix(vec3(.32,.94,1.),vec3(1.),plasma);
    c=vec4(mix(inner,shell,c.a/max(alpha,.001)),alpha);
  }
  if(kind==1.){
    // Klei/TiledBlock's ENABLE_SHINE layer: a world-space normal map sliding
    // with the camera, camera-rotated screen waves, and the metal specular mask.
    // Keep a small base term so the punched-plate glints stay readable at rest.
    vec2 local=(tex-metalRect.xy)/metalRect.zw;
    float mask=texture(metalSpec,local).a;
    vec2 world=vec2(pos.x,-pos.y);
    vec2 eye=vec2(camera.x+camera.z*.5,-(camera.y+camera.w*.5));
    vec2 n=texture(metalNormal,world*.5*.15384616+(eye+vec2(camera.w*.5*.1))*.05).xy*2.-1.;
    float angle=(eye.x*2.+eye.y)*.1;
    vec2 screen=vec2((pos.x-camera.x)/camera.z,(camera.y+camera.w-pos.y)/camera.w);
    vec2 wave=sin(screen)*2.-1.;
    vec2 q=vec2(dot(vec2(cos(angle),sin(angle)),wave),dot(vec2(-sin(angle),cos(angle)),wave));
    c.rgb+=mask*(.25+.75*clamp(dot(q,n),0.,1.));
  }
  if(focus.a>0.){
    float value=dot(c.rgb,vec3(.299,.587,.114));
    c.rgb=focus.rgb*(.55+.78*value)+.22*c.rgb;
    c.a=min(1.,c.a*1.45);
  }
  if(planTint){
    float hatch=step(.65,fract((gl_FragCoord.x+gl_FragCoord.y)/6.));
    c.rgb=mix(c.rgb,vec3(.82,.94,1.),.32+.35*hatch);
    c.a*=.82;
  }
  result=vec4(lines(c.rgb),c.a);
}`
