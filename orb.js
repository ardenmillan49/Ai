import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const $ = id => document.getElementById(id);
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const MAX = 1200, STEPS = 112, TAU = Math.PI * 2;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const stage = $('stage');
const state = { activity: .48, confidence: .68, signal: .2, pressure: .3, paths: 900 };
let paused = motion.matches, speed = 1, pulse = 0, t = 0, source = 'DEMO', socket = null;
let last = performance.now(), lastUI = -Infinity, dirty = true;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(43, 1, .1, 50);
camera.position.set(0, .15, 6.1);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
renderer.setClearColor(0x050711, 1);
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.domElement.setAttribute('aria-label','Animated 3D data flow orb');
stage.prepend(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enablePan = false; controls.enableDamping = true;
controls.minDistance = 1.4; controls.maxDistance = 12;
controls.saveState();
controls.addEventListener('change', () => { dirty = true; });
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1,1), 1.1, .55, .16);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const orb = new THREE.Group(); scene.add(orb);

const palettes = {
  spectrum: ['#47e8ff','#536aff','#ff386b'],
  ocean: ['#54fcda','#2869ff','#a1efff'],
  violet: ['#a889ff','#5b55ff','#ff4fcf'],
  ember: ['#ffe197','#ff733c','#ff2349']
};
const uniforms = {
  uTime: {value:0}, uActivity:{value:state.activity}, uPressure:{value:state.pressure},
  uSignal:{value:state.signal}, uPulse:{value:0},
  uA:{value:new THREE.Color()},uB:{value:new THREE.Color()},uC:{value:new THREE.Color()}
};
function palette(name) {
  const colors = palettes[name] || palettes.spectrum;
  [uniforms.uA,uniforms.uB,uniforms.uC].forEach((u,i)=>u.value.set(colors[i]));
  dirty = true;
}
palette('spectrum');
// Seeded random generation keeps the topology stable between reloads.
let seed = 71409;
function rand(){ seed = (Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296; }
const total = MAX * STEPS * 2;
const positions = new Float32Array(total*3);
const phases = new Float32Array(total);
const progress = new Float32Array(total);
const shades = new Float32Array(total);
const v = new THREE.Vector3(), axis = new THREE.Vector3();
let offset = 0;
for (let i=0;i<MAX;i++){
  const tilt = (rand()-.5)*Math.PI, spin=rand()*TAU, phase=rand()*TAU;
  const radius=.75+Math.pow(rand(),.35)*.85, turns=1+Math.floor(rand()*3);
  const wobble=.25+rand()*.9, shade=rand();
  axis.set(Math.cos(spin),0,Math.sin(spin));
  function point(k){
    const u=k/STEPS, a=u*TAU*turns+phase;
    const lat=wobble*Math.sin(u*TAU+phase)+.24*Math.sin(a*2+spin);
    const r=radius*(.92+.08*Math.sin(a*2+phase));
    v.set(r*Math.cos(lat)*Math.cos(a),r*Math.sin(lat),r*Math.cos(lat)*Math.sin(a));
    v.applyAxisAngle(axis,tilt);
    positions.set([v.x,v.y,v.z],offset*3);
    phases[offset]=phase;progress[offset]=u;shades[offset]=shade;offset++;
  }
  for(let j=0;j<STEPS;j++){point(j);point(j+1);}
}
const geometry=new THREE.BufferGeometry();
geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
geometry.setAttribute('aPhase',new THREE.BufferAttribute(phases,1));
geometry.setAttribute('aProgress',new THREE.BufferAttribute(progress,1));
geometry.setAttribute('aShade',new THREE.BufferAttribute(shades,1));
geometry.setDrawRange(0,state.paths*STEPS*2);
const material=new THREE.ShaderMaterial({
  uniforms, transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
  vertexShader:`
    uniform float uTime,uActivity,uPressure,uPulse;
    attribute float aPhase,aProgress,aShade;
    varying float vProgress,vPhase,vShade;
    void main(){
      vProgress=aProgress;vPhase=aPhase;vShade=aShade;
      vec3 p=position;
      float a=.11*sin(uTime*.45+aPhase+p.y*2.)*(.4+uActivity);
      p.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*p.xz;
      float breath=1.+.035*sin(uTime*1.3+aPhase)+uPulse*.11+uPressure*.06;
      p*=breath;
      p+=normalize(p)*.035*sin(aProgress*25.+uTime*1.6+aPhase);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
    }`,
  fragmentShader:`
    uniform float uTime,uActivity,uSignal,uPulse;
    uniform vec3 uA,uB,uC;
    varying float vProgress,vPhase,vShade;
    void main(){
      float hue=clamp(vShade+uSignal*.22,0.,1.);
      vec3 col=mix(mix(uC,uB,smoothstep(0.,.52,hue)),uA,smoothstep(.48,1.,hue));
      float wave=pow(max(0.,sin(vProgress*19.-uTime*(1.5+uActivity*3.)+vPhase)),9.);
      float ends=smoothstep(0.,.035,vProgress)*(1.-smoothstep(.965,1.,vProgress));
      float alpha=(.033+.075*wave+.045*uPulse)*ends;
      gl_FragColor=vec4(col*(1.+wave*.6),alpha);
    }`
});
const lines = new THREE.LineSegments(geometry,material);
lines.frustumCulled=false;orb.add(lines);
// Soft core and sparse orbiting particles give the field depth.
const coreMat=new THREE.ShaderMaterial({
  transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
  uniforms:{uColor:uniforms.uB,uPulse:uniforms.uPulse},
  vertexShader:`varying vec3 vN,vView;void main(){vec4 p=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vView=normalize(-p.xyz);gl_Position=projectionMatrix*p;}`,
  fragmentShader:`uniform vec3 uColor;uniform float uPulse;varying vec3 vN,vView;void main(){float rim=pow(1.-abs(dot(normalize(vN),normalize(vView))),2.);gl_FragColor=vec4(uColor,(.012+rim*.09)*(1.+uPulse));}`
});
orb.add(new THREE.Mesh(new THREE.SphereGeometry(.91,48,32),coreMat));
const dustPos=new Float32Array(480*3);
for(let i=0;i<480;i++){const z=rand()*2-1,a=rand()*TAU,r=1.6+rand()*.6,s=Math.sqrt(1-z*z);dustPos.set([r*s*Math.cos(a),r*z,r*s*Math.sin(a)],i*3);}
const dustGeo=new THREE.BufferGeometry();dustGeo.setAttribute('position',new THREE.BufferAttribute(dustPos,3));
const dustMat=new THREE.PointsMaterial({color:0x80bcff,size:.018,transparent:true,opacity:.48,depthWrite:false,blending:THREE.AdditiveBlending});
const dust=new THREE.Points(dustGeo,dustMat);orb.add(dust);

function setDensity(n){
  state.paths=Math.round(clamp(n,100,MAX));geometry.setDrawRange(0,state.paths*STEPS*2);
  $('density').value=state.paths;$('densityOut').value=String(state.paths);dirty=true;
}
function update(data){
  if(!data||typeof data!=='object'||Array.isArray(data))return false;
  for(const key of ['activity','confidence','pressure','signal']){
    if(typeof data[key]==='number'&&Number.isFinite(data[key]))state[key]=clamp(data[key],key==='signal'?-1:0,1);
  }
  if(typeof data.paths==='number'&&Number.isFinite(data.paths))setDensity(data.paths);
  if(data.pulse===true)pulse=1;
  dirty=true;return true;
}
function disconnect(){
  if(socket){const old=socket;socket=null;old.close();}
}
function setSource(mode,msg){source=mode;$('mode').textContent=mode;$('connection').textContent=msg;dirty=true;}
function demo(){disconnect();setSource('DEMO','Simulated telemetry. No external connection.');}
window.AIOrb={
  update(data){if(!update(data))return false;disconnect();setSource('LOCAL DATA','Telemetry supplied by local integration.');return true;},
  demo
};
function connect(){
  let url;
  try{url=new URL($('endpoint').value.trim());if(!['ws:','wss:'].includes(url.protocol)||url.username||url.password)throw Error();if(location.protocol==='https:'&&url.protocol!=='wss:')throw Error();}
  catch{ $('connection').textContent='Enter a valid WebSocket URL. HTTPS pages require wss://.';return; }
  disconnect();setSource('CONNECTING','Opening telemetry connection…');
  try{
    const ws=new WebSocket(url);socket=ws;
    ws.onopen=()=>{if(socket===ws)setSource('LIVE','Connected. Waiting for telemetry.');};
    ws.onmessage=e=>{if(socket!==ws||typeof e.data!=='string'||e.data.length>32768)return;try{if(update(JSON.parse(e.data)))$('connection').textContent='Receiving live telemetry.';}catch{/* ignore malformed messages */}};
    ws.onerror=()=>{if(socket===ws)setSource('OFFLINE','WebSocket error. Check endpoint and server.');};
    ws.onclose=()=>{if(socket===ws){socket=null;setSource('OFFLINE','Connection closed. Last values retained.');}};
  }catch{setSource('OFFLINE','Unable to open connection.');}
}
function togglePause(value){paused=value;$('pause').textContent=paused?'Resume':'Pause';dirty=true;}
$('speed').addEventListener('input',e=>{speed=Number(e.target.value);$('speedOut').value=speed.toFixed(1)+'×';dirty=true;});
$('density').addEventListener('input',e=>setDensity(Number(e.target.value)));
$('glow').addEventListener('input',e=>{bloom.strength=Number(e.target.value);$('glowOut').value=bloom.strength.toFixed(1);dirty=true;});
$('palette').addEventListener('change',e=>palette(e.target.value));
$('pause').addEventListener('click',()=>togglePause(!paused));
$('reset').addEventListener('click',()=>{controls.reset();dirty=true;});
$('pulse').addEventListener('click',()=>{pulse=1;dirty=true;});
$('connect').addEventListener('click',connect);
$('demo').addEventListener('click',demo);
motion.addEventListener('change',e=>togglePause(e.matches));
togglePause(paused);demo();
function resize(){
  const w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return;
  camera.aspect=w/h;camera.updateProjectionMatrix();
  renderer.setSize(w,h,false);composer.setSize(w,h);dirty=true;
}
new ResizeObserver(resize).observe(stage);resize();
function display(){
  $('activity').textContent=Math.round(state.activity*100)+'%';
  $('confidence').textContent=Math.round(state.confidence*100)+'%';
  $('signal').textContent=(state.signal>=0?'+':'')+Math.round(state.signal*100)+'%';
  $('pathMetric').textContent=state.paths.toLocaleString('en-US');
}
renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();$('error').hidden=false;$('error').textContent='Graphics context lost. Reload the page to restart.';renderer.setAnimationLoop(null);disconnect();setSource('UNAVAILABLE','Graphics context lost.');});
renderer.setAnimationLoop(now=>{
  const dt=clamp((now-last)/1000,0,.05);last=now;
  if(!paused){
    t+=dt; pulse*=Math.exp(-dt*2.6);
    if(source==='DEMO'){
      state.activity=.52+.28*Math.sin(t*.48);
      state.confidence=.72+.15*Math.sin(t*.28+1);
      state.signal=.65*Math.sin(t*.32);
      state.pressure=.45+.35*Math.sin(t*.51+2);
    }
    orb.rotation.y+=dt*.16*speed*(.55+state.activity);
    orb.rotation.x=.18*Math.sin(t*.24);
    dust.rotation.y-=dt*.045;dirty=true;
  }
  controls.update();
  if(now-lastUI>150){display();lastUI=now;}
  if(!dirty)return;
  uniforms.uTime.value=t;uniforms.uActivity.value=state.activity;
  uniforms.uPressure.value=state.pressure;uniforms.uSignal.value=state.signal;uniforms.uPulse.value=pulse;
  composer.render();dirty=false;
});
