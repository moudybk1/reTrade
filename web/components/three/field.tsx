'use client';

import { gsap } from 'gsap';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import type * as THREE_NS from 'three';
import { sceneFor } from './scenes';
import type { SceneConfig } from './scenes';
import { formation } from './shapes';

const VERT = /* glsl */ `
attribute vec3 aFrom;
attribute vec3 aTo;
attribute float aPF;
attribute float aPT;
attribute float aSize;
attribute float aSoft;
attribute vec3 aRand;
attribute vec3 aColor;

uniform float uMorph;
uniform float uScatter;
uniform float uTime;
uniform float uScale;
uniform float uMinPx;
uniform float uSizeMul;
uniform float uWave;
uniform float uMotion;

varying vec3 vCol;
varying float vA;
varying float vSoft;

void main() {
  vec3 p = mix(aFrom, aTo, uMorph);

  // particles lift off and drift while travelling between formations
  float s = sin(uMorph * 3.14159265) * uScatter;
  p += aRand * s * 2.6;

  // three-frequency wander keeps the cloud alive at rest
  p += vec3(
    sin(uTime * 0.61 + aRand.x * 6.2831),
    cos(uTime * 0.47 + aRand.y * 6.2831),
    sin(uTime * 0.39 + aRand.z * 6.2831)
  ) * 0.065 * uMotion;

  // travelling market wave (terminal terrain)
  p.y += uWave * (sin(p.x * 0.42 + uTime * 0.9) * 0.9 + cos(p.z * 0.55 - uTime * 0.7) * 0.6) * uMotion;

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(0.5, -mv.z);

  // bright packets travelling along rings and relay arcs
  float ph = uMorph < 0.5 ? aPF : aPT;
  float pulse = 0.0;
  if (ph >= 0.0) {
    float d = fract(ph - uTime * 0.16);
    pulse = exp(-d * 22.0) * uMotion;
  }

  gl_PointSize = clamp(aSize * uSizeMul * uScale / depth * (1.0 + pulse * 1.6), uMinPx, uScale * 0.05);

  float tw = 0.78 + 0.22 * sin(uTime * 2.1 + aRand.x * 41.0);
  vCol = mix(aColor, vec3(1.0), pulse * 0.7);
  vA = tw * (0.62 + pulse * 0.9) * clamp(1.15 - depth / 60.0, 0.25, 1.0);
  vSoft = aSoft;
}
`;

const FRAG = /* glsl */ `
uniform float uOpacity;
varying vec3 vCol;
varying float vA;
varying float vSoft;

void main() {
  vec2 q = gl_PointCoord - 0.5;
  float d2 = dot(q, q) * 4.0;
  if (d2 >= 1.0) discard;
  float tight = min(1.0, (1.0 - d2) * 1.9);
  float soft = (1.0 - d2) * (1.0 - d2);
  float a = mix(tight, soft * 0.55, vSoft) * vA * uOpacity;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vCol, a);
}
`;

// Obsidian Mint palette (matches the MotionSites "Particle Field" language)
const PALETTE = ['#9FF5D4', '#2EE6A0', '#14805A', '#2EE6A0', '#9FF5D4'];
const SPARKLE = '#FFFFFF';
const WARM = '#F2A65A';

type FieldApi = { goTo: (cfg: SceneConfig, immediate?: boolean) => void };

/**
 * One persistent WebGL particle field behind every page.
 * On navigation it morphs into the formation that belongs to the new page.
 */
export function Field() {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<FieldApi | null>(null);
  const path = usePathname();
  const pathRef = useRef(path);
  pathRef.current = path;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import('three');
      if (disposed) return;
      cleanup = mount(THREE, el, api, pathRef.current);
    })().catch(() => {
      // WebGL unavailable: the CSS backdrop stays, nothing else to do.
    });

    return () => {
      disposed = true;
      cleanup();
      api.current = null;
    };
  }, []);

  useEffect(() => {
    api.current?.goTo(sceneFor(path));
  }, [path]);

  return <div ref={host} className="field-host" aria-hidden />;
}

