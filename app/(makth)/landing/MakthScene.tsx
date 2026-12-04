"use client";

import { useEffect, useRef, useState } from "react";
import type * as THREE from "three";

type SceneProps = { stage: 0 | 1 | 2 | 3; progress: number };

/** An immediate, local poster also serves browsers without WebGL2. */
function ScenePoster({ stage }: Pick<SceneProps, "stage">) {
  return (
    <svg
      viewBox="0 0 720 620"
      fill="none"
      aria-hidden="true"
      style={{ display: "block", width: "100%", height: "100%" }}
    >
      <ellipse cx="360" cy="483" rx="215" ry="22" fill="#234b3914" />
      <g
        stroke="#245441"
        strokeWidth="10"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {stage === 0 && (
          <>
            <path d="M178 455V229a77 77 0 0 1 154 0v226Z" fill="#416e57" />
            <path d="M277 329h29" stroke="#ddb687" />
          </>
        )}
        <g
          transform={
            stage === 0
              ? "translate(85 22) rotate(8 355 320)"
              : stage === 2
                ? "translate(-72 8) rotate(-8 355 320)"
                : "rotate(-5 355 320)"
          }
        >
          <rect
            x="238"
            y="167"
            width="240"
            height="305"
            rx="22"
            fill="#fffaf0"
          />
          <path d="M273 233h102m-102 44h152m-152 40h124" stroke="#aab8a7" />
        </g>
        {stage === 1 && (
          <g>
            <rect
              x="383"
              y="281"
              width="151"
              height="165"
              rx="19"
              fill="#d8e5d5"
            />
            <circle cx="458" cy="335" r="22" fill="#48765c" />
            <path d="M415 410q43-92 86 0Z" fill="#48765c" />
          </g>
        )}
        {stage === 2 && (
          <g>
            <rect
              x="330"
              y="308"
              width="176"
              height="112"
              rx="19"
              fill="#45725b"
            />
            <path d="m362 307 14-23h51l15 23" fill="#bd945e" />
            <circle cx="422" cy="364" r="30" fill="#eef0df" />
          </g>
        )}
        {stage === 3 && (
          <g>
            <circle cx="423" cy="380" r="57" fill="#417151" />
            <path d="m397 378 18 18 34-38" stroke="#fffaf0" />
          </g>
        )}
      </g>
    </svg>
  );
}

