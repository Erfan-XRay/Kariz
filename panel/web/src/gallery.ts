// Inside a qanat: the gallery under the ground, with the water running along its floor, light
// falling down the wells, a clay lamp in the wall and a bucket on its rope. One fragment shader
// walks each pixel's ray through the gallery, so the light, its reflection in the water and
// the dust in it are worked out, not painted.
//
// It never holds the page up: the still picture of the same view (assets/gallery-*.webp) is
// there first and stays if the browser has no WebGL 2, draws it in software or is too slow.

/** What the scene is told while it runs. */
export interface Gallery {
  /** A key pressed: a drop falls into the water. */
  drop: () => void;
  /** Refused: the lamp gutters. */
  refuse: () => void;
  /** Let in: on along the gallery, to the light. */
  go: () => void;
  stop: () => void;
}

export interface GalleryOptions {
  night: boolean;
  /** Where the end of the gallery is, from the middle of the canvas (-1 to 1). */
  aim: () => { x: number; y: number; zoom: number };
  /** The first frame is on the canvas. */
  onReady: () => void;
  /** Too slow, or the context is gone: back to the still picture. */
  onGiveUp: () => void;
  /** How far along the gallery to stand; it is walked to, not jumped to. Without it: at its start. */
  walk?: () => number;
  /** False while nobody can see the canvas: nothing is drawn. */
  seen?: () => boolean;
  /** For taking the still picture: one frame, at this time. */
  still?: number;
}

const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;
out vec4 o;
uniform vec2 uRes;
uniform vec3 uAim;      // x, y, zoom
uniform vec2 uLook;     // the pointer
uniform float uTime, uZ, uGo, uNight, uGutter, uIn;
uniform vec3 uDrop[3];  // x, z, age
uniform sampler3D uNoise;

const float GAP = 7.0;     // from well to well
const float WATER = -0.93;

float n3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return texture(uNoise,(i+f+.5)/32.).r; }
float path(float z){ return 1.5*sin(z*.085+.25)+.35*sin(z*.21); }
float wellZ(float k){ return k*GAP+4.6; }
vec3 lampAt(float z){ float k=floor((z+4.)/(GAP*2.)); float lz=k*GAP*2.+3.0; return vec3(path(lz)+1.10, .10, lz); }

float bucket(vec3 p){
  // only in the first well: a rope, and the leather bucket at its end
  float wz=wellZ(0.); float sw=sin(uTime*.7)*.05;
  // drawn up as the visitor comes near, out of the way
  vec3 q=p-vec3(path(wz)-.20,.02+3.2*smoothstep(.7,3.1,uZ),wz+.12); q.x-=sw*(q.y-1.8)*-.5;
  float rope=length(q.xz)-.016; rope=max(rope,.2-q.y);
  q/=.82; float r=.17+q.y*.13;
  float body=max(abs(length(q.xz)-r)-.018,abs(q.y)-.2);
  body=min(body,max(length(q.xz)-r,abs(q.y+.18)-.02));
  float hoop=length(vec2(length(q.xy-vec2(0.,.2))-.2,q.z))-.012; hoop=max(hoop,.18-q.y);
  return min(rope,min(body,hoop)*.82);
}

// How far p is from the nearest thing, from inside the gallery.
float map(vec3 p){
  float x=p.x-path(p.z), ax=abs(x);
  float lean=1.-.10*smoothstep(-1.,1.2,p.y);
  float up=max(p.y-.35,0.);
  float d=lean-length(vec2(ax,up*.80));
  float wz=mod(p.z-4.6+GAP*.5,GAP)-GAP*.5;
  float k=floor((p.z-4.6)/GAP+.5);
  float cx=path(wellZ(k));
  float shaft=.62-length(vec2(p.x-cx,wz));
  d=max(d,shaft);
  vec3 l=lampAt(p.z);
  vec3 lq=(p-l)*vec3(1.,.82,1.);
  d=max(d,min(.36-length(lq),p.y-l.y+.235));
  d=min(d,p.y-mix(-1.25,-.84,smoothstep(.50,.74,ax+ (n3(vec3(p.z*1.3,2.,0.))-.5)*.22)));
  // the marks of the pick, and the lumps the ground was left with
  d+=(n3(p*vec3(1.6,1.5,1.3))-.5)*.26+(n3(p*vec3(5.2,3.4,4.6)+7.)-.5)*.085;
  // the lamp: a clay bowl on the sill
  vec3 b=p-l-vec3(-.02,-.20,0.);
  d=min(d,(length(b*vec3(1.,1.9,1.))-.115)*.6);
  if(abs(p.z-wellZ(0.))<1.) d=min(d,bucket(p));
  return d;
}