function mount(
  THREE: typeof THREE_NS,
  el: HTMLDivElement,
  api: React.MutableRefObject<FieldApi | null>,
  initialPath: string,
): () => void {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = window.matchMedia('(max-width: 767px)').matches;
  const count = small ? 4200 : 7600;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  camera.position.set(0, 0, 16);

  // ---------- main particle cloud ----------
  const geo = new THREE.BufferGeometry();
  const aFrom = new Float32Array(count * 3);
  const aTo = new Float32Array(count * 3);
  const aPF = new Float32Array(count).fill(-1);
  const aPT = new Float32Array(count).fill(-1);
  const aSize = new Float32Array(count);
  const aSoft = new Float32Array(count);
  const aRand = new Float32Array(count * 3);
  const aColor = new Float32Array(count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    // arrival: start scattered on a far shell, then fly into the first formation
    const u = Math.random() * 2 - 1;
    const t = Math.random() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const R = 26 + Math.random() * 30;
    aFrom[i * 3] = s * Math.cos(t) * R;
    aFrom[i * 3 + 1] = u * R;
    aFrom[i * 3 + 2] = s * Math.sin(t) * R - 10;

    const roll = Math.random();
    if (roll < 0.7) {
      aSize[i] = 0.08 + Math.random() * 0.055;
      aSoft[i] = 0.1;
    } else if (roll < 0.95) {
      aSize[i] = 0.16 + Math.random() * 0.09;
      aSoft[i] = 0.45;
    } else {
      aSize[i] = 0.32 + Math.random() * 0.26;
      aSoft[i] = 1;
    }
    for (let k = 0; k < 3; k++) aRand[i * 3 + k] = Math.random() * 2 - 1;
    const cr = Math.random();
    c.set(cr < 0.015 ? SPARKLE : cr < 0.035 ? WARM : PALETTE[i % PALETTE.length]);
    aColor[i * 3] = c.r;
    aColor[i * 3 + 1] = c.g;
    aColor[i * 3 + 2] = c.b;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(aTo, 3));
  geo.setAttribute('aFrom', new THREE.BufferAttribute(aFrom, 3));
  geo.setAttribute('aTo', new THREE.BufferAttribute(aTo, 3));
  geo.setAttribute('aPF', new THREE.BufferAttribute(aPF, 1));
  geo.setAttribute('aPT', new THREE.BufferAttribute(aPT, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
  geo.setAttribute('aSoft', new THREE.BufferAttribute(aSoft, 1));
  geo.setAttribute('aRand', new THREE.BufferAttribute(aRand, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(aColor, 3));

  const uniforms = {
    uMorph: { value: 0 },
    uScatter: { value: 1 },
    uTime: { value: 0 },
    uScale: { value: 400 },
    uMinPx: { value: 1.4 * Math.min(window.devicePixelRatio, 2) },
    uSizeMul: { value: 1 },
    uWave: { value: 0 },
    uMotion: { value: reduce ? 0 : 1 },
    uOpacity: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  const group = new THREE.Group();
  group.add(points);
  scene.add(group);

  // ---------- starfield ----------
  const starCount = small ? 700 : 1500;
  const starGeo = new THREE.BufferGeometry();
  const sp = new Float32Array(starCount * 3);
  const sc = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const u = Math.random() * 2 - 1;
    const t = Math.random() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const R = 30 + Math.random() * 60;
    sp[i * 3] = s * Math.cos(t) * R;
    sp[i * 3 + 1] = u * R;
    sp[i * 3 + 2] = -Math.abs(s * Math.sin(t) * R) * 0.6 - 6;
    c.set(Math.random() < 0.08 ? '#2ee6a0' : Math.random() < 0.5 ? '#dddddd' : '#777777');
    sc[i * 3] = c.r;
    sc[i * 3 + 1] = c.g;
    sc[i * 3 + 2] = c.b;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(sc, 3));
  const starMat = new THREE.PointsMaterial({
    size: 0.32,
    vertexColors: true,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const stars = new THREE.Points(starGeo, starMat);
  scene.add(stars);

  // ---------- motion state ----------
  const state = {
    spin: 0,
    tilt: 0,
    baseX: 0,
    baseY: 0,
    yaw: 0,
    mouseX: 0,
    mouseY: 0,
    curMX: 0,
    curMY: 0,
    scroll: 0,
  };
  let current: SceneConfig | null = null;

  function wide(): boolean {
    return window.innerWidth >= 1024;
  }

  function goTo(cfg: SceneConfig, immediate = false) {
    if (current && current.shape === cfg.shape && !immediate) {
      current = cfg;
      return;
    }
    const first = current === null;
    current = cfg;
    const target = formation(cfg.shape, count);

    if (!first) {
      // freeze where every particle is right now, then retarget
      const m = uniforms.uMorph.value;
      for (let i = 0; i < count * 3; i++) aFrom[i] = aFrom[i] + (aTo[i] - aFrom[i]) * m;
      for (let i = 0; i < count; i++) aPF[i] = m < 0.5 ? aPF[i] : aPT[i];
    }
    aTo.set(target.pos);
    aPT.set(target.pulse);
    for (const name of ['aFrom', 'aTo', 'aPF', 'aPT'] as const) {
      (geo.getAttribute(name) as THREE_NS.BufferAttribute).needsUpdate = true;
    }

    gsap.killTweensOf(uniforms.uMorph);
    gsap.killTweensOf(state);
    gsap.killTweensOf(uniforms.uOpacity);
    gsap.killTweensOf(uniforms.uWave);
    gsap.killTweensOf(group.scale);

    const x = wide() ? cfg.offsetX : 0;
    if (reduce || immediate) {
      uniforms.uMorph.value = 1;
      uniforms.uOpacity.value = cfg.opacity;
      uniforms.uWave.value = cfg.wave;
      Object.assign(state, { spin: cfg.spin, tilt: cfg.tilt, baseX: x, baseY: cfg.offsetY });
      group.scale.setScalar(cfg.scale);
      return;
    }

    uniforms.uMorph.value = 0;
    uniforms.uScatter.value = first ? 0.35 : 1;
    gsap.to(uniforms.uMorph, { value: 1, duration: first ? 3.2 : 1.9, ease: first ? 'expo.out' : 'power3.inOut' });
    gsap.to(uniforms.uOpacity, { value: cfg.opacity, duration: first ? 2.4 : 1.4, ease: 'power2.out' });
    gsap.to(uniforms.uWave, { value: cfg.wave, duration: 1.6, ease: 'power2.inOut' });
    gsap.to(state, { spin: cfg.spin, tilt: cfg.tilt, baseX: x, baseY: cfg.offsetY, duration: first ? 2.6 : 1.8, ease: 'power3.inOut' });
    gsap.to(group.scale, { x: cfg.scale, y: cfg.scale, z: cfg.scale, duration: 1.8, ease: 'power3.inOut' });
    if (!first) {
      // a quick yaw kick sells the transition
      gsap.fromTo(state, { yaw: state.yaw }, { yaw: state.yaw + Math.PI * 0.55, duration: 1.9, ease: 'power3.inOut' });
    }
  }

  api.current = { goTo };
  goTo(sceneFor(initialPath));

  // ---------- events ----------
  function resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    uniforms.uScale.value = renderer.getDrawingBufferSize(new THREE.Vector2()).y * 0.5;
    if (current) state.baseX = wide() ? current.offsetX : 0;
  }
  function onPointer(e: PointerEvent) {
    state.mouseX = (e.clientX / window.innerWidth) * 2 - 1;
    state.mouseY = (e.clientY / window.innerHeight) * 2 - 1;
  }
  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', onPointer, { passive: true });
  resize();

  // ---------- frame loop ----------
  let raf = 0;
  let last = performance.now();
  let time = 0;
  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    time += dt;
    uniforms.uTime.value = time;

    if (!reduce) {
      state.yaw += state.spin * dt;
      state.curMX += (state.mouseX - state.curMX) * 0.04;
      state.curMY += (state.mouseY - state.curMY) * 0.04;
    }
    const sy = window.scrollY;
    state.scroll += (sy - state.scroll) * 0.08;
    const scrollTurn = reduce ? 0 : state.scroll * 0.0009;

    group.rotation.y = state.yaw + state.curMX * 0.35 + scrollTurn;
    group.rotation.x = state.tilt + state.curMY * 0.18 + Math.sin(time * 0.09) * 0.05;
    group.position.x = state.baseX;
    group.position.y = state.baseY + (reduce ? 0 : Math.min(state.scroll * 0.0018, 2.2));
    stars.rotation.y = time * 0.004 + state.curMX * 0.05;
    stars.rotation.x = state.curMY * 0.03;

    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointermove', onPointer);
    gsap.killTweensOf(uniforms.uMorph);
    gsap.killTweensOf(state);
    geo.dispose();
    mat.dispose();
    starGeo.dispose();
    starMat.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}
