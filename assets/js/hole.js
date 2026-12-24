/*
 * The black hole behind the easter egg in backdrop.js.
 *
 * For every pixel a ray of light is followed backwards from the eye through the
 * curved space round a (non-spinning) black hole until it falls in, meets the
 * disc of hot gas, or gets away. Nothing about its look is drawn by hand: the far
 * side of the disc shows over the top because its light bends round, the side
 * turning towards us is brighter, and the page's own stars smear into arcs.
 *
 * Needs WebGL. Without it, `possible` says so and there is no black hole.
 */
(function () {
  "use strict";

  var VERT = "attribute vec2 p;varying vec2 q;void main(){q=p;gl_Position=vec4(p,0.,1.);}";
  // Lengths are in Schwarzschild radii: the hole itself has radius 1.
  var FRAG = [
    "precision highp float;",
    "varying vec2 q;",
    "uniform sampler2D sky;",
    "uniform vec2 mid,ext;",
    "uniform float expo,flare,bare,span,time,tilt,roll,mass,fill,drain;",
    "const float RIN=2.7;",
    "float hash(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}",
    "float noise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);",
    "return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),",
    "mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}",
    // Gas drawn out into thin arcs: fine across the disc, long around it.
    "float gas(float r,float a){vec3 c=vec3(cos(a),sin(a),0.);",
    "float n=noise(vec3(c.xy*2.2,r*2.6))*.5+noise(vec3(c.xy*4.5,r*6.5+7.))*.3+noise(vec3(c.xy*9.,r*15.+3.))*.2;return n;}",
    // Light by temperature, 0 to 1 and over.
    "vec3 heat(float t){",
    "return vec3(1.,.30,.07)*smoothstep(0.,.45,t)+vec3(0.,.42,.20)*smoothstep(.22,.8,t)+vec3(0.,.24,.62)*smoothstep(.62,1.35,t);}",
    // The disc where a ray crosses its plane: colour, and how much it hides.
    "vec4 disc(vec3 p,vec3 dir){",
    "float r=length(p.xz),out1=11.;",
    "if(r<RIN-.4||r>out1+1.5)return vec4(0.);",
    "float a=atan(p.z,p.x),w=2.6*pow(r,-1.5);",
    // Inner gas laps outer gas, which would wind the pattern up for ever. Two
    // copies take turns, each fading out before it is wound too tight.
    "float T=5.,u1=fract(time/T),u2=fract(time/T+.5);",
    "float n=mix(gas(r,a+w*u1*T*1.4),gas(r+5.,a+w*u2*T*1.4),abs(u1*2.-1.));",
    "float x=(r-RIN)/(out1-RIN);",
    "float edge=smoothstep(-.02,.07,x)*(1.-smoothstep(.45,1.05,x));",
    // It arrives as a spiral from outside and drains away inwards.
    "float arm=.5+.5*sin(a+r*.9+time*1.2);",
    "edge*=smoothstep(0.,.35,x-1.25+fill*1.9-arm*.3*(1.-fill))*smoothstep(0.,.3,1.35-drain*1.8-x+arm*.15);",
    "float d=edge*(.25+1.5*smoothstep(.28,.74,n));",
    "float t=1.12*pow(RIN/max(r,RIN),.72)*(.72+.5*n);",
    // Speed of the gas along the ray: towards us is brighter and bluer.
    "vec3 v=vec3(p.z,0.,-p.x)/r*sqrt(.5/max(r-1.,.9));",
    "float g=sqrt(max(1.-1.5/r,.05))/(1.+dot(v,dir));",
    "float boost=pow(g,2.1);",
    "t*=mix(1.,g,.75)*(1.+.22*flare);",
    "vec3 c=heat(t)*d*boost*1.15*(.35+1.9*pow(RIN/r,1.3))*(1.+.75*flare);",
    "return vec4(c,clamp(d*.92,0.,.96));}",
    "void main(){",
    "vec2 s=mid+q*ext;float R=length(s);if(R>span){gl_FragColor=vec4(0.);return;}",
    "float cr=cos(roll),sr=sin(roll);s=vec2(cr*s.x-sr*s.y,sr*s.x+cr*s.y);",
    // The eye looks along -z; `tilt` lifts it above the plane of the disc.
    "float ct=cos(tilt),st=sin(tilt);",
    "vec3 X=vec3(1.,0.,0.),Y=vec3(0.,ct,-st),Z=vec3(0.,st,ct);",
    "vec3 p=X*s.x+Y*s.y+Z*17.,v=-Z;",
    "vec3 hv=cross(p,v);float h2=dot(hv,hv)*mass;",
    "vec3 col=vec3(0.);float left=1.,seen=0.;bool lost=false;",
    "for(int i=0;i<130;i++){",
    "float r=length(p);",
    "if(r<1.02*mass+.02){lost=true;break;}",
    "if(r>18.&&dot(p,v)>0.)break;",
    "float ds=clamp(.13*(r-.75),.05,1.6);",
    "vec3 a=-1.5*h2*p/(r*r*r*r*r);",
    "vec3 m=p+v*ds*.5,vm=v+a*ds*.5;float rm=length(m);",
    "vec3 a2=-1.5*h2*m/(rm*rm*rm*rm*rm);",
    "vec3 n=p+vm*ds;v+=a2*ds;",
    "if(p.y*n.y<0.){vec3 c=mix(p,n,p.y/(p.y-n.y));vec4 g=disc(c,normalize(v));",
    // The third image of the disc is thinner than a pixel: faint, or it sparkles.
    "if(seen>1.5)g*=bare>.5?0.:.4;seen+=1.;col+=left*g.rgb;left*=1.-g.a;}",
    "p=n;if(left<.03)break;}",
    // What got away shows the sky from where it was really heading.
    "vec4 back=vec4(0.,0.,0.,1.);",
    "if(!lost){vec3 d=normalize(v);float rim=pow(1.-smoothstep(.45,1.,R/span),1.5);",
    "vec2 bend=vec2(dot(d,X),dot(d,Y));float away=max(-dot(d,Z),.18);",
    "vec2 from=s+(vec2(dot(p,X),dot(p,Y))-s+bend/away*9.)*rim;",
    "from=vec2(cr*from.x+sr*from.y,-sr*from.x+cr*from.y);",
    "back=texture2D(sky,clamp((from-mid)/ext*.5+.5,0.,1.));}",
    "else back.a=smoothstep(0.,.25,mass);",
    "if(bare>.5)back=vec4(0.);",
    // Brightest parts keep their colour for longer than a plain exposure would.
    "float top=max(col.r,max(col.g,col.b))*expo;",
    "if(top>0.){vec3 hue=col*expo/top;col=mix(hue*(1.-exp(-top*1.15)),vec3(1.,.97,.9)*(1.-exp(-top)),.8*smoothstep(1.4,7.,top));}",
    "float a=max(1.-left,max(col.r,max(col.g,col.b)));",
    "gl_FragColor=vec4(min(col+back.rgb*left,1.),min(1.,a+back.a*left));}"
  ].join("\n");

  // How it is seen: the angle above the disc and how much that sways, its lean,
  // and how strongly the gas glows.
  var LOOK = { tilt: 0.13, sway: 0.07, roll: -0.16, bloom: 0.8 };

  // How far out light is followed, in radii of the hole.
  var SPAN = 15.5;

  var canvas, gl, at = {}, patch, pctx, small, sctx, state = 0, quality = 1, slow = 0;

  function warm() {
    if (state) return state === 1;
    state = -1;
    canvas = document.createElement("canvas");
    gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    state = 2;
    function shader(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
    var prog = gl.createProgram(), f = shader(gl.FRAGMENT_SHADER, FRAG);
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, f);
    gl.linkProgram(prog);
    // Compiling can take half a second. Where the browser can do that aside, let it,
    // and only look at the result once it is there.
    var aside = gl.getExtension("KHR_parallel_shader_compile");
    (function look() {
      if (aside && !gl.getProgramParameter(prog, aside.COMPLETION_STATUS_KHR)) return setTimeout(look, 30);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { state = -1; api.error = gl.getShaderInfoLog(f) || gl.getProgramInfoLog(prog); return; }
      ready(prog);
    })();
    return state > 0;
  }
  function ready(prog) {
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var p = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    ["mid", "ext", "expo", "flare", "bare", "span", "time", "tilt", "roll", "mass", "fill", "drain", "sky"].forEach(function (n) { at[n] = gl.getUniformLocation(prog, n); });
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]
      .forEach(function (o) { gl.texParameteri(gl.TEXTURE_2D, o[0], o[1]); });
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    canvas.addEventListener("webglcontextlost", function () { state = -1; });
    patch = document.createElement("canvas");
    pctx = patch.getContext("2d");
    small = document.createElement("canvas");
    sctx = small.getContext("2d");
    state = 1;
    // The first picture is slow as well, so take it now, tiny.
    canvas.width = canvas.height = 32;
    gl.viewport(0, 0, 32, 32);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Draws the hole over the sky already on `source`, whose context `g` is scaled
  // by `dpr`. `o`: x, y, unit (radius of the hole in pixels), time, and how
  // far along things are, from 0 to 1: mass, fill, drain, flare.
  function draw(g, source, dpr, o) {
    if (!warm()) return false;
    var span = SPAN, half = span * o.unit * dpr, cx = o.x * dpr, cy = o.y * dpr;
    // Only the part that is on the screen: a big one reaches far past its edges.
    var x0 = Math.max(0, Math.floor(cx - half)), y0 = Math.max(0, Math.floor(cy - half));
    var pw = Math.min(source.width, Math.ceil(cx + half)) - x0, ph = Math.min(source.height, Math.ceil(cy + half)) - y0;
    if (pw < 2 || ph < 2) return false;
    var fine = Math.min(dpr > 1.5 ? 1 : 1.5, Math.sqrt(1.15e6 / (pw * ph))) * quality;
    // In steps, so that a growing hole does not mean a new canvas every frame.
    var rw = Math.max(32, Math.ceil(pw * fine / 32) * 32), rh = Math.max(32, Math.ceil(ph * fine / 32) * 32);
    if (canvas.width !== rw || canvas.height !== rh) { canvas.width = patch.width = rw; canvas.height = patch.height = rh; }
    gl.viewport(0, 0, rw, rh);
    pctx.clearRect(0, 0, rw, rh);
    pctx.drawImage(source, x0, y0, pw, ph, 0, 0, rw, rh);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, patch);
    var per = o.unit * dpr;
    gl.uniform2f(at.mid, (x0 + pw / 2 - cx) / per, (cy - y0 - ph / 2) / per);
    gl.uniform2f(at.ext, pw / 2 / per, ph / 2 / per);
    gl.uniform1f(at.span, span);
    // A big one covers much of the screen: easier on the eyes, more to see in it.
    gl.uniform1f(at.expo, 1.2 - 0.5 * Math.min(1, Math.max(0, (o.unit - 10) / 40)));
    gl.uniform1f(at.time, o.time);
    gl.uniform1f(at.tilt, LOOK.tilt + LOOK.sway * Math.sin(o.time * 0.45));
    gl.uniform1f(at.roll, LOOK.roll);
    ["mass", "fill", "drain", "flare"].forEach(function (n) { gl.uniform1f(at[n], o[n] || 0); });
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    // Only a circle is replaced: at its rim light is no longer bent.
    g.beginPath();
    g.arc(cx, cy, half * 0.985, 0, Math.PI * 2);
    g.clip();
    g.clearRect(x0, y0, pw, ph);
    g.drawImage(canvas, x0, y0, pw, ph);
    g.restore();
    // Bloom: the glowing gas alone, made small twice over so that nothing thin is
    // missed, then stretched back and added as light.
    var bw = Math.min(rw, 256), bh = Math.max(16, Math.min(rh, Math.round(bw * ph / pw))), sw = bw >> 2, sh = bh >> 2;
    gl.viewport(0, 0, bw, bh);
    gl.uniform1f(at.bare, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.uniform1f(at.bare, 0);
    if (small.width !== sw || small.height !== sh) { small.width = sw; small.height = sh; }
    sctx.globalCompositeOperation = "copy";
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(canvas, 0, rh - bh, bw, bh, 0, 0, sw, sh);
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "lighter";
    g.imageSmoothingQuality = "high";
    g.globalAlpha = LOOK.bloom * (1 - 0.35 * Math.min(1, o.unit / 50)) * (1 + 0.35 * (o.flare || 0));
    g.drawImage(small, x0, y0, pw, ph);
    g.restore();
    return true;
  }

  function possible() { warm(); return state > 0; }

  // Told how long frames are taking; draws more coarsely if they are slow.
  function pace(dt) {
    slow = slow * 0.9 + (dt > 0.024 ? 0.1 : 0);
    if (slow > 0.6 && quality > 0.45) { quality *= 0.8; slow = 0; }
  }

  var api = window.BlackHole = { warm: warm, possible: possible, ready: function () { return state === 1; }, draw: draw, pace: pace, look: LOOK };
})();
