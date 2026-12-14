// postfx.js — custom HDR post pipeline: scene RT (with depth) → bokeh DOF → final grade
import * as THREE from 'three';

const QUAD_VERT = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

const BOKEH_FRAG = `
  uniform sampler2D tScene; uniform sampler2D tDepth;
  uniform vec2 uRes;
  uniform float uNear, uFar, uFocus, uCocK, uMaxCoc;
  varying vec2 vUv;
  float viewDist( vec2 uv ) {
    float d = texture2D( tDepth, uv ).x;
    return ( uNear * uFar ) / max( uFar - d * ( uFar - uNear ), 0.0001 );
  }
  void main() {
    vec4 center = texture2D( tScene, vUv );
    float s = viewDist( vUv );
    float coc = clamp( uCocK * abs( 1.0 / s - 1.0 / uFocus ), 0.0, uMaxCoc );
    if ( coc < 0.6 ) { gl_FragColor = center; return; }
    vec4 acc = center; float wsum = 1.0;
    for ( int i = 1; i <= 32; i++ ) {
      float fi = float( i );
      float ang = fi * 2.39996 + ( vUv.x + vUv.y ) * 5.0;
      float r = sqrt( ( fi - 0.5 ) / 32.0 );
      vec2 off = vec2( cos( ang ), sin( ang ) ) * r * coc / uRes;
      vec2 uv2 = clamp( vUv + off, vec2( 0.002 ), vec2( 0.998 ) );
      float s2 = viewDist( uv2 );
      float coc2 = clamp( uCocK * abs( 1.0 / s2 - 1.0 / uFocus ), 0.0, uMaxCoc );
      float w = coc2 > coc * 0.4 ? 1.0 : 0.25;
      acc += texture2D( tScene, uv2 ) * w;
      wsum += w;
    }
    gl_FragColor = acc / wsum;
  }`;

const FINAL_FRAG = `
  uniform sampler2D tScene;
  uniform vec2 uRes;
  uniform float uExposure, uGrain, uVignette, uCA, uFpv, uStatic, uUnder, uTime, uBlackout;
  varying vec2 vUv;
  vec3 aces( vec3 x ) {
    const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
    return clamp( ( x * ( a * x + b ) ) / ( x * ( c * x + d ) + e ), 0.0, 1.0 );
  }
  float hashf( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
  void main() {
    vec2 uv = vUv;
    if ( uFpv > 0.001 ) {
      vec2 cc = uv - 0.5;
      float r2 = dot( cc, cc );
      uv = clamp( 0.5 + cc * ( 1.0 + ( 0.10 + 0.14 * uFpv ) * r2 ), 0.0, 1.0 );
    }
    if ( uUnder > 0.001 ) {
      uv += vec2( sin( uv.y * 40.0 + uTime * 3.0 ), cos( uv.x * 30.0 + uTime * 2.3 ) ) * 0.005 * uUnder;
    }
    vec3 col;
    if ( uCA > 0.0001 ) {
      vec2 dir = uv - 0.5;
      col.r = texture2D( tScene, clamp( uv + dir * uCA, 0.0, 1.0 ) ).r;
      col.g = texture2D( tScene, uv ).g;
      col.b = texture2D( tScene, clamp( uv - dir * uCA, 0.0, 1.0 ) ).b;
    } else {
      col = texture2D( tScene, uv ).rgb;
    }
    if ( uFpv > 0.001 ) {
      float n = hashf( uv * uRes + uTime * 130.0 );
      col += ( n - 0.5 ) * 0.16 * uFpv;
      float blk = hashf( floor( uv * uRes / 7.0 ) + floor( uTime * 24.0 ) );
      col += ( blk - 0.5 ) * uStatic * 0.6;
      col *= 1.0 - 0.10 * uFpv * ( 0.5 + 0.5 * sin( uv.y * uRes.y * 3.14159 ) );
      col *= vec3( 0.97, 1.03, 0.99 );
    }
    col *= uExposure;
    col = aces( col );
    if ( uGrain > 0.0001 ) {
      float g = hashf( gl_FragCoord.xy + uTime * 913.0 ) - 0.5;
      col += g * uGrain * ( 1.25 - dot( col, vec3( 0.33 ) ) );
    }
    vec2 vg = uv - 0.5;
    col *= clamp( 1.0 - uVignette * dot( vg, vg ) * 2.3, 0.0, 1.0 );
    col = mix( col, col * vec3( 0.35, 0.62, 0.9 ) + vec3( 0.0, 0.04, 0.10 ), uUnder * 0.7 );
    col = mix( col, vec3( 0.0 ), uBlackout );
    col = pow( max( col, vec3( 0.0 ) ), vec3( 1.0 / 2.2 ) );
    gl_FragColor = vec4( col, 1.0 );
  }`;

