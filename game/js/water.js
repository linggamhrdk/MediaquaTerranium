// water.js — planar water with REAL scene reflections (adapted from three.js Reflector, MIT)
import { Color, Matrix4, Mesh, PerspectiveCamera, Plane, ShaderMaterial, UniformsUtils, Vector3, Vector4, WebGLRenderTarget, HalfFloatType } from 'three';

export class Water extends Mesh {
  constructor(geometry, options = {}) {
    super(geometry);
    this.isWater = true;
    const scope = this;
    const textureWidth = options.textureWidth || 1024;
    const textureHeight = options.textureHeight || 1024;
    const clipBias = options.clipBias || 0;

    this.camera = new PerspectiveCamera();

    const reflectorPlane = new Plane();
    const normal = new Vector3();
    const reflectorWorldPosition = new Vector3();
    const cameraWorldPosition = new Vector3();
    const rotationMatrix = new Matrix4();
    const lookAtPosition = new Vector3(0, 0, -1);
    const clipPlane = new Vector4();
    const view = new Vector3();
    const target = new Vector3();
    const q = new Vector4();
    const textureMatrix = new Matrix4();
    const virtualCamera = this.camera;

    const renderTarget = new WebGLRenderTarget(textureWidth, textureHeight, { samples: 0, type: HalfFloatType });

    const material = new ShaderMaterial({
      name: 'WaterShader',
      uniforms: UniformsUtils.clone(Water.WaterShader.uniforms),
      fragmentShader: Water.WaterShader.fragmentShader,
      vertexShader: Water.WaterShader.vertexShader
    });
    material.uniforms['tDiffuse'].value = renderTarget.texture;
    material.uniforms['textureMatrix'].value = textureMatrix;
    this.material = material;
    this.waterUniforms = material.uniforms;

    this.onBeforeRender = function (renderer, scene, camera) {
      reflectorWorldPosition.setFromMatrixPosition(scope.matrixWorld);
      cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);
      rotationMatrix.extractRotation(scope.matrixWorld);
      normal.set(0, 0, 1);
      normal.applyMatrix4(rotationMatrix);
      view.subVectors(reflectorWorldPosition, cameraWorldPosition);
      if (view.dot(normal) > 0) return; // facing away
      view.reflect(normal).negate();
      view.add(reflectorWorldPosition);
      rotationMatrix.extractRotation(camera.matrixWorld);
      lookAtPosition.set(0, 0, -1);
      lookAtPosition.applyMatrix4(rotationMatrix);
      lookAtPosition.add(cameraWorldPosition);
      target.subVectors(reflectorWorldPosition, lookAtPosition);
      target.reflect(normal).negate();
      target.add(reflectorWorldPosition);
      virtualCamera.position.copy(view);
      virtualCamera.up.set(0, 1, 0);
      virtualCamera.up.applyMatrix4(rotationMatrix);
      virtualCamera.up.reflect(normal);
      virtualCamera.lookAt(target);
      virtualCamera.far = camera.far;
      virtualCamera.updateMatrixWorld();
      virtualCamera.projectionMatrix.copy(camera.projectionMatrix);
      textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
      textureMatrix.multiply(virtualCamera.projectionMatrix);
      textureMatrix.multiply(virtualCamera.matrixWorldInverse);
      textureMatrix.multiply(scope.matrixWorld);
      // oblique near-plane clipping
      reflectorPlane.setFromNormalAndCoplanarPoint(normal, reflectorWorldPosition);
      reflectorPlane.applyMatrix4(virtualCamera.matrixWorldInverse);
      clipPlane.set(reflectorPlane.normal.x, reflectorPlane.normal.y, reflectorPlane.normal.z, reflectorPlane.constant);
      const projectionMatrix = virtualCamera.projectionMatrix;
      q.x = (Math.sign(clipPlane.x) + projectionMatrix.elements[8]) / projectionMatrix.elements[0];
      q.y = (Math.sign(clipPlane.y) + projectionMatrix.elements[9]) / projectionMatrix.elements[5];
      q.z = -1.0;
      q.w = (1.0 + projectionMatrix.elements[10]) / projectionMatrix.elements[14];
      clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
      projectionMatrix.elements[2] = clipPlane.x;
      projectionMatrix.elements[6] = clipPlane.y;
      projectionMatrix.elements[10] = clipPlane.z + 1.0 - clipBias;
      projectionMatrix.elements[14] = clipPlane.w;
      scope.visible = false;
      const currentRenderTarget = renderer.getRenderTarget();
      const currentXrEnabled = renderer.xr.enabled;
      const currentShadowAutoUpdate = renderer.shadowMap.autoUpdate;
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(renderTarget);
      renderer.state.buffers.depth.setMask(true);
      if (renderer.autoClear === false) renderer.clear();
      renderer.render(scene, virtualCamera);
      renderer.xr.enabled = currentXrEnabled;
      renderer.shadowMap.autoUpdate = currentShadowAutoUpdate;
      renderer.setRenderTarget(currentRenderTarget);
      const viewport = camera.viewport;
      if (viewport !== undefined) renderer.state.viewport(viewport);
      scope.visible = true;
    };
  }
}

