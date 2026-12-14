// world.js — terrain, sky, weather, seasons, vegetation, home, landmarks
import * as THREE from 'three';
import { Water } from './water.js';
import { clamp, lerp, smoothstep, fbm, ridged, mulberry32, TAU, hash2, SEASONS } from './utils.js';

export const WATER_Y = -4.2;
export const HOME = { x: 36, z: 58 };
export const LAKE = { x: -300, z: 160, r: 205 };
const MAP_R = 1250;

// ---------------------------------------------------------------- terrain height
export function terrainHeight(x, z) {
  let h = 6 + fbm(x * 0.0016, z * 0.0016, 4) * 26;
  const d = Math.hypot(x, z);
  h += smoothstep(760, 1250, d) * (55 + ridged(x * 0.0019 + 7.3, z * 0.0019 - 2.1, 5) * 300);
  const lakeD = Math.hypot(x - LAKE.x, z - LAKE.z);
  h -= smoothstep(LAKE.r * 1.2, LAKE.r * 0.15, lakeD) * 34;
  const hd = Math.hypot(x - HOME.x, z - HOME.z);
  h = lerp(h, 2.4, smoothstep(95, 26, hd) * 0.92);
  h = lerp(h, 2.4, smoothstep(22, 8, hd));
  return h;
}
export function terrainSlope(x, z) {
  const e = 2.0;
  const dx = terrainHeight(x + e, z) - terrainHeight(x - e, z);
  const dz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}

const SEASON_TINTS = {
  Spring: [1.02, 1.10, 0.92],
  Summer: [1.0, 1.02, 0.86],
  Autumn: [1.35, 0.88, 0.38],
  Winter: [1.0, 1.0, 1.0]
};
const CANOPY_COLORS = {
  Spring: new THREE.Color(0.42, 0.72, 0.28),
  Summer: new THREE.Color(0.24, 0.52, 0.20),
  Autumn: new THREE.Color(0.92, 0.46, 0.12),
  Winter: new THREE.Color(0.72, 0.76, 0.84)
};
const PINE_COLORS = {
  Spring: new THREE.Color(0.16, 0.40, 0.24),
  Summer: new THREE.Color(0.12, 0.34, 0.20),
  Autumn: new THREE.Color(0.15, 0.34, 0.22),
  Winter: new THREE.Color(0.38, 0.48, 0.46)
};

export class World {
  constructor(game) {
    this.game = game;
    this.scene = game.scene;
    this.colliders = [];       // AABB walls {min,max}
    this.treeColliders = [];   // {x,z,r}
    this.platforms = [];       // walkable platforms {minx,maxx,minz,maxz,y}
    this.interactables = [];
    this.wind = { dir: new THREE.Vector2(1, 0), speed: 3 };
    this.luminance = 1;
    this.timeScale = 1;
    this._lightningT = 5;
    this.flash = 0;
    this.sharedU = {
      uTime: { value: 0 },
      uWindDir: { value: new THREE.Vector2(1, 0) },
      uWindStr: { value: 0.25 }
    };
    this._windOff = new THREE.Vector2(0, 0);
    this.weatherParams = { cloud: 0.1, rain: 0, fogD: 0.00038, wind: 2.5, storm: 0 };
    this.weatherTarget = { ...this.weatherParams };
    this.weatherName = 'Clear';

    this._buildLights();
    this._buildSky();
    this._buildTerrain();
    this._buildWater();
    this._buildVegetation();
    this._buildParticles();
    this._buildHome();
    this._buildLandmarks();
    this.setSeason('Spring', true);
    this._pickWeather(true);
  }

  // ------------------------------------------------------------------ helpers
  groundHeight(x, z) {
    let g = terrainHeight(x, z);
    for (const p of this.platforms) {
      if (x >= p.minx && x <= p.maxx && z >= p.minz && z <= p.maxz && p.y > g) g = p.y;
    }
    return g;
  }
  insideCabin(x, z) {
    return Math.abs(x - HOME.x) < 4.6 && Math.abs(z - HOME.z) < 3.6;
  }

