"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

/* ------------------------------------------------------------------ *
 * Procedural 16x16 block textures. Nothing is downloaded and no Mojang *
 * assets are used: every texture is drawn here with a seeded RNG.      *
 * ------------------------------------------------------------------ */

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function pixelTexture(draw: (put: (x: number, y: number, c: string) => void, r: () => number) => void, seed: number) {
  const c = document.createElement("canvas");
  c.width = c.height = 16;
  const g = c.getContext("2d")!;
  const put = (x: number, y: number, col: string) => {
    g.fillStyle = col;
    g.fillRect(x, y, 1, 1);
  };
  draw(put, rng(seed));
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function noisy(base: string[], seed: number) {
  return pixelTexture((put, r) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) put(x, y, base[Math.floor(r() * base.length)]);
  }, seed);
}

const SNOW = ["#f4fbff", "#e6f4fb", "#dcedf7", "#ffffff"];
const DIRT = ["#7a5230", "#6b4526", "#85593a", "#5f3d20"];
const STONE = ["#8a9096", "#7d838a", "#969ca2", "#70767c"];
const ICE = ["#9fdcff", "#8fd0f7", "#b3e6ff", "#82c6ee"];

function makeTextures() {
  const snowTop = noisy(SNOW, 1);
  const dirt = noisy(DIRT, 2);
  const stone = noisy(STONE, 3);
  const ice = noisy(ICE, 4);
  const snowSide = pixelTexture((put, r) => {
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const cap = y < 4 + (x % 3 === 0 ? 1 : 0) + (x % 5 === 0 ? 1 : 0);
        const pal = cap ? SNOW : DIRT;
        put(x, y, pal[Math.floor(r() * pal.length)]);
      }
  }, 5);
  const diamond = pixelTexture((put, r) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) put(x, y, STONE[Math.floor(r() * STONE.length)]);
    const spots: [number, number][] = [[3, 3], [4, 3], [3, 4], [10, 2], [11, 2], [11, 3], [6, 9], [7, 9], [6, 10], [7, 10], [12, 11], [13, 11], [12, 12], [2, 12], [3, 12]];
    for (const [x, y] of spots) put(x, y, r() > 0.4 ? "#3fe0d0" : "#8bfff2");
  }, 6);
  const diamondBlock = pixelTexture((put, r) => {
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const edge = x === 0 || y === 0 || x === 15 || y === 15;
        const hi = (x + y) % 7 === 0;
        put(x, y, edge ? "#1aa89a" : hi ? "#c9fff8" : ["#3fe0d0", "#4be8d8", "#34d1c1", "#5ff0e0"][Math.floor(r() * 4)]);
      }
  }, 7);
  const log = pixelTexture((put, r) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) put(x, y, x % 4 === 0 ? "#3f2a16" : ["#5a3d20", "#664426", "#52371c"][Math.floor(r() * 3)]);
  }, 8);
  const leaves = pixelTexture((put, r) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) put(x, y, r() > 0.18 ? ["#2f6b4a", "#2a5f42", "#37795b", "#245238"][Math.floor(r() * 4)] : "#dff6ff");
  }, 9);
  return { snowTop, snowSide, dirt, stone, ice, diamond, diamondBlock, log, leaves };
}

/* ------------------------------ scene ------------------------------ */

const lambert = (map: THREE.Texture, extra: THREE.MeshLambertMaterialParameters = {}) =>
  new THREE.MeshLambertMaterial({ map, ...extra });