Water.WaterShader = {
  name: 'WaterShader',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uTime: { value: 0 },
    uSunDir: { value: new Vector3(0, 1, 0) },
    uSunColor: { value: new Color(1, 0.95, 0.85) },
    uMoonDir: { value: new Vector3(0, -1, 0) },
    uMoonUp: { value: 0 },
    uDeep: { value: new Vector3(0.02, 0.08, 0.10) },
    uShallow: { value: new Vector3(0.05, 0.2, 0.22) },
    uFogColor: { value: new Color(0.6, 0.7, 0.9) },
    uFogDensity: { value: 0.0004 },
    uRough: { value: 0.3 },
    uNight: { value: 0 }
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4( position, 1.0 );
      vWorldPos = wp.xyz;
      vUv = textureMatrix * vec4( position, 1.0 );
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime, uFogDensity, uRough, uNight, uMoonUp;
    uniform vec3 uSunDir, uSunColor, uMoonDir, uDeep, uShallow, uFogColor;
    varying vec4 vUv;
    varying vec3 vWorldPos;

    float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
    float vnoise( vec2 p ) {
      vec2 i = floor( p ), f = fract( p );
      f = f * f * ( 3.0 - 2.0 * f );
      return mix( mix( hash( i ), hash( i + vec2( 1.0, 0.0 ) ), f.x ),
                  mix( hash( i + vec2( 0.0, 1.0 ) ), hash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
    }
    float waveH( vec2 p, float t ) {
      float h = 0.0;
      h += vnoise( p * 0.32 + vec2( t * 0.06, t * 0.035 ) ) * 0.55;
      h += vnoise( p * 0.85 + vec2( -t * 0.05, t * 0.08 ) ) * 0.30;
      h += vnoise( p * 2.4 + vec2( t * 0.12, -t * 0.09 ) ) * 0.15;
      return h;
    }
    void main() {
      vec3 viewDir = normalize( cameraPosition - vWorldPos );
      vec2 p = vWorldPos.xz;
      float t = uTime;
      float amp = 0.28 + uRough * 1.4;
      float e = 0.22;
      float hC = waveH( p, t );
      float hX = waveH( p + vec2( e, 0.0 ), t );
      float hZ = waveH( p + vec2( 0.0, e ), t );
      vec3 N = normalize( vec3( -( hX - hC ) * amp / e, 1.0, -( hZ - hC ) * amp / e ) );
      // distorted projective reflection
      vec4 uv4 = vUv;
      uv4.xy += N.xz * ( 0.018 + uRough * 0.09 ) * uv4.w;
      vec3 refl = texture2DProj( tDiffuse, uv4 ).rgb;
      // fresnel
      float cosT = max( dot( viewDir, N ), 0.0 );
      float F = 0.02 + 0.98 * pow( 1.0 - cosT, 5.0 );
      // body color
      float depthMix = vnoise( p * 0.05 + 3.0 );
      vec3 body = mix( uDeep, uShallow, depthMix * 0.6 );
      body *= ( 0.25 + 0.75 * ( 1.0 - uNight ) );
      vec3 col = mix( body, refl, clamp( F * 1.15, 0.0, 1.0 ) );
      // sun & moon specular glints
      vec3 Hs = normalize( uSunDir + viewDir );
      float spec = pow( max( dot( N, Hs ), 0.0 ), 260.0 );
      col += uSunColor * spec * 2.2 * ( 1.0 - uNight * 0.9 );
      vec3 Hm = normalize( uMoonDir + viewDir );
      float mspec = pow( max( dot( N, Hm ), 0.0 ), 300.0 );
      col += vec3( 0.6, 0.7, 0.9 ) * mspec * 1.4 * uMoonUp;
      // scene fog
      float dist = length( cameraPosition - vWorldPos );
      float fogF = 1.0 - exp( -pow( dist * uFogDensity, 2.0 ) );
      col = mix( col, uFogColor, fogF );
      gl_FragColor = vec4( col, 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
};
