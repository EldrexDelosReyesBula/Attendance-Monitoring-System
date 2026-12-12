"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Footer physics strip: a small Three.js scene of blocks and balls
 * simulated with Rapier. Pieces can be dragged and thrown with mouse
 * or touch. Everything (rendering, simulation, observers) is torn
 * down on unmount; the loop pauses off-screen and when the tab is
 * hidden, and `prefers-reduced-motion` gets a single static frame.
 * three + rapier are imported lazily so they never ship in the
 * initial page bundle.
 */
export function PhysicsFooter() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    let started = false;

    // three + rapier are several MB: only fetch them when the footer is
    // about to scroll into view (and never on Data Saver connections).
    const load = async () => {
      if (started || cancelled) return;
      started = true;
      try {
        const THREE = await import("three");
        const RAPIER = await import("@dimforge/rapier3d-compat");
        await RAPIER.init();
        if (cancelled || !hostRef.current) return;
        cleanup = startScene(host, THREE, RAPIER);
      } catch {
        if (!cancelled) setFailed(true);
      }
      if (cancelled) cleanup?.();
    };

    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    let observer: IntersectionObserver | undefined;
    if (connection?.saveData) {
      // Skip the scene entirely on Data Saver.
    } else if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting) {
            observer?.disconnect();
            void load();
          }
        },
        { rootMargin: "240px" },
      );
      observer.observe(host);
    } else {
      void load();
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      cleanup?.();
    };
  }, []);

  if (failed) return null;
  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="relative h-[148px] w-full touch-none overflow-hidden select-none sm:h-[188px]"
    />
  );
}

type ThreeModule = typeof import("three");
type RapierModule = typeof import("@dimforge/rapier3d-compat");

type Piece = {
  body: InstanceType<RapierModule["RigidBody"]>;
  mesh: InstanceType<ThreeModule["Mesh"]>;
};

const FRUSTUM_HEIGHT = 5;
const COLORS = ["#3f3f46", "#52525b", "#71717a", "#a1a1aa", "#9f1d2e", "#e4e4e7"];