export default function VoxelScene() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = Math.min(window.innerWidth, window.innerHeight) < 640;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: "low-power" });
    } catch {
      el.dataset.fallback = "true"; // no WebGL: the CSS gradient behind stays
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.25 : 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const sky = new THREE.Color("#0a1f33");
    scene.background = sky;
    scene.fog = new THREE.Fog("#0a1f33", 18, small ? 40 : 56);

    const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 120);

    scene.add(new THREE.HemisphereLight("#cfeeff", "#1b3a5c", 1.5));
    const sun = new THREE.DirectionalLight("#fff4dd", 1.6);
    sun.position.set(20, 30, 10);
    scene.add(sun);

    const T = makeTextures();
    const geo = new THREE.BoxGeometry(1, 1, 1);

    // ---- terrain: a small frozen island from layered sine "noise" ----
    const N = small ? 26 : 38;
    const half = N / 2;
    const heightAt = (x: number, z: number) => {
      const d = Math.hypot(x, z);
      const base = 3.2 + Math.sin(x * 0.45) * 1.1 + Math.cos(z * 0.38) * 1.1 + Math.sin((x + z) * 0.21) * 1.6;
      const island = THREE.MathUtils.clamp(1 - d / (half * 0.95), 0, 1);
      return Math.round(base * island + (island > 0 ? 0.6 : 0));
    };

    type Cell = { x: number; y: number; z: number };
    const snowTop: Cell[] = [];
    const stoneC: Cell[] = [];
    const iceC: Cell[] = [];
    const oreC: Cell[] = [];
    const lake = (x: number, z: number) => Math.hypot(x - 4, z + 3) < 3.4;

    for (let x = -half; x < half; x++)
      for (let z = -half; z < half; z++) {
        let h = heightAt(x, z);
        if (h <= 0) continue;
        if (lake(x, z)) {
          iceC.push({ x, y: 1, z });
          stoneC.push({ x, y: 0, z });
          continue;
        }
        snowTop.push({ x, y: h, z });
        // one layer of stone under every column + the cliff faces
        for (let y = Math.max(0, h - 2); y < h; y++) {
          const hidden = [heightAt(x + 1, z), heightAt(x - 1, z), heightAt(x, z + 1), heightAt(x, z - 1)].every((n) => n >= h);
          if (hidden && y < h - 1) continue;
          (((x * 7 + z * 13 + y * 5) % 17 === 0) ? oreC : stoneC).push({ x, y, z });
        }
        h = 0;
      }

    const build = (cells: Cell[], mats: THREE.Material | THREE.Material[]) => {
      if (!cells.length) return null;
      const m = new THREE.InstancedMesh(geo, mats, cells.length);
      const d = new THREE.Object3D();
      cells.forEach((c, i) => {
        d.position.set(c.x, c.y, c.z);
        d.updateMatrix();
        m.setMatrixAt(i, d.matrix);
      });
      m.instanceMatrix.needsUpdate = true;
      scene.add(m);
      return m;
    };

    // BoxGeometry face order: +x, -x, +y, -y, +z, -z
    const snowMats = [T.snowSide, T.snowSide, T.snowTop, T.dirt, T.snowSide, T.snowSide].map((t) => lambert(t));
    build(snowTop, snowMats);
    build(stoneC, lambert(T.stone));
    build(oreC, lambert(T.diamond));
    build(iceC, lambert(T.ice, { transparent: true, opacity: 0.82 }));

    // ---- trees (spruce-ish, snowy leaves) ----
    const logs: Cell[] = [];
    const leafC: Cell[] = [];
    const treeSpots: [number, number][] = [[-7, -5], [-9, 3], [6, 6], [-3, 8], [9, -8], [-12, -2], [2, -10], [12, 2]];
    for (const [tx, tz] of treeSpots) {
      const h = heightAt(tx, tz);
      if (h <= 0 || lake(tx, tz)) continue;
      for (let i = 1; i <= 4; i++) logs.push({ x: tx, y: h + i, z: tz });
      for (let layer = 0; layer < 4; layer++) {
        const r = layer === 3 ? 0 : 2 - Math.floor(layer / 2);
        for (let dx = -r; dx <= r; dx++)
          for (let dz = -r; dz <= r; dz++) {
            if (Math.abs(dx) + Math.abs(dz) > r + 1) continue;
            if (dx === 0 && dz === 0 && layer < 3) continue;
            leafC.push({ x: tx + dx, y: h + 2 + layer, z: tz + dz });
          }
      }
      leafC.push({ x: tx, y: h + 6, z: tz });
    }
    build(logs, lambert(T.log));
    build(leafC, lambert(T.leaves));

    // ---- hero: floating spinning diamond block + two orbiting ice cubes ----
    const hero = new THREE.Group();
    const diamondMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 2.2, 2.2),
      lambert(T.diamondBlock, { emissive: new THREE.Color("#0b6f66"), emissiveIntensity: 0.55 }),
    );
    hero.add(diamondMesh);
    const orbiters: THREE.Mesh[] = [];
    for (let i = 0; i < 2; i++) {
      const o = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), lambert(T.ice, { transparent: true, opacity: 0.9 }));
      orbiters.push(o);
      hero.add(o);
    }
    hero.position.set(0, 9.5, 0);
    scene.add(hero);
    const glow = new THREE.PointLight("#3fe0d0", 18, 22);
    glow.position.copy(hero.position);
    scene.add(glow);

    // ---- snow particles ----
    const COUNT = small ? 260 : 600;
    const pos = new Float32Array(COUNT * 3);
    const speed = new Float32Array(COUNT);
    const r = rng(42);
    for (let i = 0; i < COUNT; i++) {
      pos[i * 3] = (r() - 0.5) * 50;
      pos[i * 3 + 1] = r() * 28;
      pos[i * 3 + 2] = (r() - 0.5) * 50;
      speed[i] = 1.2 + r() * 2.2;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const flake = new THREE.Points(
      snowGeo,
      new THREE.PointsMaterial({ color: "#ffffff", size: 0.22, sizeAttenuation: true, transparent: true, opacity: 0.9 }),
    );
    scene.add(flake);

    // ---- camera path + pointer interaction ----
    // Drag empty background to orbit; hover the diamond to make it glow; click it to burst.
    // The canvas itself ignores the pointer (UI sits on top), so we listen on window and skip real controls.
    const look = new THREE.Vector3(0, 5.5, 0);
    let mx = 0, my = 0;
    let yaw = 0, pitch = 0, idleSince = 0;
    let dragging = false, moved = 0, lastX = 0, lastY = 0;
    let hovered = false, spin = 0, pulse = 0;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2(9, 9);
    const UI = "a,button,input,textarea,select,label,.panel,.qrbox,.scanner,.tablewrap,.proj-right";
    const onBackground = (t: EventTarget | null) => !(t as Element | null)?.closest?.(UI);

    // click burst: 60 teal shards that fly out of the diamond and fade
    const BURST = 60;
    const bPos = new Float32Array(BURST * 3);
    const bVel = new Float32Array(BURST * 3);
    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute("position", new THREE.BufferAttribute(bPos, 3));
    const bMat = new THREE.PointsMaterial({ color: "#8bfff2", size: 0.4, transparent: true, opacity: 0, depthWrite: false });
    const burst = new THREE.Points(bGeo, bMat);
    burst.frustumCulled = false;
    scene.add(burst);
    let burstLife = 0;
    const explode = () => {
      for (let i = 0; i < BURST; i++) {
        bPos[i * 3] = hero.position.x; bPos[i * 3 + 1] = hero.position.y; bPos[i * 3 + 2] = hero.position.z;
        const a = Math.random() * Math.PI * 2, b = Math.acos(2 * Math.random() - 1), v = 4 + Math.random() * 6;
        bVel[i * 3] = Math.sin(b) * Math.cos(a) * v; bVel[i * 3 + 1] = Math.cos(b) * v; bVel[i * 3 + 2] = Math.sin(b) * Math.sin(a) * v;
      }
      burstLife = 1; spin = 9; pulse = 1;
    };
    const hits = () => {
      ray.setFromCamera(ndc, camera);
      return ray.intersectObject(diamondMesh, false).length > 0;
    };

    const onDown = (e: PointerEvent) => {
      if (reduced || e.button !== 0 || !onBackground(e.target)) return;
      dragging = true; moved = 0; lastX = e.clientX; lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      mx = (e.clientX / window.innerWidth - 0.5) * 2;
      my = (e.clientY / window.innerHeight - 0.5) * 2;
      ndc.set(mx, -my);
      if (!dragging) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      yaw -= dx * 0.006;
      pitch = THREE.MathUtils.clamp(pitch + dy * 0.0035, -0.45, 0.6);
      idleSince = performance.now();
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      idleSince = performance.now();
      if (moved < 6 && onBackground(e.target)) {
        ndc.set((e.clientX / window.innerWidth - 0.5) * 2, -(e.clientY / window.innerHeight - 0.5) * 2);
        if (hits()) explode();
      }
    };
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onUp, { passive: true });

    const onResize = () => {
      renderer.setSize(window.innerWidth, window.innerHeight);
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);

    const clock = new THREE.Clock();
    let raf = 0;
    let visible = true;
    const onVis = () => { visible = !document.hidden; if (visible) clock.getDelta(); };
    document.addEventListener("visibilitychange", onVis);

    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!visible) return;
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;

      if (!reduced) {
        // after 6 s without touching, the manual orbit eases back to the automatic one
        if (!dragging && performance.now() - idleSince > 6000) {
          yaw *= 1 - Math.min(1, dt * 1.2);
          pitch *= 1 - Math.min(1, dt * 1.2);
        }
        const ang = t * 0.06 + yaw;
        const rad = small ? 30 : 25;
        camera.position.set(Math.cos(ang) * rad + mx * 1.5, 12 + Math.sin(t * 0.2) * 1.2 - my * 1 + pitch * 14, Math.sin(ang) * rad);

        hovered = !dragging && hits();
        spin *= 1 - Math.min(1, dt * 2.2);
        pulse *= 1 - Math.min(1, dt * 4);
        diamondMesh.rotation.y += dt * (0.8 + spin + (hovered ? 1.6 : 0));
        diamondMesh.rotation.x = Math.sin(t * 0.6) * 0.25 - my * 0.2;
        diamondMesh.rotation.z = -mx * 0.15;
        diamondMesh.scale.setScalar(1 + pulse * 0.35 + (hovered ? 0.08 : 0));
        glow.intensity = 18 + pulse * 40 + (hovered ? 10 : 0);
        document.body.classList.toggle("hero-hover", hovered);
        if (burstLife > 0) {
          burstLife = Math.max(0, burstLife - dt * 0.9);
          for (let i = 0; i < BURST; i++) {
            bPos[i * 3] += bVel[i * 3] * dt; bPos[i * 3 + 1] += bVel[i * 3 + 1] * dt - dt * dt * 6; bPos[i * 3 + 2] += bVel[i * 3 + 2] * dt;
          }
          bMat.opacity = burstLife;
          bGeo.attributes.position.needsUpdate = true;
        }
        hero.position.y = 9.5 + Math.sin(t * 1.1) * 0.5;
        glow.position.y = hero.position.y;
        orbiters.forEach((o, i) => {
          const a = t * (1.1 + i * 0.4) + i * Math.PI;
          o.position.set(Math.cos(a) * 2.9, Math.sin(a * 1.3) * 0.9, Math.sin(a) * 2.9);
          o.rotation.x += dt; o.rotation.y += dt * 1.3;
        });
        for (let i = 0; i < COUNT; i++) {
          pos[i * 3 + 1] -= speed[i] * dt;
          pos[i * 3] += Math.sin(t + i) * dt * 0.3;
          if (pos[i * 3 + 1] < 0) pos[i * 3 + 1] = 28;
        }
        snowGeo.attributes.position.needsUpdate = true;
      } else {
        camera.position.set(22, 13, 18);
      }
      camera.lookAt(look);
      renderer.render(scene, camera);
    };
    frame();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("hero-hover");
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVis);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose());
      });
      Object.values(T).forEach((t) => t.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={host} className="voxel-scene" aria-hidden="true" />;
}