export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    this.bokehMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null }, tDepth: { value: null },
        uRes: { value: new THREE.Vector2(1, 1) },
        uNear: { value: 0.1 }, uFar: { value: 1000 },
        uFocus: { value: 10 }, uCocK: { value: 0 }, uMaxCoc: { value: 40 }
      },
      vertexShader: QUAD_VERT, fragmentShader: BOKEH_FRAG, depthTest: false, depthWrite: false
    });
    this.finalMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null },
        uRes: { value: new THREE.Vector2(1, 1) },
        uExposure: { value: 1 }, uGrain: { value: 0 }, uVignette: { value: 0.25 },
        uCA: { value: 0 }, uFpv: { value: 0 }, uStatic: { value: 0 },
        uUnder: { value: 0 }, uTime: { value: 0 }, uBlackout: { value: 0 }
      },
      vertexShader: QUAD_VERT, fragmentShader: FINAL_FRAG, depthTest: false, depthWrite: false
    });

    this._makeRTs(window.innerWidth, window.innerHeight);
    this.histRT = new THREE.WebGLRenderTarget(96, 64);
    this.histBuf = new Uint8Array(96 * 64 * 4);
  }

  _makeRTs(w, h) {
    if (this.sceneRT) { this.sceneRT.dispose(); this.dofRT.dispose(); }
    const depth = new THREE.DepthTexture(w, h);
    depth.type = THREE.UnsignedIntType;
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, depthTexture: depth, depthBuffer: true,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter
    });
    this.dofRT = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter
    });
  }
  setSize(w, h) { this._makeRTs(w, h); }

  _doBokeh(srcRT, dstRT, camera, dof) {
    const u = this.bokehMat.uniforms;
    u.tScene.value = srcRT.texture;
    u.tDepth.value = srcRT.depthTexture;
    u.uRes.value.set(srcRT.width, srcRT.height);
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uFocus.value = dof.focus;
    u.uCocK.value = dof.k;
    u.uMaxCoc.value = Math.min(dof.maxCoc, srcRT.width * 0.03);
    this.quad.material = this.bokehMat;
    this.renderer.setRenderTarget(dstRT);
    this.renderer.clear();
    this.renderer.render(this.quadScene, this.quadCam);
  }

  render(scene, camera, p) {
    const r = this.renderer;
    r.setRenderTarget(this.sceneRT);
    r.clear();
    r.render(scene, camera);
    let tex = this.sceneRT.texture;
    if (p.dof && p.dof.enabled && p.dof.k > 0.00001) {
      this._doBokeh(this.sceneRT, this.dofRT, camera, p.dof);
      tex = this.dofRT.texture;
    }
    const u = this.finalMat.uniforms;
    u.tScene.value = tex;
    u.uRes.value.set(this.sceneRT.width, this.sceneRT.height);
    u.uExposure.value = p.exposure;
    u.uGrain.value = p.grain || 0;
    u.uVignette.value = p.vignette !== undefined ? p.vignette : 0.25;
    u.uCA.value = p.ca || 0;
    u.uFpv.value = p.fpv || 0;
    u.uStatic.value = p.static || 0;
    u.uUnder.value = p.underwater || 0;
    u.uTime.value = performance.now() / 1000;
    u.uBlackout.value = p.blackout || 0;
    this.quad.material = this.finalMat;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
    this._lastDof = p.dof;
  }

  // Renders final pass into small RT and returns 32-bin luminance histogram
  histogram() {
    const r = this.renderer;
    this.quad.material = this.finalMat;
    r.setRenderTarget(this.histRT);
    r.clear();
    r.render(this.quadScene, this.quadCam);
    r.setRenderTarget(null);
    r.readRenderTargetPixels(this.histRT, 0, 0, 96, 64, this.histBuf);
    const bins = new Float32Array(32);
    const n = 96 * 64;
    for (let i = 0; i < n; i++) {
      const R = this.histBuf[i * 4] / 255, G = this.histBuf[i * 4 + 1] / 255, B = this.histBuf[i * 4 + 2] / 255;
      const l = 0.2126 * R + 0.7152 * G + 0.0722 * B;
      const b = Math.min(31, (l * 32) | 0);
      bins[b] += 1 / n;
    }
    return bins;
  }

  // High-res still capture. Returns flipped RGBA bytes ready for ImageData.
  capture(scene, camera, p, width, height) {
    const r = this.renderer;
    const depth = new THREE.DepthTexture(width, height);
    depth.type = THREE.UnsignedIntType;
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType, depthTexture: depth, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter
    });
    const outRT = new THREE.WebGLRenderTarget(width, height, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const oldRT = r.getRenderTarget();
    r.setRenderTarget(rt);
    r.clear();
    r.render(scene, camera);
    let tex = rt.texture;
    if (p.dof && p.dof.enabled && p.dof.k > 0.00001) {
      const dofRT = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      this._doBokeh(rt, dofRT, camera, p.dof);
      tex = dofRT.texture;
      this._tmpDofRT = dofRT;
    }
    const u = this.finalMat.uniforms;
    const save = { tScene: u.tScene.value, res: u.uRes.value.clone(), exp: u.uExposure.value };
    u.tScene.value = tex;
    u.uRes.value.set(width, height);
    u.uExposure.value = p.exposure;
    u.uGrain.value = p.grain || 0;
    u.uVignette.value = p.vignette !== undefined ? p.vignette : 0.25;
    u.uCA.value = p.ca || 0;
    u.uFpv.value = 0; u.uStatic.value = 0; u.uUnder.value = p.underwater || 0;
    u.uTime.value = performance.now() / 1000;
    u.uBlackout.value = 0;
    this.quad.material = this.finalMat;
    r.setRenderTarget(outRT);
    r.clear();
    r.render(this.quadScene, this.quadCam);
    const buf = new Uint8Array(width * height * 4);
    r.readRenderTargetPixels(outRT, 0, 0, width, height, buf);
    u.tScene.value = save.tScene;
    u.uRes.value.copy(save.res);
    u.uExposure.value = save.exp;
    r.setRenderTarget(oldRT);
    rt.dispose(); outRT.dispose();
    if (this._tmpDofRT) { this._tmpDofRT.dispose(); this._tmpDofRT = null; }
    depth.dispose();
    // flip vertically
    const flipped = new Uint8Array(width * height * 4);
    const row = width * 4;
    for (let y = 0; y < height; y++) {
      flipped.set(buf.subarray((height - 1 - y) * row, (height - y) * row), y * row);
    }
    return flipped;
  }
}