  // ------------------------------------------------------------------ lights
  _buildLights() {
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -130; sc.right = 130; sc.top = 130; sc.bottom = -130; sc.near = 10; sc.far = 700;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sun); this.scene.add(this.sun.target);
    this.moonLight = new THREE.DirectionalLight(0x8899cc, 0);
    this.scene.add(this.moonLight);
    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x3a4530, 0.4);
    this.scene.add(this.hemi);
    this.flashLight = new THREE.DirectionalLight(0xdde8ff, 0);
    this.scene.add(this.flashLight);
  }

  // ------------------------------------------------------------------ sky
  _buildSky() {
    const uni = {
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uTime: { value: 0 },
      uSkyRot: { value: 0 },
      uDayTop: { value: new THREE.Color(0.16, 0.38, 0.82) },
      uDayHor: { value: new THREE.Color(0.62, 0.76, 0.92) },
      uNightTop: { value: new THREE.Color(0.006, 0.010, 0.028) },
      uNightHor: { value: new THREE.Color(0.020, 0.035, 0.075) },
      uDuskColor: { value: new THREE.Color(1.0, 0.45, 0.18) },
      uDayMix: { value: 1 },
      uDuskMix: { value: 0 },
      uNight: { value: 0 },
      uCloudCover: { value: 0.1 },
      uWindOff: { value: new THREE.Vector2(0, 0) },
      uStorm: { value: 0 },
      uFlash: { value: 0 },
      uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
      uStarBoost: { value: 1 }
    };
    this.skyUniforms = uni;
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: uni,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4( position, 1.0 );
          vWorldDir = wp.xyz - cameraPosition;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        varying vec3 vWorldDir;
        uniform vec3 uSunDir, uMoonDir, uDayTop, uDayHor, uNightTop, uNightHor, uDuskColor, uSunColor;
        uniform float uTime, uSkyRot, uDayMix, uDuskMix, uNight, uCloudCover, uStorm, uFlash, uStarBoost;
        uniform vec2 uWindOff;
        float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
        float hash3( vec3 p ) { return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 ); }
        float vnoise( vec2 p ) {
          vec2 i = floor( p ), f = fract( p );
          f = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( hash( i ), hash( i + vec2( 1.0, 0.0 ) ), f.x ),
                      mix( hash( i + vec2( 0.0, 1.0 ) ), hash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
        }
        float fbm2( vec2 p ) {
          float s = 0.0, a = 0.5;
          for ( int i = 0; i < 5; i++ ) { s += a * vnoise( p ); p *= 2.03; a *= 0.5; }
          return s;
        }
        void main() {
          vec3 d = normalize( vWorldDir );
          vec3 sr = d;
          float ca = cos( uSkyRot ), sa = sin( uSkyRot );
          sr.xz = mat2( ca, -sa, sa, ca ) * sr.xz;
          float sunH = uSunDir.y;
          // ---- base gradient
          float t = pow( 1.0 - clamp( d.y, 0.0, 1.0 ), 1.7 );
          vec3 top = mix( uNightTop, uDayTop, uDayMix );
          vec3 hor = mix( uNightHor, uDayHor, uDayMix );
          vec3 col = mix( top, hor, t );
          // ---- dusk glow near sun azimuth
          vec2 dxz = normalize( d.xz + vec2( 0.0001 ) );
          vec2 sxz = normalize( uSunDir.xz + vec2( 0.0001 ) );
          float az = max( dot( dxz, sxz ), 0.0 );
          col = mix( col, uDuskColor, uDuskMix * pow( t, 2.2 ) * ( 0.22 + 0.78 * pow( az, 3.0 ) ) );
          // ---- stars
          float starAmt = uNight * uStarBoost;
          if ( starAmt > 0.001 && d.y > -0.05 ) {
            vec2 sph = vec2( atan( sr.z, sr.x ), asin( clamp( sr.y, -1.0, 1.0 ) ) );
            vec2 g = sph * vec2( 190.0, 95.0 );
            vec2 id = floor( g ), f = fract( g );
            float rn = hash( id );
            if ( rn > 0.90 ) {
              vec2 sp = vec2( hash( id + 17.1 ), hash( id + 31.7 ) ) * 0.7 + 0.15;
              float mag = hash( id + 5.3 );
              float dstar = length( f - sp );
              float tw = 0.65 + 0.35 * sin( uTime * ( 1.5 + 4.0 * mag ) + rn * 40.0 );
              float s = smoothstep( 0.09, 0.008, dstar ) * ( 0.2 + 0.8 * mag * mag ) * tw;
              vec3 scol = mix( vec3( 1.0, 0.85, 0.7 ), vec3( 0.72, 0.82, 1.0 ), mag );
              col += scol * s * starAmt * 2.2;
            }
            // milky way
            vec3 mwN = normalize( vec3( 0.45, 0.38, 0.81 ) );
            float band = exp( -pow( dot( sr, mwN ), 2.0 ) * 16.0 );
            float neb = fbm2( sr.xz * 4.0 + sr.y * 3.0 );
            float dust = fbm2( sr.xy * 7.0 - 3.0 );
            col += band * ( 0.10 + 0.16 * neb ) * mix( vec3( 0.5, 0.55, 0.75 ), vec3( 0.7, 0.6, 0.55 ), neb ) * starAmt * ( 0.45 + 0.55 * dust );
          }
          // ---- moon
          float moonDot = dot( d, uMoonDir );
          float moonDisc = smoothstep( 0.99955, 0.99975, moonDot );
          if ( moonDisc > 0.0 ) {
            vec3 tang = normalize( cross( uMoonDir, vec3( 0.0, 1.0, 0.0 ) ) + vec3( 0.001 ) );
            vec3 tang2 = cross( uMoonDir, tang );
            vec2 mp = vec2( dot( d - uMoonDir, tang ), dot( d - uMoonDir, tang2 ) ) * 900.0;
            float crater = vnoise( mp * 8.0 ) * 0.35 + vnoise( mp * 22.0 ) * 0.2;
            col += moonDisc * ( vec3( 0.92, 0.93, 0.88 ) * ( 0.75 + crater ) ) * 2.2 * uNight;
          }
          col += vec3( 0.4, 0.45, 0.6 ) * pow( max( moonDot, 0.0 ), 300.0 ) * 0.5 * uNight;
          // ---- sun disc + glow
          float sunDot = dot( d, uSunDir );
          float sunDisc = smoothstep( 0.99955, 0.99985, sunDot );
          float glow = pow( max( sunDot, 0.0 ), 900.0 ) * 0.8 + pow( max( sunDot, 0.0 ), 14.0 ) * 0.14;
          vec3 sunCol = mix( uSunColor, vec3( 1.0, 0.5, 0.2 ), clamp( 1.0 - sunH * 3.0, 0.0, 1.0 ) );
          col += ( sunDisc * 20.0 + glow ) * sunCol * ( 0.2 + 0.8 * uDayMix + uDuskMix );
          // ---- clouds (two layers)
          if ( d.y > 0.005 ) {
            float hf = smoothstep( 0.0, 0.10, d.y );
            vec2 cp = d.xz / ( d.y + 0.09 );
            float c1 = fbm2( cp * 0.5 + uWindOff * 0.8 );
            float c2 = fbm2( cp * 1.15 - uWindOff * 0.5 + 47.0 );
            float cover = clamp( uCloudCover + uStorm * 0.25, 0.0, 1.05 );
            float cl = smoothstep( 1.02 - cover, 1.28 - cover, c1 * 0.8 + c2 * 0.38 );
            cl *= hf;
            float c3 = fbm2( cp * 0.5 + uWindOff * 0.8 + vec2( 0.07, 0.04 ) );
            float lit = clamp( ( c1 - c3 ) * 5.0 + 0.62, 0.0, 1.0 );
            vec3 cloudDay = mix( vec3( 0.52, 0.55, 0.62 ), vec3( 1.05, 1.03, 0.99 ), lit );
            vec3 cloudNight = vec3( 0.045, 0.055, 0.09 ) + vec3( 0.05, 0.055, 0.08 ) * lit;
            vec3 cloudCol = mix( cloudNight, cloudDay, uDayMix );
            cloudCol = mix( cloudCol, uDuskColor * 0.85 + vec3( 0.15 ), uDuskMix * ( 0.3 + 0.5 * az ) * lit );
            cloudCol = mix( cloudCol, cloudCol * 0.45, uStorm );
            col = mix( col, cloudCol, cl * 0.92 );
          }
          col *= mix( 1.0, 0.62, uStorm );
          col += vec3( 0.85, 0.9, 1.0 ) * uFlash;
          gl_FragColor = vec4( col, 1.0 );
        }`
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(3200, 48, 32), mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.moonDir = new THREE.Vector3(0, -1, 0);
  }

  // ------------------------------------------------------------------ terrain
  _buildTerrain() {
    const seg = 300, size = MAP_R * 2;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = terrainHeight(x, z);
      pos.setY(i, h);
      const slope = terrainSlope(x, z);
      const n = fbm(x * 0.02 + 9, z * 0.02 - 4, 3) * 0.5 + 0.5;
      if (h < WATER_Y + 0.5) {
        c.setRGB(0.24, 0.20, 0.15).lerp(new THREE.Color(0.42, 0.36, 0.26), n);
      } else if (h < WATER_Y + 1.9) {
        c.setRGB(0.55, 0.49, 0.38).lerp(new THREE.Color(0.66, 0.60, 0.47), n);
      } else {
        const g1 = new THREE.Color(0.20 + n * 0.08, 0.36 + n * 0.10, 0.14 + n * 0.05);
        const g2 = new THREE.Color(0.33, 0.47, 0.22);
        c.copy(g1).lerp(g2, n * 0.6);
      }
      const rock = smoothstep(0.38, 0.62, slope) + smoothstep(85, 130, h) * 0.6;
      if (rock > 0.01) c.lerp(new THREE.Color(0.35, 0.33, 0.31), clamp(rock, 0, 1) * 0.9);
      const snowCap = smoothstep(150 + n * 30, 200 + n * 30, h);
      if (snowCap > 0.01) c.lerp(new THREE.Color(0.92, 0.94, 0.98), snowCap);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    this.terrainUni = {
      uSnow: { value: 0 },
      uSeasonTint: { value: new THREE.Vector3(1, 1, 1) }
    };
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.terrainUni);
      shader.fragmentShader = 'uniform float uSnow; uniform vec3 uSeasonTint;\n' + shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         diffuseColor.rgb = mix( diffuseColor.rgb * uSeasonTint, vec3( 0.93, 0.95, 0.99 ), uSnow );`
      );
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.scene.fog = new THREE.FogExp2(0xa8c4e0, 0.00038);
  }

  // ------------------------------------------------------------------ water
  _buildWater() {
    const geo = new THREE.PlaneGeometry(5200, 5200, 1, 1);
    this.water = new Water(geo, { textureWidth: 1024, textureHeight: 1024, clipBias: 0.003 });
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.y = WATER_Y;
    this.scene.add(this.water);
  }

  // ------------------------------------------------------------------ vegetation
  _buildVegetation() {
    const rng = mulberry32(20240825);
    // --- trees
    const trunkGeo = new THREE.CylinderGeometry(0.2, 0.34, 3.0, 6); trunkGeo.translate(0, 1.5, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 1 });
    const pineGeo = new THREE.ConeGeometry(1.9, 5.6, 8); pineGeo.translate(0, 5.4, 0);
    const leafGeo = new THREE.IcosahedronGeometry(2.5, 1); leafGeo.scale(1, 0.85, 1); leafGeo.translate(0, 4.4, 0);
    const swayVert = (u) => (shader) => {
      Object.assign(shader.uniforms, u, this.sharedU);
      shader.vertexShader = 'uniform float uTime; uniform vec2 uWindDir; uniform float uWindStr; uniform float uSwayInv;\n' +
        shader.vertexShader.replace('#include <project_vertex>', `
          vec4 mvPosition = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            mvPosition = instanceMatrix * mvPosition;
          #endif
          vec4 wposS = modelMatrix * mvPosition;
          float swayH = clamp( transformed.y * uSwayInv, 0.0, 1.0 ); swayH *= swayH;
          float phase = wposS.x * 0.31 + wposS.z * 0.27;
          wposS.xz += uWindDir * ( sin( uTime * 1.8 + phase ) + 0.6 * sin( uTime * 3.1 + phase * 1.7 ) ) * swayH * uWindStr;
          mvPosition = viewMatrix * wposS;
          gl_Position = projectionMatrix * mvPosition;`
        );
    };
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x3a6a28, roughness: 0.95 });
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x1f4a2a, roughness: 0.95 });
    canopyMat.onBeforeCompile = swayVert({ uSwayInv: { value: 1 / 7.0 } });
    pineMat.onBeforeCompile = swayVert({ uSwayInv: { value: 1 / 8.0 } });

    const spots = [];
    let attempts = 0;
    while (spots.length < 640 && attempts < 30000) {
      attempts++;
      const a = rng() * TAU, r = Math.sqrt(rng()) * (MAP_R - 60);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const h = terrainHeight(x, z);
      if (h < WATER_Y + 1.6 || h > 135) continue;
      if (terrainSlope(x, z) > 0.55) continue;
      if (Math.hypot(x - HOME.x, z - HOME.z) < 42) continue;
      if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r * 0.55) continue;
      const forest = fbm(x * 0.004 + 3, z * 0.004 - 8, 3);
      if (forest < 0.02 && rng() > 0.25) continue;
      spots.push({ x, z, h, pine: h > 55 || forest > 0.24 });
      this.treeColliders.push({ x, z, r: 0.55 });
    }
    const pines = spots.filter(s => s.pine), leafs = spots.filter(s => !s.pine);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sv = new THREE.Vector3();
    const col = new THREE.Color();
    const makeTrees = (list, cGeo, cMat) => {
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
      const canopyMesh = new THREE.InstancedMesh(cGeo, cMat, list.length);
      list.forEach((s, i) => {
        const sc = 0.7 + rng() * 0.75;
        e.set((rng() - 0.5) * 0.12, rng() * TAU, (rng() - 0.5) * 0.12);
        q.setFromEuler(e);
        m4.compose(v.set(s.x, s.h - 0.2, s.z), q, sv.set(sc, sc * (0.85 + rng() * 0.4), sc));
        trunkMesh.setMatrixAt(i, m4); canopyMesh.setMatrixAt(i, m4);
        const t = 0.75 + rng() * 0.5;
        col.setRGB(t, t * (0.85 + rng() * 0.3), t * (0.8 + rng() * 0.3));
        canopyMesh.setColorAt(i, col);
      });
      trunkMesh.castShadow = canopyMesh.castShadow = true;
      trunkMesh.receiveShadow = canopyMesh.receiveShadow = true;
      this.scene.add(trunkMesh, canopyMesh);
      return canopyMesh;
    };
    this.leafCanopy = makeTrees(leafs, leafGeo, canopyMat);
    this.pineCanopy = makeTrees(pines, pineGeo, pineMat);

    // --- rocks
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x6b675f, roughness: 1 });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, 150);
    for (let i = 0; i < 150; i++) {
      const a = rng() * TAU, r = Math.sqrt(rng()) * (MAP_R - 80);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const h = terrainHeight(x, z);
      const s = 0.5 + rng() * 2.4;
      e.set(rng() * TAU, rng() * TAU, rng() * TAU); q.setFromEuler(e);
      m4.compose(v.set(x, h + s * 0.2, z), q, sv.set(s, s * (0.6 + rng() * 0.5), s));
      rocks.setMatrixAt(i, m4);
      const t = 0.8 + rng() * 0.4;
      col.setRGB(t, t, t * 0.96); rocks.setColorAt(i, col);
    }
    rocks.castShadow = rocks.receiveShadow = true;
    this.scene.add(rocks);

    // --- flowers
    const flowerGeo = new THREE.PlaneGeometry(0.34, 0.34); flowerGeo.translate(0, 0.17, 0);
    const flowerMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    const FLOWERS = 1400;
    this.flowers = new THREE.InstancedMesh(flowerGeo, flowerMat, FLOWERS);
    const petal = [0xf278a8, 0xfff3b0, 0xff9d76, 0xe8f0ff, 0xd98ff0];
    let fc = 0;
    while (fc < FLOWERS) {
      let x, z;
      if (fc < FLOWERS * 0.45) { x = HOME.x + (rng() - 0.5) * 130; z = HOME.z + (rng() - 0.5) * 130; }
      else { const a = rng() * TAU, r = Math.sqrt(rng()) * (MAP_R - 100); x = Math.cos(a) * r; z = Math.sin(a) * r; }
      const h = terrainHeight(x, z);
      if (h < WATER_Y + 1.5 || terrainSlope(x, z) > 0.4) continue;
      e.set(0, rng() * TAU, 0); q.setFromEuler(e);
      const s = 0.7 + rng() * 0.8;
      m4.compose(v.set(x, h, z), q, sv.set(s, s, s));
      this.flowers.setMatrixAt(fc, m4);
      col.set(petal[(rng() * petal.length) | 0]); this.flowers.setColorAt(fc, col);
      fc++;
    }
    this.scene.add(this.flowers);

    // --- grass field (tiles recycled around player)
    this._grassTiles = new Map();
    this._grassPool = [];
    this.grassVisible = true;
    this._lastTile = '';
    this._grassMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    this._grassMat.onBeforeCompile = swayVert({ uSwayInv: { value: 1 / 0.8 } });
  }

  _grassTile(key, cx, cz) {
    const per = this.game.quality === 'low' ? 260 : (this.game.quality === 'high' ? 900 : 520);
    const size = 36;
    let mesh = this._grassPool.pop();
    if (!mesh) {
      const g = new THREE.PlaneGeometry(0.1, 0.85, 1, 2);
      g.translate(0, 0.42, 0);
      mesh = new THREE.InstancedMesh(g, this._grassMat, per);
      mesh.receiveShadow = false; mesh.castShadow = false;
      this.scene.add(mesh);
    }
    mesh.count = per; mesh.visible = this.grassVisible;
    const rng = mulberry32(hash2(cx * 13.7 + 7, cz * 7.3 + 3) * 1e9 | 0);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const v = new THREE.Vector3(), sv = new THREE.Vector3(), col = new THREE.Color();
    const tint = this._grassTint || new THREE.Color(0.5, 0.65, 0.3);
    for (let i = 0; i < per; i++) {
      const x = cx + (rng() - 0.5) * size, z = cz + (rng() - 0.5) * size;
      const h = terrainHeight(x, z);
      if (h < WATER_Y + 0.4 || terrainSlope(x, z) > 0.5) { m4.makeScale(0, 0, 0); }
      else {
        const s = 0.6 + rng() * 0.9;
        e.set((rng() - 0.5) * 0.25, rng() * TAU, (rng() - 0.5) * 0.25); q.setFromEuler(e);
        m4.compose(v.set(x, h - 0.03, z), q, sv.set(1, s, 1));
      }
      mesh.setMatrixAt(i, m4);
      const t = 0.7 + rng() * 0.6;
      col.copy(tint).multiplyScalar(t);
      mesh.setColorAt(i, col);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  }
  updateGrass(camPos) {
    if (!this.grassVisible) { for (const m of this._grassTiles.values()) m.visible = false; return; }
    const size = 36;
    const tx = Math.round(camPos.x / size), tz = Math.round(camPos.z / size);
    const key = tx + ',' + tz;
    if (key === this._lastTile) return;
    this._lastTile = key;
    const want = new Set();
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) want.add((tx + dx) + ',' + (tz + dz));
    for (const [k, m] of this._grassTiles) {
      if (!want.has(k)) { m.visible = false; this._grassPool.push(m); this._grassTiles.delete(k); }
    }
    for (const k of want) {
      if (!this._grassTiles.has(k)) {
        const [a, b] = k.split(',').map(Number);
        this._grassTiles.set(k, this._grassTile(k, a * size, b * size));
      } else this._grassTiles.get(k).visible = true;
    }
  }

  // ------------------------------------------------------------------ particles
  _buildParticles() {
    const makePoints = (count, opts) => {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(count * 3), seed = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        pos[i * 3] = (Math.random() - 0.5) * opts.area;
        pos[i * 3 + 1] = (Math.random() - 0.5) * opts.area;
        pos[i * 3 + 2] = (Math.random() - 0.5) * opts.area;
        seed[i] = Math.random();
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
      const uniforms = {
        uTime: this.sharedU.uTime,
        uCamPos: { value: new THREE.Vector3() },
        uArea: { value: opts.area },
        uWind: { value: new THREE.Vector2() },
        uFall: { value: opts.fall },
        uSize: { value: opts.size },
        uOpacity: { value: 0 },
        uSway: { value: opts.sway },
        uColor: { value: new THREE.Color(opts.color) }
      };
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, uniforms,
        vertexShader: `
          attribute float aSeed;
          uniform float uTime, uArea, uFall, uSize, uSway;
          uniform vec3 uCamPos; uniform vec2 uWind;
          varying float vSeed;
          void main() {
            vSeed = aSeed;
            float f = uFall * ( 0.6 + 0.8 * aSeed );
            vec3 p = position + vec3( uWind.x, -f, uWind.y ) * uTime;
            p.x += sin( uTime * 1.7 + aSeed * 40.0 ) * uSway;
            p.z += cos( uTime * 1.3 + aSeed * 60.0 ) * uSway;
            vec3 rel = p - uCamPos;
            rel = mod( rel + uArea * 0.5, uArea ) - uArea * 0.5;
            p = uCamPos + rel;
            vec4 mv = viewMatrix * vec4( p, 1.0 );
            gl_PointSize = uSize * ( 160.0 / max( -mv.z, 1.0 ) );
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform vec3 uColor; uniform float uOpacity;
          varying float vSeed;
          void main() {
            vec2 uv = gl_PointCoord - 0.5;
            float a = smoothstep( 0.5, 0.08, length( vec2( uv.x * 3.2, uv.y ) ) );
            gl_FragColor = vec4( uColor, a * uOpacity * ( 0.6 + 0.4 * vSeed ) );
          }`
      });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      this.scene.add(pts);
      return pts;
    };
    const area = 60;
    this.rain = makePoints(2600, { area, fall: 22, size: 14, sway: 0, color: 0xbfd4e8 });
    this.snow = makePoints(2200, { area, fall: 1.6, size: 9, sway: 0.6, color: 0xffffff });
    this.petals = makePoints(500, { area: 50, fall: 0.8, size: 7, sway: 1.4, color: 0xf6b8d0 });
    this.leaves = makePoints(700, { area: 55, fall: 1.2, size: 10, sway: 1.8, color: 0xd8862a });

    // fireflies
    const fgeo = new THREE.BufferGeometry();
    const fpos = new Float32Array(240 * 3), fseed = new Float32Array(240);
    const rng = mulberry32(777);
    for (let i = 0; i < 240; i++) {
      const a = rng() * TAU, r = rng() * 180;
      fpos[i * 3] = HOME.x + Math.cos(a) * r;
      fpos[i * 3 + 1] = terrainHeight(HOME.x + Math.cos(a) * r, HOME.z + Math.sin(a) * r) + 0.5 + rng() * 2.2;
      fpos[i * 3 + 2] = HOME.z + Math.sin(a) * r;
      fseed[i] = rng();
    }
    fgeo.setAttribute('position', new THREE.BufferAttribute(fpos, 3));
    fgeo.setAttribute('aSeed', new THREE.BufferAttribute(fseed, 1));
    const funi = { uTime: this.sharedU.uTime, uOpacity: { value: 0 } };
    this.fireflies = new THREE.Points(fgeo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: funi,
      vertexShader: `
        attribute float aSeed; uniform float uTime; varying float vA;
        void main() {
          vec3 p = position;
          p.x += sin( uTime * 0.6 + aSeed * 90.0 ) * 2.5;
          p.y += sin( uTime * 0.9 + aSeed * 50.0 ) * 0.8;
          p.z += cos( uTime * 0.7 + aSeed * 70.0 ) * 2.5;
          vA = smoothstep( 0.1, 0.6, sin( uTime * 2.2 + aSeed * 100.0 ) );
          vec4 mv = viewMatrix * vec4( p, 1.0 );
          gl_PointSize = 90.0 / max( -mv.z, 1.0 );
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform float uOpacity; varying float vA;
        void main() {
          float d = length( gl_PointCoord - 0.5 );
          float a = smoothstep( 0.5, 0.0, d );
          gl_FragColor = vec4( 0.9, 1.0, 0.45, a * a * vA * uOpacity );
        }`
    }));
    this.fireflies.frustumCulled = false;
    this.scene.add(this.fireflies);
    this._fireflyUni = funi;
  }

  // ------------------------------------------------------------------ home
  _buildHome() {
    const g = new THREE.Group();
    const H = terrainHeight(HOME.x, HOME.z);
    g.position.set(HOME.x, H, HOME.z);
    const wood = new THREE.MeshStandardMaterial({ color: 0x7a5c3e, roughness: 0.9 });
    const woodDark = new THREE.MeshStandardMaterial({ color: 0x54402c, roughness: 0.9 });
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xc9b598, roughness: 0.95 });
    const add = (mesh, x, y, z) => { mesh.position.set(x, y, z); g.add(mesh); return mesh; };
    const box = (w, h, d, mat, x, y, z, shadow = true) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      add(m, x, y, z); m.castShadow = shadow; m.receiveShadow = true;
      return m;
    };
    const wallT = 0.25, W = 9, D = 7, WH = 2.9;
    // floor + porch
    box(W, 0.3, D, woodDark, 0, 0.15, 0);
    box(3.2, 0.28, 2.0, woodDark, 0, 0.14, D / 2 + 1.0);
    this.platforms.push({ minx: HOME.x - W / 2, maxx: HOME.x + W / 2, minz: HOME.z - D / 2, maxz: HOME.z + D / 2, y: H + 0.3 });
    this.platforms.push({ minx: HOME.x - 1.6, maxx: HOME.x + 1.6, minz: HOME.z + D / 2 - 0.1, maxz: HOME.z + D / 2 + 2.0, y: H + 0.28 });
    // walls (south wall has door gap, west wall has window)
    const pushWall = (w, h, d, x, y, z) => { box(w, h, d, wallMat, x, y, z); this.colliders.push({ minx: HOME.x + x - w / 2, maxx: HOME.x + x + w / 2, miny: H + y - h / 2 - 1, maxy: H + y + h / 2 + 2, minz: HOME.z + z - d / 2, maxz: HOME.z + z + d / 2 }); };
    // north wall
    pushWall(W, WH, wallT, 0, WH / 2 + 0.3, -D / 2);
    // south wall: door gap 1.2 wide at x=0
    pushWall((W - 1.4) / 2, WH, wallT, -(W + 1.4) / 4, WH / 2 + 0.3, D / 2);
    pushWall((W - 1.4) / 2, WH, wallT, (W + 1.4) / 4, WH / 2 + 0.3, D / 2);
    pushWall(1.4, 0.9, wallT, 0, WH - 0.15 + 0.3, D / 2); // lintel
    // east wall
    pushWall(wallT, WH, D, W / 2, WH / 2 + 0.3, 0);
    // west wall with window (gap y 1.3..2.2, x -1.2..1.2)
    pushWall(wallT, WH, (D - 2.6) / 2, -W / 2, WH / 2 + 0.3, -(D + 2.6) / 4);
    pushWall(wallT, WH, (D - 2.6) / 2, -W / 2, WH / 2 + 0.3, (D + 2.6) / 4);
    pushWall(wallT, 1.0, 2.6, -W / 2, 0.8 + 0.3, 0);
    pushWall(wallT, 0.7, 2.6, -W / 2, WH - 0.35 + 0.3, 0);
    // window glass
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 0.95), new THREE.MeshStandardMaterial({ color: 0xbfe0ee, transparent: true, opacity: 0.25, roughness: 0.1, metalness: 0.4 }));
    add(glass, -W / 2 + 0.02, 1.75, 0); glass.rotation.y = Math.PI / 2;
    // roof
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x5d4033, roughness: 0.9 });
    for (const s of [-1, 1]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(W + 1.4, 0.22, Math.hypot(D / 2 + 0.9, 1.9)), roofMat);
      r.position.set(0, WH + 1.05, s * (D / 4 + 0.2));
      r.rotation.x = s * -Math.atan2(1.9, D / 2 + 0.7);
      r.castShadow = true; g.add(r);
    }
    box(0.4, 1.2, 0.4, new THREE.MeshStandardMaterial({ color: 0x8b4a3a }), 2.6, WH + 1.8, -1.2); // chimney
    // porch posts + lantern
    box(0.16, 2.3, 0.16, wood, -1.4, 1.35, D / 2 + 1.8);
    box(0.16, 2.3, 0.16, wood, 1.4, 1.35, D / 2 + 1.8);
    const lanternMat = new THREE.MeshStandardMaterial({ color: 0xffc98a, emissive: 0xffb060, emissiveIntensity: 0.6 });
    this.lantern = box(0.22, 0.3, 0.22, lanternMat, 0, 2.2, D / 2 + 1.2);
    this.porchLight = new THREE.PointLight(0xffb46a, 0, 26, 2);
    add(this.porchLight, 0, 2.2, D / 2 + 1.2);
    // ---- interior
    // bed
    const bedG = new THREE.Group(); add(bedG, -W / 2 + 1.6, 0, -D / 2 + 1.3);
    const mattress = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.4, 2.6), new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 1 }));
    mattress.position.y = 0.55; bedG.add(mattress);
    const blanket = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.14, 1.7), new THREE.MeshStandardMaterial({ color: 0x9a4a4a, roughness: 1 }));
    blanket.position.set(0, 0.78, 0.4); bedG.add(blanket);
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.18, 0.5), new THREE.MeshStandardMaterial({ color: 0xf4f0e4, roughness: 1 }));
    pillow.position.set(0, 0.83, -0.95); bedG.add(pillow);
    bedG.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    // desk + PC
    box(2.6, 0.1, 1.0, wood, 1.2, 0.95, -D / 2 + 0.7);
    box(0.12, 0.9, 0.9, woodDark, 0.1, 0.5, -D / 2 + 0.7);
    box(0.12, 0.9, 0.9, woodDark, 2.3, 0.5, -D / 2 + 0.7);
    this.pcScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.62), new THREE.MeshStandardMaterial({ color: 0x0a1420, emissive: 0x1a3a5c, emissiveIntensity: 0.0 }));
    add(this.pcScreen, 1.2, 1.5, -D / 2 + 0.55); this.pcScreen.rotation.y = 0;
    box(1.16, 0.68, 0.06, woodDark, 1.2, 1.5, -D / 2 + 0.62); // monitor frame
    this.pcScreen.position.z = -D / 2 + 0.58;
    box(0.5, 0.04, 0.18, woodDark, 1.2, 1.15, -D / 2 + 0.75); // keyboard
    this.pcLight = new THREE.PointLight(0x6ab0ff, 0, 5, 2);
    add(this.pcLight, 1.2, 1.5, -D / 2 + 0.9);
    // chair
    box(0.55, 0.08, 0.55, woodDark, 1.2, 0.55, -D / 2 + 1.5);
    box(0.55, 0.7, 0.07, woodDark, 1.2, 0.9, -D / 2 + 1.75);
    // gear shelf
    box(2.2, 0.08, 0.5, wood, -W / 2 + 1.4, 1.25, 0.6);
    box(2.2, 0.08, 0.5, wood, -W / 2 + 1.4, 1.75, 0.6);
    const gearProp = (c, x, y) => box(0.28, 0.2, 0.2, new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, metalness: 0.5 }), -W / 2 + x, y, 0.6, false);
    gearProp(0x222831, 0.9, 1.45); gearProp(0x8a8f98, 1.25, 1.45); gearProp(0x50565e, 1.6, 1.45);
    gearProp(0x33383f, 0.9, 1.95); gearProp(0x646a73, 1.3, 1.95);
    // rug
    const rug = new THREE.Mesh(new THREE.CircleGeometry(1.6, 24), new THREE.MeshStandardMaterial({ color: 0x8a4a3a, roughness: 1 }));
    add(rug, 0, 0.32, 0); rug.rotation.x = -Math.PI / 2; rug.receiveShadow = true;
    // wood stove
    box(0.9, 0.9, 0.9, new THREE.MeshStandardMaterial({ color: 0x2e2e33, roughness: 0.6, metalness: 0.6 }), W / 2 - 1.0, 0.75, -D / 2 + 1.0);
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 3.4, 8), new THREE.MeshStandardMaterial({ color: 0x3a3a40, metalness: 0.7, roughness: 0.5 }));
    add(pipe, W / 2 - 1.0, 2.9, -D / 2 + 1.0);
    this.stoveGlow = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.18, 0.06), new THREE.MeshStandardMaterial({ color: 0xff7030, emissive: 0xff5010, emissiveIntensity: 0 }));
    add(this.stoveGlow, W / 2 - 1.0, 0.55, -D / 2 + 1.46);
    this.stoveLight = new THREE.PointLight(0xff8040, 0, 12, 2);
    add(this.stoveLight, W / 2 - 1.0, 1.0, -D / 2 + 1.3);
    // warm lamp
    this.lampMesh = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.3, 10), new THREE.MeshStandardMaterial({ color: 0xf4e3c2, emissive: 0xffd9a0, emissiveIntensity: 0.3 }));
    add(this.lampMesh, 0, 2.6, 0);
    this.lampLight = new THREE.PointLight(0xffd0a0, 0, 16, 2);
    add(this.lampLight, 0, 2.4, 0);
    // path stones
    for (let i = 1; i <= 7; i++) {
      const s = new THREE.Mesh(new THREE.CircleGeometry(0.55 + Math.random() * 0.2, 8), new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 1 }));
      const pz = HOME.z + D / 2 + 1.5 + i * 1.4;
      const px = HOME.x + Math.sin(i * 2.1) * 0.8;
      s.position.set(px, terrainHeight(px, pz) + 0.03, pz);
      s.rotation.x = -Math.PI / 2; s.receiveShadow = true;
      this.scene.add(s);
    }
    this.scene.add(g);
    this.homeGroup = g;
    // interactables
    const ip = (x, z, y, r, label, action) => this.interactables.push({ pos: new THREE.Vector3(HOME.x + x, H + y, HOME.z + z), r, label, action });
    ip(-W / 2 + 1.6, -D / 2 + 1.3, 0.8, 2.2, 'Sleep until morning', (game) => game.sleep('home'));
    ip(1.2, -D / 2 + 0.9, 1.2, 2.0, 'Use editing studio', (game) => game.editor.open());
    ip(-W / 2 + 1.4, 0.6, 1.3, 2.0, 'Gear & charging station', (game) => { game.gear.recharge(); game.ui.openGearBag(); });
  }

  // ------------------------------------------------------------------ landmarks
  _buildLandmarks() {
    // ---- dock into lake
    const dockMat = new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.95 });
    const dg = new THREE.Group();
    const dir = Math.atan2(LAKE.z - HOME.z, LAKE.x - HOME.x);
    const startX = LAKE.x + Math.cos(dir) * (LAKE.r * 0.92), startZ = LAKE.z + Math.sin(dir) * (LAKE.r * 0.92);
    dg.position.set(startX, 0, startZ);
    dg.rotation.y = -dir;
    const dockY = WATER_Y + 0.75;
    for (let i = 0; i < 9; i++) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.12, 2.0), dockMat);
      p.position.set(-i * 2.0, dockY, 0); p.castShadow = p.receiveShadow = true; dg.add(p);
      if (i % 2 === 0) for (const s of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.6, 6), dockMat);
        post.position.set(-i * 2.0, dockY - 1.2, s * 0.85); dg.add(post);
      }
    }
    this.scene.add(dg);
    // walkable platform on dock
    const rot = (x, z, l) => ({ x: x - Math.sin(-dir) * l * 0, z });
    for (let i = 0; i < 9; i++) {
      const cx = startX - Math.cos(dir) * i * 2.0, cz = startZ - Math.sin(dir) * i * 2.0;
      const ex = 1.0, ez = 1.0;
      const cs = Math.cos(dir), sn = Math.sin(dir);
      const corners = [[-ex, -ez], [ex, -ez], [ex, ez], [-ex, ez]].map(([lx, lz]) => [cx + lx * cs - lz * sn, cz + lx * sn + lz * cs]);
      this.platforms.push({
        minx: Math.min(...corners.map(c => c[0])), maxx: Math.max(...corners.map(c => c[0])),
        minz: Math.min(...corners.map(c => c[1])), maxz: Math.max(...corners.map(c => c[1])),
        y: dockY + 0.06
      });
    }
    // rowboat on shore
    const boat = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 2.2, 4, 10), new THREE.MeshStandardMaterial({ color: 0x6a4a34, roughness: 1 }));
    hull.rotation.z = Math.PI / 2; hull.scale.y = 0.5; boat.add(hull);
    const bx = startX + 6, bz = startZ + 8;
    boat.position.set(bx, terrainHeight(bx, bz) + 0.45, bz);
    boat.rotation.y = 1.2; boat.castShadow = true;
    this.scene.add(boat);

    // ---- bench on a hill
    const benchAt = (x, z, ry) => {
      const b = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.09, 0.5), new THREE.MeshStandardMaterial({ color: 0x7a5c3e, roughness: 1 }));
      seat.position.y = 0.55; b.add(seat);
      for (const s of [-0.7, 0.7]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.55, 0.45), new THREE.MeshStandardMaterial({ color: 0x54402c }));
        leg.position.set(s, 0.28, 0); b.add(leg);
      }
      const back = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.5, 0.07), new THREE.MeshStandardMaterial({ color: 0x7a5c3e }));
      back.position.set(0, 0.95, -0.22); back.rotation.x = -0.12; b.add(back);
      b.position.set(x, terrainHeight(x, z), z); b.rotation.y = ry;
      b.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      this.scene.add(b);
    };
    // find hilltop: scan north of home
    let best = { h: -1, x: 0, z: 0 };
    for (let x = -600; x <= 600; x += 40) for (let z = -600; z <= -200; z += 40) {
      const h = terrainHeight(x, z);
      if (h > best.h && terrainSlope(x, z) < 0.35) best = { h, x, z };
    }
    this.overlook = best;
    benchAt(best.x, best.z, Math.atan2(HOME.z - best.z, HOME.x - best.x));
    benchAt(HOME.x + 60, HOME.z + 30, 2.4);
    // standing stones near overlook
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x7d7a74, roughness: 1 });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU;
      const x = best.x + 18 + Math.cos(a) * 6, z = best.z + 6 + Math.sin(a) * 6;
      const s = new THREE.Mesh(new THREE.BoxGeometry(1.0, 3.2 + (i % 3), 0.7), stoneMat);
      s.position.set(x, terrainHeight(x, z) + 1.4, z);
      s.rotation.set((Math.random() - 0.5) * 0.15, a, (Math.random() - 0.5) * 0.12);
      s.castShadow = s.receiveShadow = true;
      this.scene.add(s);
    }
    // ---- hot air balloon
    this.balloon = new THREE.Group();
    const env = new THREE.Mesh(new THREE.SphereGeometry(7, 20, 16), new THREE.MeshStandardMaterial({ color: 0xc0453e, roughness: 0.7 }));
    env.scale.y = 1.15; this.balloon.add(env);
    const stripe = new THREE.Mesh(new THREE.SphereGeometry(7.05, 20, 8, 0, TAU, 1.1, 0.5), new THREE.MeshStandardMaterial({ color: 0xe8c86a, roughness: 0.7 }));
    stripe.scale.y = 1.15; this.balloon.add(stripe);
    const basket = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.8, 2.4), new THREE.MeshStandardMaterial({ color: 0x8a6a3a, roughness: 1 }));
    basket.position.y = -11; this.balloon.add(basket);
    for (const [rx, rz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 4, 4), new THREE.MeshStandardMaterial({ color: 0x333 }));
      rope.position.set(rx * 0.9, -8.5, rz * 0.9); this.balloon.add(rope);
    }
    this.balloonAngle = 0;
    this.scene.add(this.balloon);
    this.balloon.position.set(300, 140, -300);
  }

  // ------------------------------------------------------------------ tent & campfire
  beginPlace(kind) {
    this.cancelPlace();
    const ghost = new THREE.Group();
    if (kind === 'tent') {
      const t = new THREE.Mesh(new THREE.ConeGeometry(2.1, 2.2, 4), new THREE.MeshStandardMaterial({ color: 0x4a7a52, transparent: true, opacity: 0.6 }));
      t.rotation.y = Math.PI / 4; t.position.y = 1.1; ghost.add(t);
    } else {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.14, 8, 16), new THREE.MeshStandardMaterial({ color: 0x6b675f }));
      ring.rotation.x = Math.PI / 2; ring.position.y = 0.08; ghost.add(ring);
      for (let i = 0; i < 5; i++) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.9, 5), new THREE.MeshStandardMaterial({ color: 0x5a4028 }));
        log.position.set(Math.cos(i / 5 * TAU) * 0.2, 0.25, Math.sin(i / 5 * TAU) * 0.2);
        log.rotation.set(0.6, i, 0.4); ghost.add(log);
      }
    }
    this.placeGhost = { kind, group: ghost, valid: false };
    this.scene.add(ghost);
  }
  updatePlace(aimPoint) {
    if (!this.placeGhost) return;
    const g = this.placeGhost;
    g.group.position.copy(aimPoint);
    const slope = terrainSlope(aimPoint.x, aimPoint.z);
    g.valid = aimPoint.y > WATER_Y + 0.6 && slope < 0.35 && Math.hypot(aimPoint.x - HOME.x, aimPoint.z - HOME.z) > 12;
    g.group.traverse(m => { if (m.isMesh) m.material.emissive = new THREE.Color(g.valid ? 0x1a4a1a : 0x6a1a1a); });
  }
  confirmPlace() {
    if (!this.placeGhost || !this.placeGhost.valid) return null;
    const { kind, group } = this.placeGhost;
    group.traverse(m => { if (m.isMesh) { m.material.transparent = false; m.material.opacity = 1; m.material.emissive = new THREE.Color(0); m.castShadow = true; } });
    const p = group.position.clone();
    if (kind === 'tent') {
      this.tent = group;
      this.interactables.push({ pos: p.clone().setY(p.y + 0.8), r: 2.4, label: 'Sleep in tent', action: (game) => game.sleep('tent') });
    } else {
      this.campfire = group;
      const flame = new THREE.Group();
      for (let i = 0; i < 7; i++) {
        const f = new THREE.Mesh(new THREE.ConeGeometry(0.16 + Math.random() * 0.12, 0.7 + Math.random() * 0.5, 6),
          new THREE.MeshBasicMaterial({ color: i % 2 ? 0xff8020 : 0xffc040, transparent: true, opacity: 0.9 }));
        f.position.set((Math.random() - 0.5) * 0.4, 0.4, (Math.random() - 0.5) * 0.4);
        flame.add(f);
      }
      flame.position.y = 0.15;
      group.add(flame);
      this.fireLight = new THREE.PointLight(0xff9040, 3, 24, 2);
      this.fireLight.position.y = 1.0;
      group.add(this.fireLight);
      this.fireLit = true;
      this.interactables.push({ pos: p.clone().setY(p.y + 0.5), r: 2.2, label: 'Extinguish / light fire', action: () => this.toggleFire() });
    }
    this.game.audio.woodPlace();
    this.placeGhost = null;
    return kind;
  }
  cancelPlace() {
    if (this.placeGhost) { this.scene.remove(this.placeGhost.group); this.placeGhost = null; }
  }
  toggleFire() {
    if (!this.campfire) return;
    this.fireLit = !this.fireLit;
    if (this.fireLight) this.fireLight.visible = this.fireLit;
    this.campfire.children[this.campfire.children.length - 1].visible = this.fireLit;
  }

  // ------------------------------------------------------------------ weather
  _pickWeather(initial = false) {
    const season = this.season;
    const P = {
      Spring: { Clear: 0.28, 'Partly Cloudy': 0.24, Cloudy: 0.14, Rain: 0.2, Fog: 0.08, Storm: 0.06 },
      Summer: { Clear: 0.42, 'Partly Cloudy': 0.28, Cloudy: 0.1, Rain: 0.08, Fog: 0.04, Storm: 0.08 },
      Autumn: { Clear: 0.16, 'Partly Cloudy': 0.2, Cloudy: 0.2, Rain: 0.22, Fog: 0.14, Storm: 0.08 },
      Winter: { Clear: 0.2, 'Partly Cloudy': 0.14, Cloudy: 0.16, Rain: 0.32, Fog: 0.12, Storm: 0.06 }
    }[season];
    let r = Math.random(), name = 'Clear';
    for (const [k, v] of Object.entries(P)) { r -= v; if (r <= 0) { name = k; break; } }
    this.setWeather(name, initial);
    const t = this.game.time;
    this._nextWeatherAt = t.day * 24 + t.hour + 2 + Math.random() * 4;
  }
  setWeather(name, instant = false) {
    this.weatherName = name;
    const T = {
      Clear: { cloud: 0.06, rain: 0, fogD: 0.00034, wind: 2.0, storm: 0 },
      'Partly Cloudy': { cloud: 0.32, rain: 0, fogD: 0.00042, wind: 3.5, storm: 0 },
      Cloudy: { cloud: 0.62, rain: 0, fogD: 0.00055, wind: 4.5, storm: 0 },
      Overcast: { cloud: 0.88, rain: 0, fogD: 0.0008, wind: 5, storm: 0 },
      Fog: { cloud: 0.5, rain: 0, fogD: 0.0042, wind: 1.2, storm: 0 },
      Rain: { cloud: 0.82, rain: 0.75, fogD: 0.0013, wind: 7, storm: 0.15 },
      Storm: { cloud: 1.0, rain: 1, fogD: 0.0017, wind: 12, storm: 1 }
    }[name];
    this.weatherTarget = { ...T };
    if (instant) this.weatherParams = { ...T };
  }

  setSeason(season, instant = false) {
    this.season = season;
    const idx = SEASONS.indexOf(season);
    const tint = SEASON_TINTS[season];
    this.terrainUni.uSeasonTint.value.set(tint[0], tint[1], tint[2]);
    const snow = season === 'Winter' ? 0.94 : (season === 'Autumn' ? 0.0 : 0.0);
    if (instant) this.terrainUni.uSnow.value = snow;
    this.snowTarget = snow;
    this.leafCanopy.material.color.copy(CANOPY_COLORS[season]);
    this.pineCanopy.material.color.copy(PINE_COLORS[season]);
    this.flowers.visible = season === 'Spring' || (season === 'Summer' && true);
    this.flowers.count = season === 'Spring' ? 1400 : (season === 'Summer' ? 700 : 0);
    this.grassVisible = season !== 'Winter';
    this._grassTint = new THREE.Color(
      season === 'Spring' ? 0x6fae4a : season === 'Summer' ? 0x5c9440 : season === 'Autumn' ? 0xb08a42 : 0x9a9a8a
    );
    this._lastTile = ''; // force grass rebuild
  }

  // ------------------------------------------------------------------ sun / time
  calcSun(hour) {
    const ang = (hour - 6) / 24 * TAU;
    const el = Math.sin(ang) * 62 * Math.PI / 180;
    const az = (-90 + (hour - 6) / 12 * 180) * Math.PI / 180;
    this.sunDir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    const mel = clamp(-Math.sin(ang) * 0.9, -0.9, 0.9) * 50 * Math.PI / 180;
    const maz = az + Math.PI;
    this.moonDir.set(Math.cos(mel) * Math.cos(maz), Math.sin(mel), Math.cos(mel) * Math.sin(maz));
    return this.sunDir.y;
  }

  update(dt) {
    const game = this.game, time = game.time;
    const t = performance.now() / 1000;
    this.sharedU.uTime.value = t;

    // --- weather interpolation
    const wp = this.weatherParams, wt = this.weatherTarget;
    for (const k of ['cloud', 'rain', 'fogD', 'wind', 'storm']) wp[k] = lerp(wp[k], wt[k], 1 - Math.exp(-dt * 0.08));
    if (game.started && !game.paused) {
      const now = time.day * 24 + time.hour;
      if (now > (this._nextWeatherAt || 0)) this._pickWeather();
    }
    const isWinter = this.season === 'Winter';

    // --- wind
    const windAngle = fbm(t * 0.01, 3.3, 2) * 4;
    this.wind.dir.set(Math.cos(windAngle), Math.sin(windAngle));
    const gust = 0.7 + 0.3 * Math.sin(t * 0.5) * Math.sin(t * 0.23 + 2);
    this.wind.speed = lerp(this.wind.speed, wp.wind * gust, 1 - Math.exp(-dt * 0.5));
    this.sharedU.uWindDir.value.copy(this.wind.dir);
    this.sharedU.uWindStr.value = clamp(this.wind.speed / 16, 0.02, 0.85);
    this._windOff.x += this.wind.dir.x * this.wind.speed * dt * 0.004;
    this._windOff.y += this.wind.dir.y * this.wind.speed * dt * 0.004;

    // --- sun & sky
    const sunEl = this.calcSun(time.hour);
    const dayM = smoothstep(-0.10, 0.22, sunEl);
    const duskM = Math.exp(-Math.pow(sunEl - 0.03, 2) / 0.006);
    const nightM = 1 - smoothstep(-0.14, 0.02, sunEl);
    const cam = game.camera;
    this.sky.position.copy(cam.position);
    const u = this.skyUniforms;
    u.uSunDir.value.copy(this.sunDir);
    u.uMoonDir.value.copy(this.moonDir);
    u.uDayMix.value = dayM; u.uDuskMix.value = duskM; u.uNight.value = nightM;
    u.uCloudCover.value = wp.cloud; u.uStorm.value = wp.storm;
    u.uWindOff.value.copy(this._windOff);
    u.uSkyRot.value = (time.day + time.hour / 24) * TAU;
    const overcast = wp.cloud * 0.55 + wp.storm * 0.2;
    u.uDayTop.value.setRGB(lerp(0.16, 0.42, overcast), lerp(0.38, 0.46, overcast), lerp(0.82, 0.5, overcast));
    u.uDayHor.value.setRGB(lerp(0.62, 0.55, overcast), lerp(0.76, 0.57, overcast), lerp(0.92, 0.6, overcast));
    u.uDayTop.value.lerp(new THREE.Color(0.16, 0.13, 0.35), duskM * 0.5);
    this.flash = Math.max(0, this.flash - dt * 2.2);
    u.uFlash.value = this.flash * 0.8;

    // --- lights
    const trans = clamp(1 - wp.cloud * 0.55 - wp.rain * 0.2, 0.15, 1);
    this.sun.intensity = 3.0 * dayM * trans + this.flash * 6;
    const sunWarm = clamp(1 - sunEl * 3, 0, 1);
    this.sun.color.setRGB(1, lerp(0.96, 0.55, sunWarm), lerp(0.9, 0.28, sunWarm));
    this.sun.position.copy(cam.position).addScaledVector(this.sunDir, 350);
    this.sun.target.position.copy(cam.position);
    this.sun.visible = sunEl > -0.12;
    const moonUp = clamp(-sunEl * 2.5, 0, 1) * clamp(1 - wp.cloud * 0.7, 0.1, 1);
    this.moonLight.intensity = 0.28 * moonUp;
    this.moonLight.position.copy(cam.position).addScaledVector(this.moonDir, 350);
    this.moonLight.target = this.sun.target;
    this.hemi.intensity = 0.08 + 0.5 * dayM * trans;
    this.hemi.color.setRGB(lerp(0.1, 0.55, dayM), lerp(0.12, 0.68, dayM), lerp(0.22, 0.9, dayM));
    this.hemi.groundColor.setRGB(lerp(0.02, 0.28, dayM), lerp(0.025, 0.3, dayM), lerp(0.04, 0.2, dayM));
    this.flashLight.position.copy(this.sun.position);
    this.flashLight.intensity = this.flash * 4;

    // --- fog
    const fog = this.scene.fog;
    fog.density = lerp(fog.density, wp.fogD * (isWinter && wp.rain > 0.1 ? 0.6 : 1), 1 - Math.exp(-dt * 0.1));
    const fc = new THREE.Color().copy(u.uDayHor.value).lerp(new THREE.Color(0.35, 0.4, 0.48), wp.cloud * 0.4 + wp.storm * 0.2).lerp(new THREE.Color(0.02, 0.03, 0.06), nightM * 0.85);
    fog.color.copy(fc);

    // --- interior lights
    const lampOn = clamp(nightM * 1.4 + duskM * 0.5, 0, 1);
    this.lampLight.intensity = 1.6 * lampOn;
    this.lampMesh.material.emissiveIntensity = 0.15 + lampOn;
    this.porchLight.intensity = 1.4 * lampOn;
    this.lantern.material.emissiveIntensity = 0.1 + lampOn * 0.9;
    this.pcScreen.material.emissiveIntensity = 0.8;
    this.pcLight.intensity = 0.5;
    if (this.fireLit && this.fireLight) {
      this.fireLight.intensity = 2.5 + Math.sin(t * 11) * 0.5 + Math.sin(t * 23) * 0.3;
      this.fireLight.visible = true;
    }
    this.terrainUni.uSnow.value = lerp(this.terrainUni.uSnow.value, this.snowTarget, 1 - Math.exp(-dt * 0.06));

    // --- water
    const wu = this.water.waterUniforms;
    wu.uTime.value = t;
    wu.uSunDir.value.copy(this.sunDir);
    wu.uSunColor.value.setRGB(this.sun.color.r, this.sun.color.g, this.sun.color.b).multiplyScalar(dayM * trans * 1.5);
    wu.uMoonDir.value.copy(this.moonDir);
    wu.uMoonUp.value = moonUp;
    wu.uFogDensity.value = fog.density;
    wu.uFogColor.value.setRGB(fog.color.r, fog.color.g, fog.color.b);
    wu.uNight.value = nightM;
    wu.uRough.value = clamp(this.wind.speed / 18 + wp.rain * 0.4, 0.05, 1);

    // --- particles
    const setP = (pts, on, target) => {
      pts.material.uniforms.uOpacity.value = lerp(pts.material.uniforms.uOpacity.value, on ? target : 0, 1 - Math.exp(-dt * 1.5));
      pts.material.uniforms.uCamPos.value.copy(cam.position);
      pts.material.uniforms.uWind.value.set(this.wind.dir.x * this.wind.speed * 0.5, this.wind.dir.y * this.wind.speed * 0.5);
      pts.visible = pts.material.uniforms.uOpacity.value > 0.02;
    };
    const rainOn = wp.rain > 0.05 && !isWinter, snowOn = wp.rain > 0.05 && isWinter;
    setP(this.rain, rainOn, clamp(wp.rain, 0, 1));
    setP(this.snow, snowOn, clamp(wp.rain, 0, 1));
    setP(this.petals, this.season === 'Spring' && wp.rain < 0.3, 0.8);
    setP(this.leaves, this.season === 'Autumn' && wp.rain < 0.4, 0.85);
    this._fireflyUni.uOpacity.value = (this.season === 'Summer' ? clamp(nightM * 1.3 - 0.3, 0, 1) * clamp(1 - wp.rain, 0, 1) : 0);
    this.fireflies.visible = this._fireflyUni.uOpacity.value > 0.02;

    // --- lightning
    if (wp.storm > 0.5) {
      this._lightningT -= dt;
      if (this._lightningT <= 0) {
        this._lightningT = 4 + Math.random() * 9;
        this.flash = 1;
        const delay = 400 + Math.random() * 2200;
        setTimeout(() => this.game.audio.thunder(), delay);
      }
    }

    // --- grass + balloon
    this.updateGrass(cam.position);
    this.balloonAngle += dt * 0.008;
    this.balloon.position.set(Math.cos(this.balloonAngle) * 480, 135 + Math.sin(t * 0.1) * 6, Math.sin(this.balloonAngle) * 480);

    // --- scene luminance (for exposure)
    let L = 1.15 * Math.pow(Math.max(sunEl, 0), 0.65) * trans
      + 0.25 * duskM * trans
      + 0.000001
      + 0.000002 * moonUp;
    if (game.player) {
      const p = game.player.position;
      if (this.insideCabin(p.x, p.z)) L += 0.02 * lampOn + 0.004;
      if (this.fireLit && this.campfire) {
        const d = p.distanceTo(this.campfire.position);
        L += 1.2 / (d * d + 9);
      }
    }
    this.luminance = L;
  }

  getEnvState() {
    const p = this.game.player ? this.game.player.position : new THREE.Vector3();
    return {
      windSpeed: this.wind.speed,
      rain: this.weatherParams.rain,
      night: clamp(1 - smoothstep(-0.14, 0.02, this.sunDir.y), 0, 1),
      day: smoothstep(-0.10, 0.22, this.sunDir.y),
      season: this.season,
      fireLit: !!this.fireLit,
      fireDist: this.campfire ? p.distanceTo(this.campfire.position) : 999
    };
  }
}