// The strokes of the pick, slanting down the wall, and the grit: too fine to march through, so
// they only turn the light.
float grain(vec3 p){
  float s=p.z*.75+p.y;
  vec3 q=vec3(p.x*3.,s*9.+n3(p*2.3)*3.,(p.z-p.y*.7)*3.2);
  float cut=abs(n3(q)-.5);
  return cut*.075+n3(p*24.)*.012+n3(p*51.)*.005;
}
vec3 normal(vec3 p,float e,float t){
  vec2 h=vec2(1.,-1.)*e; float g=.80*exp(-t*.10);
  return normalize(h.xyy*(map(p+h.xyy)+g*grain(p+h.xyy))+h.yyx*(map(p+h.yyx)+g*grain(p+h.yyx))+h.yxy*(map(p+h.yxy)+g*grain(p+h.yxy))+h.xxx*(map(p+h.xxx)+g*grain(p+h.xxx)));
}

float march(vec3 ro,vec3 rd,int steps,float far){
  float t=.02;
  for(int i=0;i<steps;i++){ float d=map(ro+rd*t); if(d<.0025*t+.001||t>far) break; t+=d*.78; }
  return min(t,far);
}

vec3 sky(){ return mix(vec3(1.20,.88,.52),vec3(.20,.47,1.05),uNight); }
vec3 flame(){ return vec3(1.,.40,.10)*mix(.55,1.15,uNight); }
float burn(){ return (.86+.14*n3(vec3(uTime*3.1,0.,4.))+.10*sin(uTime*11.)*n3(vec3(uTime,5.,0.)))*(1.-uGutter*.92); }

// The beam leans a little, as the sun is seldom straight overhead.
vec2 axis(float k,float y){ float z=wellZ(k); return vec2(path(z)+(y-1.4)*mix(.16,.07,uNight),z+(y-1.4)*.05); }

// Light on a spot of the wall.
vec3 light(vec3 p,vec3 n,vec3 base){
  vec3 c=base*mix(vec3(.034,.022,.015),vec3(.007,.011,.020),uNight);
  float k0=floor((p.z-4.6)/GAP+.5);
  float ao=clamp(map(p+n*.30)/.30,0.,1.)*.7+.3;
  vec3 s=sky();
  for(float i=-1.;i<1.5;i++){
    float k=k0+i; if(k<0.) continue;
    vec2 a=axis(k,p.y);
    // what the lit floor and water throw back up
    vec3 L=vec3(a.x,-.75,a.y)-p; float r2=dot(L,L);
    c+=base*s*(.95*ao)*(.35+.65*max(dot(n,normalize(L)),0.))/(1.+r2*1.5);
    // what comes out of the mouth of the shaft
    vec3 M=vec3(a.x,1.75,a.y)-p; float m2=dot(M,M);
    c+=base*s*1.05*ao*max(dot(n,normalize(M))*.8+.2,0.)/(1.+m2*1.3);
    // in the beam itself
    float in_=smoothstep(.60,.30,length(p.xz-a));
    c+=base*s*in_*(1.9*max(n.y,0.)+.40);
    // up in the shaft, where the light comes from
    c+=base*s*smoothstep(1.15,2.6,p.y)*3.2*smoothstep(1.1,.5,length(p.xz-vec2(path(wellZ(k)),wellZ(k))));
    // the water's own light, dancing on the walls
    float near=exp(-r2*.55)*smoothstep(1.5,-.8,p.y);
    float w1=n3(vec3(p.x*5.+p.y*4.2,p.z*5.+p.y*2.,uTime*.7)), w2=n3(vec3(p.z*5.6-p.y*4.,p.x*5.+p.y*3.6,uTime*.6+9.));
    float ca=pow(clamp(1.-abs(w1-w2)*1.7,0.,1.),5.);
    c+=base*mix(vec3(.75,.88,.62),vec3(.30,.95,.98),uNight)*ca*near*.85;
  }
  vec3 l=lampAt(p.z), F=l+vec3(-.12,-.03,0.)-p; float f2=dot(F,F);
  c+=base*flame()*burn()*ao*(max(dot(n,normalize(F))*.75+.25,0.))*mix(.62,.95,uNight)/(.24+f2*1.35);
  return c;
}

