"use client";

import { useEffect, useRef, useState } from "react";
import type * as THREE from "three";

type SceneProps = { stage: 0 | 1 | 2 | 3; paused: boolean };

/** An immediate, local poster also serves browsers without WebGL2. */
function ScenePoster({ stage }: Pick<SceneProps, "stage">) {
  return (
    <svg
      viewBox="0 0 720 620"
      fill="none"
      aria-hidden="true"
      style={{ display: "block", width: "100%", height: "100%" }}
    >
      <defs>
        <linearGradient
          id="mk3d-ivory"
          x1="202"
          y1="220"
          x2="570"
          y2="492"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#fffdf5" />
          <stop offset="1" stopColor="#d8d5c7" />
        </linearGradient>
        <linearGradient
          id="mk3d-green"
          x1="270"
          y1="180"
          x2="522"
          y2="425"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#477967" />
          <stop offset="1" stopColor="#173e35" />
        </linearGradient>
        <linearGradient
          id="mk3d-copper"
          x1="420"
          y1="150"
          x2="495"
          y2="310"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#e5c199" />
          <stop offset=".5" stopColor="#b48354" />
          <stop offset="1" stopColor="#865a35" />
        </linearGradient>
        <radialGradient id="mk3d-shadow">
          <stop stopColor="#183e35" stopOpacity=".22" />
          <stop offset="1" stopColor="#183e35" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="366" cy="498" rx="300" ry="92" fill="url(#mk3d-shadow)" />
      <path
        d="M89 385Q84 373 103 365L344 268Q361 261 379 269L619 365Q637 374 627 386V412Q627 422 610 430L381 524Q361 532 342 524L108 432Q89 424 89 411Z"
        fill="#c4c5b6"
      />
      <path
        d="m108 360 235-96q18-7 36 0l232 94q32 13 0 26l-232 95q-18 7-36 0l-235-94q-32-13 0-25Z"
        fill="url(#mk3d-ivory)"
      />
      <path
        d="m168 344 0-171q0-27 24-38l52-23q27-12 27 17v178l-20 10V143q0-8-9-4l-43 20q-8 4-8 13v162Z"
        fill="#e5e0d0"
      />
      <path d="m197 329 0-154q0-10 8-14l35-16q8-4 8 6v158Z" fill="#234f42" />
      <path d="m213 183 21-10v17l-21 10Z" fill="#bb936b" />
      <path d="m230 253 12-6v6l-12 6Z" fill="#d6b083" />
      <path
        d="m282 255 115-45q12-5 25 0l118 46v106q0 10-11 15l-108 45q-12 5-24 0l-115-45Z"
        fill="url(#mk3d-green)"
      />
      <path
        d="m281 255 116-47q13-5 25 0l114 46q15 6 0 13l-115 47q-13 5-26 0l-114-46q-14-6 0-13Z"
        fill="#e9e7dc"
      />
      <path
        d="m302 257 99-39q9-4 17 0l39 16q7 3 0 7l-97 39q-8 3-15 0l-43-17q-7-3 0-6Z"
        fill="#f9f8ef"
      />
      <path d="m423 339 101-41v13l-101 42Z" fill="#102b25" />
      <circle cx="489" cy="281" r="7" fill="#b8d6bb" />
      <path
        d="m371 376 105-44 107 44q11 5 0 10l-106 45q-10 4-20 0l-87-35q-21-9 1-20Z"
        fill="#d8d4c4"
      />
      <path
        d="m367 367 105-44 108 44q11 5 0 10l-105 45q-10 4-20 0l-87-35q-21-9-1-20Z"
        fill="#fffdf4"
      />
      <path d="m407 365 56-23 17 7-56 24Z" fill="#467b60" />
      <path
        d="m426 384 55-23m-38 31 42-18"
        stroke="#d1d4c5"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <g transform={`translate(0 ${stage === 3 ? 30 : 0})`}>
        <ellipse cx="478" cy="244" rx="44" ry="18" fill="#855a37" />
        <path
          d="M434 232v13c0 10 20 18 44 18s44-8 44-18v-13Z"
          fill="url(#mk3d-copper)"
        />
        <ellipse cx="478" cy="231" rx="44" ry="18" fill="#d6b086" />
        <path d="M467 180v50c0 8 22 8 22 0v-50Z" fill="url(#mk3d-copper)" />
        <path
          d="M444 168c0-24 68-24 68 0v15c0 25-68 25-68 0Z"
          fill="url(#mk3d-green)"
        />
        <ellipse cx="478" cy="168" rx="34" ry="14" fill="#4e7d68" />
      </g>
      <ellipse cx="226" cy="400" rx="41" ry="17" fill="#96704b" />
      <path d="M189 393c0-52 74-52 74 0Z" fill="url(#mk3d-copper)" />
      <ellipse cx="226" cy="362" rx="9" ry="5" fill="#d9b58b" />
      <path
        d="M226 360v-10"
        stroke="#b98e60"
        strokeWidth="5"
        strokeLinecap="round"
      />
      {stage === 3 && (
        <g>
          <circle cx="574" cy="265" r="35" fill="#397454" />
          <path
            d="m557 265 12 12 23-26"
            stroke="#fffdf2"
            strokeWidth="8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}
    </svg>
  );
}

export default function MakthScene({ stage, paused }: SceneProps) {
  const host = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const values = useRef({ stage, paused });
  const controls = useRef<{ wake: () => void } | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    values.current = { stage, paused };
    controls.current?.wake();
  }, [stage, paused]);

  useEffect(() => {
    const element = host.current;
    const mount = canvasHost.current;
    if (!element || !mount) return;
    let disposed = false;
    let initialized = false;
    let visible = false;
    let raf = 0;
    let resize: ResizeObserver | undefined;
    let destroy: (() => void) | undefined;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");

    async function initialize() {
      if (initialized || disposed) return;
      initialized = true;
      try {
        const [T, { RoundedBoxGeometry }] = await Promise.all([
          import("three"),
          import("three/examples/jsm/geometries/RoundedBoxGeometry.js"),
        ]);
        if (disposed) return;

        const renderer = new T.WebGLRenderer({
          alpha: true,
          antialias: true,
          powerPreference: "low-power",
        });
        renderer.setClearColor(0x000000, 0);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
        renderer.outputColorSpace = T.SRGBColorSpace;
        renderer.toneMapping = T.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.25;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = T.PCFSoftShadowMap;
        renderer.domElement.style.cssText =
          "display:block;width:100%;height:100%;";
        renderer.domElement.setAttribute("aria-hidden", "true");
        mount.appendChild(renderer.domElement);

        const scene = new T.Scene();
        const camera = new T.OrthographicCamera(-4, 4, 3.4, -3.4, 0.1, 40);
        camera.position.set(6.2, 6.2, 12);
        camera.lookAt(0, 0.25, 0);
        const geometries = new Set<THREE.BufferGeometry>();
        const materials = new Set<THREE.Material>();
        let key: THREE.DirectionalLight | undefined;
        let contextLost: ((event: Event) => void) | undefined;
        let contextRestored: (() => void) | undefined;
        let contextAvailable = true;
        let shaderFailed = false;
        let revealed = false;
        let destroyed = false;
        renderer.debug.checkShaderErrors = true;
        renderer.debug.onShaderError = () => {
          if (shaderFailed || disposed || destroyed) return;
          shaderFailed = true;
          cancelAnimationFrame(raf);
          raf = 0;
          revealed = false;
          setReady(false);
        };
        destroy = () => {
          if (destroyed) return;
          destroyed = true;
          renderer.debug.onShaderError = null;
          if (contextLost)
            renderer.domElement.removeEventListener(
              "webglcontextlost",
              contextLost,
            );
          if (contextRestored)
            renderer.domElement.removeEventListener(
              "webglcontextrestored",
              contextRestored,
            );
          key?.shadow.dispose();
          geometries.forEach((g) => g.dispose());
          materials.forEach((m) => m.dispose());
          renderer.renderLists.dispose();
          renderer.dispose();
          renderer.forceContextLoss();
          renderer.domElement.remove();
          scene.clear();
        };
        const trackGeometry = <G extends THREE.BufferGeometry>(g: G) => {
          geometries.add(g);
          return g;
        };
        const material = (
          color: string,
          metalness = 0.05,
          roughness = 0.42,
        ) => {
          const m = new T.MeshPhysicalMaterial({
            color,
            metalness,
            roughness,
            clearcoat: 0.28,
            clearcoatRoughness: 0.38,
          });
          materials.add(m);
          return m;
        };
        const ivory = material("#f4f0e2");
        const paper = material("#fffdf3", 0, 0.6);
        const green = material("#275843", 0.12, 0.34);
        const greenLight = material("#9db99b", 0.03, 0.6);
        const greenInk = material("#173c32", 0.1, 0.4);
        const copper = material("#bf9365", 0.65, 0.27);
        const copperDark = material("#835f3e", 0.42, 0.35);
        const grey = material("#d6dace", 0, 0.7);
        const black = material("#102a24", 0.1, 0.5);
        const white = material("#fffef6", 0, 0.45);
        const root = new T.Group();
        scene.add(root);

        function mesh(
          geometry: THREE.BufferGeometry,
          mat: THREE.Material,
          parent: THREE.Object3D,
          x = 0,
          y = 0,
          z = 0,
        ) {
          const object = new T.Mesh(trackGeometry(geometry), mat);
          object.position.set(x, y, z);
          object.castShadow = true;
          object.receiveShadow = true;
          parent.add(object);
          return object;
        }
        function box(
          w: number,
          h: number,
          d: number,
          radius: number,
          mat: THREE.Material,
          parent: THREE.Object3D,
          x = 0,
          y = 0,
          z = 0,
        ) {
          return mesh(
            new RoundedBoxGeometry(w, h, d, 3, radius),
            mat,
            parent,
            x,
            y,
            z,
          );
        }
        function cylinder(
          top: number,
          bottom: number,
          h: number,
          mat: THREE.Material,
          parent: THREE.Object3D,
          x = 0,
          y = 0,
          z = 0,
        ) {
          return mesh(
            new T.CylinderGeometry(top, bottom, h, 48),
            mat,
            parent,
            x,
            y,
            z,
          );
        }
        function stroke(
          points: number[][],
          radius: number,
          mat: THREE.Material,
          parent: THREE.Object3D,
        ) {
          for (let i = 1; i < points.length; i++) {
            const a = new T.Vector3(
              ...(points[i - 1] as [number, number, number]),
            );
            const b = new T.Vector3(...(points[i] as [number, number, number]));
            const line = mesh(
              new T.CylinderGeometry(radius, radius, a.distanceTo(b), 16),
              mat,
              parent,
            );
            line.position.copy(a).add(b).multiplyScalar(0.5);
            line.quaternion.setFromUnitVectors(
              new T.Vector3(0, 1, 0),
              b.sub(a).normalize(),
            );
            mesh(
              new T.SphereGeometry(radius, 12, 8),
              mat,
              parent,
              ...(points[i] as [number, number, number]),
            );
          }
          mesh(
            new T.SphereGeometry(radius, 12, 8),
            mat,
            parent,
            ...(points[0] as [number, number, number]),
          );
        }

        // The studio pedestal has a narrow green reveal and soft rounded edges.
        const plinthBase = box(
          5.65,
          0.22,
          4.25,
          0.18,
          greenInk,
          root,
          0,
          -0.65,
          0,
        );
        const plinthTop = box(5.65, 0.21, 4.25, 0.18, ivory, root, 0, -0.51, 0);
        const shadowMaterial = new T.ShadowMaterial({ opacity: 0.16 });
        materials.add(shadowMaterial);
        const shadow = mesh(
          new T.PlaneGeometry(30, 30),
          shadowMaterial,
          root,
          0,
          -0.79,
          0,
        );
        shadow.rotation.x = -Math.PI / 2;
        shadow.castShadow = false;

        // A room doorway echoes the existing Makth arch symbol.
        const door = new T.Group();
        door.position.set(-1.65, -0.39, -0.8);
        root.add(door);
        const arch = new T.Shape();
        arch.moveTo(-0.83, 0);
        arch.lineTo(-0.83, 1.75);
        arch.absarc(0, 1.75, 0.83, Math.PI, 0, true);
        arch.lineTo(0.83, 0);
        arch.closePath();
        const opening = new T.Path();
        opening.moveTo(-0.62, 0);
        opening.lineTo(0.62, 0);
        opening.lineTo(0.62, 1.73);
        opening.absarc(0, 1.73, 0.62, 0, Math.PI, false);
        opening.lineTo(-0.62, 0);
        arch.holes.push(opening);
        mesh(
          new T.ExtrudeGeometry(arch, {
            depth: 0.25,
            bevelEnabled: true,
            bevelSegments: 3,
            steps: 1,
            bevelSize: 0.04,
            bevelThickness: 0.04,
            curveSegments: 24,
          }),
          ivory,
          door,
        );
        box(1.2, 2.08, 0.17, 0.12, green, door, 0, 1.05, 0.08);
        box(0.54, 0.24, 0.045, 0.04, copper, door, 0, 1.65, 0.19);
        box(0.32, 0.055, 0.07, 0.02, copper, door, 0.38, 0.92, 0.2);
        box(0.05, 0.17, 0.06, 0.02, copper, door, 0.27, 0.87, 0.2);

        // A rounded desktop printer turns the request into a tangible paper card.
        const printer = new T.Group();
        printer.position.set(0.62, 0.28, -0.15);
        root.add(printer);
        box(2.48, 1.38, 1.7, 0.19, green, printer);
        box(2.5, 0.23, 1.73, 0.12, ivory, printer, 0, 0.71, 0);
        box(1.62, 0.04, 0.79, 0.015, paper, printer, -0.2, 0.85, -0.04);
        box(1.9, 0.12, 0.035, 0.045, black, printer, 0, -0.07, 0.86);
        box(1.92, 0.055, 0.08, 0.025, copperDark, printer, 0, -0.17, 0.9);
        cylinder(0.07, 0.07, 0.025, greenLight, printer, 0.88, 0.85, 0.36);
        box(0.2, 0.045, 0.06, 0.02, copper, printer, 0.87, 0.84, 0.07);
        box(0.54, 0.11, 0.03, 0.035, greenLight, printer, -0.6, 0.34, 0.86);

        const receipt = new T.Group();
        receipt.position.set(0.62, 0.1, 1.12);
        root.add(receipt);
        box(1.85, 0.055, 1.83, 0.045, paper, receipt);
        box(0.81, 0.016, 0.13, 0.016, green, receipt, 0.31, 0.039, -0.51);
        box(0.4, 0.018, 0.09, 0.015, greenLight, receipt, -0.46, 0.039, -0.51);
        for (let i = 0; i < 3; i++) {
          box(
            i === 2 ? 0.77 : 1.16,
            0.016,
            0.052,
            0.014,
            grey,
            receipt,
            i === 2 ? 0.2 : 0,
            0.039,
            -0.17 + i * 0.2,
          );
        }
        const receiptSeal = cylinder(
          0.2,
          0.2,
          0.018,
          greenLight,
          receipt,
          0.45,
          0.045,
          0.58,
        );
        receiptSeal.scale.setScalar(0.001);

        // The approval stamp lands on the paper only when the visitor chooses review.
        const stamp = new T.Group();
        stamp.position.set(0.9, 2.1, 1.08);
        root.add(stamp);
        cylinder(0.43, 0.46, 0.18, copper, stamp, 0, 0.09, 0);
        cylinder(0.43, 0.43, 0.045, copperDark, stamp, 0, -0.012, 0);
        cylinder(0.105, 0.14, 0.49, copper, stamp, 0, 0.41, 0);
        cylinder(0.3, 0.33, 0.32, green, stamp, 0, 0.78, 0);
        mesh(
          new T.SphereGeometry(0.3, 32, 20, 0, Math.PI * 2, 0, Math.PI / 2),
          green,
          stamp,
          0,
          0.94,
          0,
        );

        const bell = new T.Group();
        bell.position.set(-1.7, -0.35, 1.05);
        root.add(bell);
        cylinder(0.55, 0.61, 0.12, copperDark, bell, 0, 0.06, 0);
        cylinder(0.52, 0.55, 0.08, copper, bell, 0, 0.14, 0);
        const dome = mesh(
          new T.SphereGeometry(0.48, 40, 24, 0, Math.PI * 2, 0, Math.PI / 2),
          copper,
          bell,
          0,
          0.19,
          0,
        );
        dome.scale.y = 0.87;
        cylinder(0.06, 0.06, 0.12, copperDark, bell, 0, 0.65, 0);
        cylinder(0.12, 0.12, 0.06, copper, bell, 0, 0.74, 0);

        // An oversized tool and approval puck make the action readable without 3D text.
        const tool = new T.Group();
        tool.position.set(2.15, 1.14, -0.45);
        tool.rotation.z = -0.35;
        root.add(tool);
        box(0.19, 1.0, 0.14, 0.08, copper, tool);
        const jaw = mesh(
          new T.TorusGeometry(0.25, 0.095, 12, 28, Math.PI * 1.45),
          copper,
          tool,
          0,
          0.64,
          0,
        );
        jaw.rotation.z = Math.PI * 0.78;
        const toolRing = mesh(
          new T.TorusGeometry(0.145, 0.064, 12, 28),
          copper,
          tool,
          0,
          -0.57,
          0,
        );
        toolRing.castShadow = true;

        const approval = new T.Group();
        approval.position.set(2.1, 1.64, 0.9);
        root.add(approval);
        const badge = cylinder(0.43, 0.43, 0.14, green, approval);
        badge.rotation.x = Math.PI / 2;
        stroke(
          [
            [-0.19, 0.01, 0.09],
            [-0.045, -0.13, 0.09],
            [0.22, 0.16, 0.09],
          ],
          0.05,
          white,
          approval,
        );
        approval.scale.setScalar(0.001);

        scene.add(new T.HemisphereLight("#fff9e9", "#b1c3b2", 2.6));
        key = new T.DirectionalLight("#fff5df", 4.2);
        key.position.set(-3, 8, 5);
        key.castShadow = true;
        key.shadow.mapSize.set(1024, 1024);
        key.shadow.camera.left = -6;
        key.shadow.camera.right = 6;
        key.shadow.camera.top = 7;
        key.shadow.camera.bottom = -5;
        key.shadow.normalBias = 0.04;
        key.shadow.bias = -0.0003;
        key.shadow.radius = 4;
        scene.add(key);
        const fill = new T.DirectionalLight("#d7e8df", 2);
        fill.position.set(5, 3, -4);
        scene.add(fill);
        const rim = new T.DirectionalLight("#ffffff", 1.7);
        rim.position.set(-4, 2, -5);
        scene.add(rim);

        let previous = 0;
        let elapsed = 0;
        let progress: number = values.current.stage;
        let lastStage = values.current.stage;
        let stageAge = 0;
        let wide = 0;
        const size = () => {
          const w = Math.max(1, element.clientWidth),
            h = Math.max(1, element.clientHeight);
          const aspect = w / h,
            height = Math.max(5.9, 6.85 / aspect);
          wide = T.MathUtils.clamp((aspect - 1.55) / 1.25, 0, 1);
          plinthBase.scale.x = plinthTop.scale.x = 1 + wide;
          door.position.x = -1.65 - wide * 2.5;
          bell.position.x = -1.7 - wide * 1.05;
          printer.position.x = receipt.position.x = 0.62 - wide * 0.4;
          tool.position.x = 2.15 + wide * 1.8;
          approval.position.x = 2.1 + wide * 2.4;
          camera.left = (-height * aspect) / 2;
          camera.right = (height * aspect) / 2;
          camera.top = height / 2;
          camera.bottom = -height / 2;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h, false);
        };
        const pose = (time: number, instant: boolean, dt: number) => {
          const target = values.current.stage;
          if (target !== lastStage) {
            lastStage = target;
            stageAge = 0;
          }
          if (instant) stageAge = 2;
          else stageAge += dt;
          progress = instant
            ? target
            : T.MathUtils.lerp(progress, target, 1 - Math.exp(-dt * 8));
          const approved = T.MathUtils.smoothstep(progress, 2, 3);
          const dispatch = T.MathUtils.smoothstep(progress, 0, 1);
          const working = target === 2 ? 1 : 0;
          receipt.position.z = 1.01 + dispatch * 0.18;
          const press = T.MathUtils.smoothstep(stageAge, 0, 0.52);
          const release = T.MathUtils.smoothstep(stageAge, 0.72, 1.32);
          stamp.position.y =
            target === 3
              ? instant
                ? 1.55
                : T.MathUtils.lerp(2, 0.16, press) + release * 1.39
              : 2 + (instant ? 0 : Math.sin(time * 1.45) * 0.045);
          stamp.position.x = T.MathUtils.lerp(
            1.35 + wide * 1.4,
            receipt.position.x + 0.26,
            approved,
          );
          stamp.position.z = T.MathUtils.lerp(0.95, 1.43, approved);
          tool.rotation.z =
            -0.35 + (instant ? 0 : Math.sin(time * 2.2) * 0.13 * working);
          tool.position.y =
            1.14 + (instant ? 0 : Math.sin(time * 1.25) * 0.035);
          const badgeScale = Math.max(
            0.001,
            T.MathUtils.smoothstep(approved, 0.56, 0.97),
          );
          approval.scale.setScalar(badgeScale);
          receiptSeal.scale.setScalar(
            Math.max(0.001, T.MathUtils.smoothstep(approved, 0.83, 1)),
          );
          approval.position.y =
            1.64 + (instant ? 0 : Math.sin(time * 1.6) * 0.045 * badgeScale);
        };
        const frame = (time = performance.now()) => {
          raf = 0;
          if (
            disposed ||
            destroyed ||
            shaderFailed ||
            !visible ||
            document.hidden ||
            !contextAvailable ||
            renderer.getContext().isContextLost()
          ) {
            previous = 0;
            return;
          }
          const still = media.matches || values.current.paused;
          const dt = previous
            ? Math.min((time - previous) / 1000, 0.05)
            : 0.016;
          previous = time;
          if (!still) elapsed += dt;
          if (
            !values.current.paused ||
            media.matches ||
            values.current.stage !== lastStage ||
            !revealed
          )
            pose(elapsed, still, dt);
          renderer.render(scene, camera);
          if (
            shaderFailed ||
            !contextAvailable ||
            renderer.getContext().isContextLost()
          ) {
            revealed = false;
            setReady(false);
            return;
          }
          if (!revealed) {
            revealed = true;
            setReady(true);
          }
          if (!still) raf = requestAnimationFrame(frame);
        };
        const wake = () => {
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
          previous = 0;
          if (
            !disposed &&
            !destroyed &&
            !shaderFailed &&
            contextAvailable &&
            visible &&
            !document.hidden
          )
            frame();
        };
        contextLost = (event: Event) => {
          event.preventDefault();
          contextAvailable = false;
          cancelAnimationFrame(raf);
          raf = 0;
          revealed = false;
          setReady(false);
        };
        contextRestored = () => {
          if (disposed || destroyed) return;
          contextAvailable = true;
          wake();
        };
        renderer.domElement.addEventListener("webglcontextlost", contextLost);
        renderer.domElement.addEventListener(
          "webglcontextrestored",
          contextRestored,
        );
        resize = new ResizeObserver(() => {
          size();
          wake();
        });
        resize.observe(element);
        controls.current = { wake };
        size();
        wake();
      } catch {
        // The fully rendered SVG poster remains in place when WebGL is unavailable.
        cancelAnimationFrame(raf);
        raf = 0;
        controls.current = null;
        resize?.disconnect();
        resize = undefined;
        destroy?.();
        if (!disposed) setReady(false);
      }
    }

    const updateVisibility = () => controls.current?.wake();
    const intersection = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? false;
        if (visible) void initialize();
        controls.current?.wake();
      },
      { rootMargin: "0px", threshold: 0.01 },
    );
    intersection.observe(element);
    document.addEventListener("visibilitychange", updateVisibility);
    media.addEventListener("change", updateVisibility);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      intersection.disconnect();
      resize?.disconnect();
      document.removeEventListener("visibilitychange", updateVisibility);
      media.removeEventListener("change", updateVisibility);
      controls.current = null;
      destroy?.();
    };
  }, []);

  return (
    <div
      ref={host}
      className="mk3d-scene"
      aria-hidden="true"
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        minHeight: 280,
      }}
    >
      <div
        className="mk3d-poster"
        style={{
          position: "absolute",
          inset: 0,
          opacity: ready ? 0 : 1,
          transition: "opacity 180ms ease",
          pointerEvents: "none",
        }}
      >
        <ScenePoster stage={stage} />
      </div>
      <div
        ref={canvasHost}
        className="mk3d-canvas"
        style={{
          position: "absolute",
          inset: 0,
          opacity: ready ? 1 : 0,
          transition: "opacity 180ms ease",
          pointerEvents: "none",
        }}
      />
    </div>
  );
}