export default function MakthScene({ stage, progress }: SceneProps) {
  const scrub = Math.min(3, Math.max(0, progress));
  const host = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const values = useRef({ progress: scrub });
  const controls = useRef<{ wake: () => void } | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    values.current = { progress: scrub };
    controls.current?.wake();
  }, [scrub]);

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
        const T = await import("./scene-engine");
        const { RoundedBoxGeometry } = T;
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
        box(5.65, 0.22, 4.25, 0.18, greenInk, root, 0, -0.65, 0);
        box(5.65, 0.21, 4.25, 0.18, ivory, root, 0, -0.51, 0);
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

        // The scroll timeline lowers the stamp onto the work order, then lifts it.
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

        // A technician badge receives the same work order that the camera documents.
        const badgeCard = new T.Group();
        root.add(badgeCard);
        box(1.4, 1.67, 0.14, 0.09, green, badgeCard);
        box(0.5, 0.13, 0.18, 0.04, copper, badgeCard, 0, 0.83, 0);
        mesh(
          new T.SphereGeometry(0.2, 24, 16),
          ivory,
          badgeCard,
          0,
          0.22,
          0.09,
        );
        box(0.7, 0.27, 0.13, 0.1, ivory, badgeCard, 0, -0.12, 0.09);
        box(0.74, 0.05, 0.06, 0.02, greenLight, badgeCard, 0, -0.5, 0.11);
        const photoCamera = new T.Group();
        root.add(photoCamera);
        box(1.7, 1.02, 0.58, 0.12, green, photoCamera);
        box(0.65, 0.19, 0.42, 0.06, greenInk, photoCamera, -0.18, 0.56, 0);
        const lens = cylinder(
          0.35,
          0.38,
          0.17,
          copper,
          photoCamera,
          0,
          0,
          0.34,
        );
        lens.rotation.x = Math.PI / 2;
        const glass = cylinder(
          0.26,
          0.26,
          0.08,
          black,
          photoCamera,
          0,
          0,
          0.45,
        );
        glass.rotation.x = Math.PI / 2;
        box(0.23, 0.13, 0.08, 0.02, ivory, photoCamera, 0.55, 0.27, 0.29);

        let portrait = false;
        const size = () => {
          const w = Math.max(1, element.clientWidth),
            h = Math.max(1, element.clientHeight);
          const aspect = w / h,
            height = Math.max(5.5, 6.65 / aspect);
          portrait = aspect < 1;
          // Fit the complete scene at phone width and leave the lower viewport for copy.
          const lift = portrait ? height * 0.14 : 0;
          camera.left = (-height * aspect) / 2;
          camera.right = (height * aspect) / 2;
          camera.top = height / 2 - lift;
          camera.bottom = -height / 2 - lift;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h, false);
        };
        const pose = () => {
          const p = values.current.progress;
          const ease = (start: number, end: number) =>
            T.MathUtils.smootherstep(p, start, end);
          const weight = (station: number) =>
            1 - T.MathUtils.smoothstep(Math.abs(p - station), 0.08, 0.92);
          const place = (
            object: THREE.Group,
            station: number,
            x: number,
            y: number,
            z: number,
            scale: number,
          ) => {
            const w = weight(station);
            object.visible = w > 0.001;
            object.scale.setScalar(Math.max(0.001, w) * scale);
            object.position.set(x + (p - station) * 1.6, y + (1 - w) * 0.55, z);
            object.rotation.y = (station - p) * 0.65;
          };
          place(door, 0, -1.06, -0.39, -0.45, 1.18);
          place(bell, 0, -0.75, -0.38, 1.05, 0.82);
          place(badgeCard, 1, 1.15, 0.68, 0.12, 1.36);
          place(photoCamera, 2, 1.05, 0.57, 0.38, 1.38);
          place(tool, 2, -1.16, 0.85, -0.6, 0.95);
          tool.rotation.z = -0.55 + 0.55 * weight(2);

          const closed = ease(2.05, 2.78);
          receipt.position.set(
            0.75 - 1.65 * ease(0, 1) + closed * 0.65,
            0.69 - 0.95 * closed,
            0.52,
          );
          receipt.rotation.x = 1.12 * (1 - closed);
          receipt.rotation.y = -0.22 + 0.18 * Math.sin(p * Math.PI);
          receipt.scale.setScalar(1.36);

          const arrival = ease(2.18, 2.56);
          const contact = ease(2.58, 2.87);
          const release = ease(2.9, 3);
          stamp.visible = arrival > 0.001;
          stamp.scale.setScalar(Math.max(0.001, arrival) * 1.16);
          stamp.position.set(
            receipt.position.x + 0.58,
            1.45 - 1.63 * contact + 0.91 * release,
            1.29,
          );
          stamp.rotation.y = (1 - arrival) * -0.5;
          const approved = ease(2.88, 3);
          approval.visible = approved > 0.001;
          approval.position.set(1.23, 1.12 + (1 - approved) * 0.4, 0.5);
          approval.rotation.y = (1 - approved) * -0.7;
          approval.scale.setScalar(Math.max(0.001, approved) * 1.45);
          receiptSeal.scale.setScalar(Math.max(0.001, ease(2.86, 2.93)));

          // No elapsed time or easing loop: reversing scroll restores the identical pose.
          root.position.x = portrait ? 0 : -0.65;
          root.scale.setScalar(portrait ? 1 : 0.94);
          root.rotation.y = -0.09 + 0.09 * Math.sin(p * Math.PI);
          camera.position.set(
            6.2 - 0.9 * (p / 3),
            6.2 - 0.24 * Math.sin((p / 3) * Math.PI),
            12,
          );
          camera.lookAt(0, 0.25, 0);
          element.dataset.renderedProgress = p.toFixed(4);
        };
        const frame = () => {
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
            return;
          }
          pose();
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
        };
        const wake = () => {
          if (raf) cancelAnimationFrame(raf);
          raf = 0;

          if (
            !disposed &&
            !destroyed &&
            !shaderFailed &&
            contextAvailable &&
            visible &&
            !document.hidden
          )
            raf = requestAnimationFrame(frame);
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
      data-stage={stage}
      data-progress={scrub.toFixed(4)}
      data-ready={ready}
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
        {([0, 1, 2, 3] as const).map((index) => {
          const distance = scrub - index;
          return (
            <div
              key={index}
              style={{
                position: "absolute",
                inset: 0,
                opacity: Math.max(0, 1 - Math.abs(distance)),
                transform: "translateX(" + distance * 12 + "%)",
              }}
            >
              <ScenePoster stage={index} />
            </div>
          );
        })}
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