vec3 stone(vec3 p){
  float a=n3(p*2.1+3.), b=n3(p*vec3(9.,13.,9.)), layer=n3(vec3(1.,p.y*4.5+a*1.2,2.));
  vec3 c=mix(vec3(.42,.29,.20),vec3(.74,.55,.38),a*.6+layer*.5);
  c*=.62+.46*b+.34*n3(p*31.);
  float x=abs(p.x-path(p.z));
  c*=mix(.42,1.,smoothstep(WATER-.02,WATER+.30,p.y));       // wet where the water reaches
  return c;
}

// The light hanging in the dusty air, seen along the ray.
vec3 beams(vec3 ro,vec3 rd,float t){
  vec3 c=vec3(0.); vec3 s=sky();
  float k0=max(0.,floor((ro.z-4.6)/GAP));
  float xz=dot(rd.xz,rd.xz);
  for(float i=0.;i<6.;i++){
    vec2 a=axis(k0+i,.3);
    float q=dot(a-ro.xz,rd.xz)/xz;
    if(q<=0.) continue;
    float y=ro.y+rd.y*min(q,t);
    a=axis(k0+i,y); q=dot(a-ro.xz,rd.xz)/xz;
    vec2 off=ro.xz+rd.xz*q-a; float d=length(off);
    float vis=smoothstep(q-.75,q+.45,t)*smoothstep(0.,.8,q);
    float side=off.x*sign(rd.z);
    float core=smoothstep(.62,.18,d);
    float streak=.62+.55*n3(vec3(side*7.,uTime*.09,i*5.))+.25*n3(vec3(side*17.,uTime*.13,i));
    float smoke=.55+.9*n3(vec3(side*2.2,y*1.5+uTime*.10,q*.7+uTime*.05));
    float low=mix(1.,.62,smoothstep(1.2,-.9,y));
    c+=s*vis*exp(-q*.10)*(core*streak*smoke*low*mix(.74,.66,uNight)+mix(.060,.034,uNight)*exp(-d*d*1.3));
  }
  // the lamp's glow
  vec3 l=lampAt(ro.z+6.5)+vec3(-.05,-.085,0.); float q=dot(l-ro,rd);
  if(q>0.){ float vis=smoothstep(q-1.1,q+.15,t);
    vec3 e=ro+rd*q-l; e.x+=e.y*.22*sin(uTime*5.); e.y=e.y>0.?e.y*(.44+.07*sin(uTime*9.)):e.y*1.1; e.xz*=1.+max(e.y,0.)*9.;
    float d2=dot(e,e); c+=vis*flame()*burn()*(smoothstep(.0042,.0006,d2)*vec3(5.,5.2,3.6)+.006/(d2+.006)+.012/(d2+.09));
  }
  return c;
}

vec3 seen(vec3 ro,vec3 rd,float t,float far){
  vec3 p=ro+rd*t;
  vec3 c=vec3(0.);
  if(t<far-.1){ vec3 n=normal(p,.011+.0025*t,t); vec3 m=stone(p);
    if(abs(p.z-wellZ(0.))<.5&&bucket(p)<.03) m=vec3(.060,.034,.022);
    c=light(p,n,m); }
  float fog=1.-exp(-t*.030);
  return mix(c,sky()*mix(.12,.045,uNight),fog);
}