function startScene(
  host: HTMLDivElement,
  THREE: ThreeModule,
  RAPIER: RapierModule,
): () => void {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setClearColor(0x000000, 0);
  host.appendChild(renderer.domElement);
  renderer.domElement.style.display = "block";

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x27272a, 1.15));
  const key = new THREE.DirectionalLight(0xffffff, 1.5);
  key.position.set(4, 6, 8);
  scene.add(key);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
  camera.position.set(0, 0, 12);
  camera.lookAt(0, 0, 0);

  const world = new RAPIER.World({ x: 0, y: -12, z: 0 });
  world.timestep = 1 / 60;

  // Floor sits slightly inside the visible frame so settled pieces
  // rest fully in view instead of flush against the bottom edge.
  const FLOOR_TOP = -FRUSTUM_HEIGHT / 2 + 0.18;
  const floorBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(0, FLOOR_TOP - 0.2, 0),
  );
  world.createCollider(RAPIER.ColliderDesc.cuboid(30, 0.2, 4), floorBody);

  const mkWall = (x: number, y: number, z: number, hx: number, hy: number, hz: number) => {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz), body);
    return body;
  };
  const leftWall = mkWall(-8, 2, 0, 0.3, 6, 4);
  const rightWall = mkWall(8, 2, 0, 0.3, 6, 4);
  mkWall(0, 2, -1.35, 30, 6, 0.15); // back
  mkWall(0, 2, 1.75, 30, 6, 0.15); // front (keeps pieces in view)

  const pieces: Piece[] = [];
  const width0 = host.clientWidth || 800;
  const height0 = host.clientHeight || 188;
  const initialHalfW = (FRUSTUM_HEIGHT / 2) * (width0 / height0);
  const count = Math.max(6, Math.min(26, Math.round(width0 / 110)));
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < count; i += 1) {
    const isBall = i % 3 === 2;
    const size = 0.3 + rand() * 0.22;
    const x = Math.max(
      -initialHalfW + 0.6,
      Math.min(
        initialHalfW - 0.6,
        -initialHalfW + ((2 * initialHalfW * (i + 0.5)) / count) + (rand() - 0.5) * 0.8,
      ),
    );
    const y = 1.6 + rand() * 1.6;
    const color = COLORS[i % COLORS.length];
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.55,
      metalness: 0.05,
    });

    let mesh: InstanceType<ThreeModule["Mesh"]>;
    let collider: ReturnType<RapierModule["ColliderDesc"]["ball"]>;
    if (isBall) {
      mesh = new THREE.Mesh(new THREE.SphereGeometry(size, 24, 18), material);
      collider = RAPIER.ColliderDesc.ball(size)
        .setRestitution(0.45)
        .setFriction(0.5);
    } else {
      const hx = size * (0.8 + rand() * 0.5);
      const hy = size * (0.72 + rand() * 0.4);
      const hz = size * 0.85;
      mesh = new THREE.Mesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2), material);
      collider = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setRestitution(0.3)
        .setFriction(0.65);
    }
    mesh.position.set(x, y, 0);
    scene.add(mesh);

    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y, 0)
        .setLinearDamping(0.05)
        .setAngularDamping(0.15),
    );
    world.createCollider(collider, body);
    pieces.push({ body, mesh });
  }

  function syncMeshes() {
    for (const { body, mesh } of pieces) {
      const t = body.translation();
      const r = body.rotation();
      mesh.position.set(t.x, t.y, t.z);
      mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  function layout() {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h);
    const aspect = w / h;
    const halfW = (FRUSTUM_HEIGHT / 2) * aspect;
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = FRUSTUM_HEIGHT / 2;
    camera.bottom = -FRUSTUM_HEIGHT / 2;
    camera.updateProjectionMatrix();
    leftWall.setTranslation({ x: -halfW - 0.3, y: 2, z: 0 }, true);
    rightWall.setTranslation({ x: halfW + 0.3, y: 2, z: 0 }, true);
  }
  layout();

  function renderFrame() {
    syncMeshes();
    renderer.render(scene, camera);
  }
  // Draw the spawn arrangement immediately, even before the loop runs.
  renderFrame();

  if (reducedMotion) {
    // Settle once and draw a still frame; no loop, no interaction.
    for (let i = 0; i < 120; i += 1) world.step();
    renderFrame();
    const onResize = () => {
      layout();
      renderFrame();
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      teardown();
    };
  }

  // --- pointer dragging (mouse + touch) ---
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hitPoint = new THREE.Vector3();
  let dragged: Piece | null = null;
  let lastMove = { x: 0, y: 0, t: 0 };
  let velocity = { x: 0, y: 0 };

  function pointerToWorld(event: PointerEvent) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    return raycaster.ray.intersectPlane(dragPlane, hitPoint) ? hitPoint : null;
  }

  function onPointerDown(event: PointerEvent) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pieces.map((p) => p.mesh), false);
    if (hits.length === 0) return;
    const piece = pieces.find((p) => p.mesh === hits[0].object);
    if (!piece) return;
    dragged = piece;
    dragPlane.constant = -piece.body.translation().z;
    piece.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    piece.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    piece.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    velocity = { x: 0, y: 0 };
    lastMove = { x: event.clientX, y: event.clientY, t: performance.now() };
    renderer.domElement.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent) {
    if (!dragged) return;
    const point = pointerToWorld(event);
    if (!point) return;
    dragged.body.setNextKinematicTranslation({ x: point.x, y: point.y, z: 0 });
    const now = performance.now();
    const dt = Math.max(now - lastMove.t, 1) / 1000;
    velocity = {
      x: THREE.MathUtils.clamp((event.clientX - lastMove.x) / dt / 140, -14, 14),
      y: THREE.MathUtils.clamp(-(event.clientY - lastMove.y) / dt / 140, -14, 14),
    };
    lastMove = { x: event.clientX, y: event.clientY, t: now };
  }

  function onPointerUp() {
    if (!dragged) return;
    dragged.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    dragged.body.setLinvel({ x: velocity.x, y: velocity.y, z: 0 }, true);
    dragged = null;
  }

  const canvas = renderer.domElement;
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);

  // --- run loop: only while visible ---
  let raf = 0;
  let running = false;
  let inView = true;
  let lastTime = performance.now();
  let accumulator = 0;

  function step(now: number) {
    raf = requestAnimationFrame(step);
    const elapsed = Math.min(now - lastTime, 100) / 1000;
    lastTime = now;
    // Accumulate across frames: discarding partial time here would
    // freeze physics on 120Hz+ displays (frame time < step size).
    accumulator = Math.min(accumulator + elapsed, 0.25);
    while (accumulator >= 1 / 60) {
      world.step();
      accumulator -= 1 / 60;
    }
    renderFrame();
  }

  function start() {
    if (running) return;
    running = true;
    lastTime = performance.now();
    accumulator = 0;
    raf = requestAnimationFrame(step);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf);
  }

  const intersection = new IntersectionObserver(
    (entries) => {
      inView = entries[0]?.isIntersecting ?? true;
      if (inView && !document.hidden) start();
      else stop();
    },
    { threshold: 0.05 },
  );
  intersection.observe(host);

  function onVisibility() {
    if (document.hidden) stop();
    else if (inView) start();
  }
  document.addEventListener("visibilitychange", onVisibility);

  const resizeObserver = new ResizeObserver(() => layout());
  resizeObserver.observe(host);
  start();

  function teardown() {
    stop();
    intersection.disconnect();
    resizeObserver.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    scene.traverse((obj) => {
      const mesh = obj as InstanceType<ThreeModule["Mesh"]>;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        (mesh.material as InstanceType<ThreeModule["Material"]>).dispose();
      }
    });
    renderer.dispose();
    canvas.remove();
    world.free();
  }

  return teardown;
}