vec3 dust(vec2 uv,vec3 b){
  float s=0.;
  for(float i=1.;i<4.;i++){
    vec2 g=uv*(5.+i*4.)+vec2(uTime*.05*i,uTime*(.05+.03*i))+i*17.; vec2 id=floor(g), f=fract(g)-.5;
    float h=texture(uNoise,vec3(id/32.+.013,i*.31)).r, h2=texture(uNoise,vec3(id/32.+.41,i*.17)).r;
    vec2 q=f-(vec2(h,h2)-.5)*.7;
    s+=smoothstep(.055,.0,length(q))*smoothstep(.55,.8,h)*(.5+.5*sin(uTime*(.6+h2)+h*40.));
  }
  return b*s*.9;
}

void main(){
  vec2 uv=(gl_FragCoord.xy-.5*uRes)/uRes.y;
  uv-=vec2(uAim.x*.5*uRes.x/uRes.y,uAim.y*.5);
  vec3 ro=vec3(path(uZ)+uLook.x*.14,.10+.018*sin(uTime*.8)+uLook.y*.07,uZ);
  vec3 to=vec3(path(uZ+7.),-.02,uZ+7.);
  vec3 f=normalize(to-ro), r=normalize(cross(vec3(0.,1.,0.),f)), u=cross(f,r);
  vec3 rd=normalize(f*uAim.z+r*uv.x+u*uv.y);
  float far=44.;
  float t=march(ro,rd,72,far);
  float tw=rd.y<-.001?(WATER-ro.y)/rd.y:1e5;
  vec3 c;
  if(tw<t){
    vec3 p=ro+rd*tw; float x=p.x-path(p.z);
    // the current: long along the gallery, quick to the eye
    vec2 g=vec2(0.); float e=.03;
    vec3 a=vec3(x*6.5,p.z*2.4+uTime*1.5,uTime*.45), b=vec3(x*17.,p.z*8.+uTime*3.2,uTime*.8);
    float h0=n3(a)+.35*n3(b);
    g.x=(n3(a+vec3(e*6.5,0.,0.))+.35*n3(b+vec3(e*17.,0.,0.))-h0)/e;
    g.y=(n3(a+vec3(0.,e*2.4,0.))+.35*n3(b+vec3(0.,e*8.,0.))-h0)/e;
    float fade=1./(1.+tw*.10);
    g*=.034*fade;
    for(int i=0;i<3;i++){ vec3 d=uDrop[i]; if(d.z<0.||d.z>3.) continue;
      vec2 v=p.xz-vec2(path(d.y)+d.x,d.y); float l=length(v)+1e-3, w=l-d.z*.85;
      g+=v/l*cos(w*22.)*exp(-w*w*26.)*.34*exp(-d.z*1.3); }
    vec3 n=normalize(vec3(-g.x,1.,-g.y));
    vec3 rr=reflect(rd,n); rr.y=abs(rr.y)+.002;
    float t2=march(p+vec3(0.,.012,0.),rr,34,26.);
    vec3 refl=seen(p,rr,t2,26.)+beams(p,rr,t2);
    float fr=.09+.91*pow(1.-max(dot(-rd,n),0.),4.2);
    float k=floor((p.z-4.6)/GAP+.5); vec2 ax=axis(max(k,0.),WATER);
    float pool=smoothstep(.95,.05,length(p.xz-ax));
    float glint=pow(clamp(1.-abs(n3(vec3(x*13.,p.z*7.+uTime*1.9,uTime*.6))-n3(vec3(x*11.+5.,p.z*9.+uTime*2.3,3.)))*2.,0.,1.),6.);
    vec3 body=mix(vec3(.055,.20,.17),vec3(.012,.115,.135),uNight)*(.18+pool*1.9*(1.+glint*1.1));
    c=mix(body,refl,fr)+sky()*pool*glint*.30;
    c+=beams(ro,rd,tw);
    c=mix(c,sky()*mix(.12,.045,uNight),1.-exp(-tw*.022));
  } else c=seen(ro,rd,t,far)+beams(ro,rd,t);
  vec3 bm=beams(ro,rd,min(t,tw)); c+=dust(uv,bm);
  // on the way out: the light takes over
  c+=sky()*uGo*uGo*(1.6*exp(-dot(uv,uv)*(5.-4.6*uGo)));
  c*=mix(1.30,1.45,uNight)*uIn;
  c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);
  c=pow(clamp(c,0.,1.),vec3(1./2.2)); c=mix(c,c*c*(3.-2.*c),.42);
  vec2 v=gl_FragCoord.xy/uRes-.5; c*=1.-dot(v,v)*.55;
  c+=(texture(uNoise,vec3(gl_FragCoord.xy/32.,fract(uTime*.37))).r-.5)*.022;
  o=vec4(c,1.);
}`;

/** Where the end of the gallery is: beside the words, or above them on a narrow screen. */
export function aimFor(w: number, h: number, rtl: boolean) {
  if (w < 600) return { x: 0, y: 0.46, zoom: 0.62 };
  if (w < 900) return { x: 0, y: 0.1, zoom: 0.8 };
  return { x: (rtl ? -1 : 1) * Math.min(0.32, 0.15 + (w / h) * 0.09), y: 0.02, zoom: 0.86 };
}

/** How far to slide the wide still picture (object-position, in %), so its light falls where the scene's will. */
export function slideFor(w: number, h: number, rtl: boolean) {
  const spare = h * 2.4 - w; // the picture is 2.4 times as wide as it is high
  if (w < 900 || spare <= 0) return 50;
  return Math.max(0, Math.min(100, 50 - (aimFor(w, h, rtl).x * w * 50) / spare));
}

/** The gallery starts here, and runs to here when the sign-in worked. */
const START = 0;
const RUN = 15;
export const GO_MS = 1150;

/** WebGL that the processor works out: not every browser calls that a performance caveat. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;
const inSoftware = (gl: WebGL2RenderingContext) => {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  return SOFTWARE.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
};

export function startGallery(canvas: HTMLCanvasElement, opts: GalleryOptions): Gallery | null {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
    // Drawn by the processor it would be a slide show, and it would heat the machine.
    failIfMajorPerformanceCaveat: opts.still === undefined,
    preserveDrawingBuffer: opts.still !== undefined,
  });
  if (!gl) return null;
  if (opts.still === undefined && inSoftware(gl)) {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  }
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, make(gl.VERTEX_SHADER, VERT));
  const fs = make(gl.FRAGMENT_SHADER, FRAG);
  gl.attachShader(prog, fs);
  // Compiled off the main thread where the browser can: the page is asked again, not held.
  const par = gl.getExtension("KHR_parallel_shader_compile");
  gl.linkProgram(prog);

  let raf = 0;
  let stopped = false;
  let began = 0;
  let last = 0;
  let went = 0;
  let refused = -1e9;
  let walked = opts.walk?.() ?? 0;
  let scale = 0.62;
  let best = 1;
  let slow = 0;
  let frames = 0;
  let stalls = 0;
  let warm = 0;
  const drops = [
    [0, 0, -1],
    [0, 0, -1],
    [0, 0, -1],
  ].map(([x, z, at]) => ({ x, z, at }));
  let nextDrop = 0;
  const look = { x: 0, y: 0, tx: 0, ty: 0 };
  const U: Record<string, WebGLUniformLocation | null> = {};

  const setup = () => {
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("gallery", gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(prog));
      return false;
    }
    gl.useProgram(prog);
    for (const n of ["uRes", "uAim", "uLook", "uTime", "uZ", "uGo", "uNight", "uGutter", "uIn", "uDrop", "uNoise"]) U[n] = gl.getUniformLocation(prog, n);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    // The same lumps in the walls every time.
    const cells = new Uint8Array(32 ** 3);
    let s = 20261223;
    for (let i = 0; i < cells.length; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      cells[i] = s >>> 24;
    }
    gl.bindTexture(gl.TEXTURE_3D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 32, 32, 32, 0, gl.RED, gl.UNSIGNED_BYTE, cells);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return true;
  };

  const draw = (now: number) => {
    const time = opts.still ?? (now - began) / 1000;
    const box = canvas.getBoundingClientRect();
    // At most this many pixels, whatever the screen: the browser stretches the rest smoothly.
    const full = Math.min(devicePixelRatio || 1, 1.6, Math.sqrt(2_400_000 / Math.max(1, box.width * box.height)));
    const k = opts.still !== undefined ? 1 : scale * full;
    const W = Math.max(2, Math.round(box.width * k));
    const H = Math.max(2, Math.round(box.height * k));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
    look.x += (look.tx - look.x) * 0.045;
    look.y += (look.ty - look.y) * 0.045;
    const go = went ? Math.min(1, (now - went) / GO_MS) : 0;
    // Walking in as the page opens, standing still, then off to the light.
    const come = opts.still !== undefined ? 1 : 1 - (1 - Math.min(1, time / 2.6)) ** 3;
    if (opts.walk) walked += (opts.walk() - walked) * 0.085;
    const aim = opts.aim();
    const gut = Math.max(0, 1 - (now - refused) / 900);
    gl.uniform2f(U.uRes, W, H);
    gl.uniform3f(U.uAim, aim.x * (1 - go), aim.y * (1 - go), aim.zoom);
    gl.uniform2f(U.uLook, look.x, look.y);
    gl.uniform1f(U.uTime, time + 20);
    gl.uniform1f(U.uZ, START + walked - 1.1 * (1 - come) + go * go * go * RUN);
    gl.uniform1f(U.uGo, go);
    gl.uniform1f(U.uNight, opts.night ? 1 : 0);
    gl.uniform1f(U.uGutter, gut * (0.6 + 0.4 * Math.sin(now / 23)));
    gl.uniform1f(U.uIn, opts.still !== undefined ? 1 : Math.min(1, 0.55 + time * 0.6));
    gl.uniform3fv(U.uDrop, drops.flatMap((d) => [d.x, d.z, d.at < 0 ? -1 : (now - d.at) / 1000]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const frame = (now: number) => {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    if (!warm) {
      if (par && !gl.getProgramParameter(prog, par.COMPLETION_STATUS_KHR)) return;
      if (!setup()) return give();
      warm = 1;
      began = last = now;
      draw(now);
      opts.onReady();
      if (opts.still !== undefined) stop();
      return;
    }
    if (opts.seen && !opts.seen()) {
      last = now;
      return;
    }
    // A slow machine gets fewer pixels, and one that is slow even so gets the still picture.
    const dt = now - last;
    last = now;
    // One long gap is a tab that was away; one after another is a machine that cannot.
    if (dt >= 400) {
      if (++stalls === 4 && !went) return give();
    } else {
      stalls = 0;
      frames++;
      slow += dt;
      if (frames === 24 || slow > 1500) {
        const ms = slow / frames;
        frames = slow = 0;
        if (ms > 24 && scale > 0.3) {
          scale = ms > 60 ? 0.3 : Math.max(0.3, scale * 0.76);
          best = scale;
        } else if (ms > 60 && !went) return give();
        // A strong one gets them all, a step at a time, until it is too much.
        else if (ms < 18 && scale < best && !went) scale = Math.min(best, scale + 0.19);
      }
    }
    draw(now);
  };

  const give = () => {
    stop();
    opts.onGiveUp();
  };
  const lost = (e: Event) => {
    e.preventDefault();
    give();
  };
  const move = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    look.tx = (e.clientX / innerWidth - 0.5) * 2;
    look.ty = -(e.clientY / innerHeight - 0.5) * 2;
  };
  canvas.addEventListener("webglcontextlost", lost);
  addEventListener("pointermove", move);
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    canvas.removeEventListener("webglcontextlost", lost);
    removeEventListener("pointermove", move);
    if (opts.still === undefined) gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  raf = requestAnimationFrame(frame);

  return {
    drop: () => {
      const d = drops[nextDrop++ % drops.length];
      d.x = (Math.random() - 0.5) * 0.7;
      d.z = START + walked + 2.1 + Math.random() * 1.6;
      d.at = performance.now();
    },
    refuse: () => {
      refused = performance.now();
    },
    go: () => {
      went = performance.now();
    },
    stop,
  };
}
