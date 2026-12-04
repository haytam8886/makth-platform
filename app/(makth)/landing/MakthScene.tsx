"use client";

import { useEffect, useRef, useState } from "react";
import type * as THREE from "three";
import ScenePoster from "./ScenePoster";
import { createParticleFlow, sampleShape } from "./particle-flow";
import { transitionAt } from "./story-motion";

type SceneProps = { stage: 0 | 1 | 2 | 3; progress: number };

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
        renderer.toneMappingExposure = 1.17;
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
        let particleFlow: ReturnType<typeof createParticleFlow> | undefined;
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
          particleFlow?.dispose();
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
            clearcoat: 0.15,
            clearcoatRoughness: 0.5,
          });
          materials.add(m);
          return m;
        };
        const ivory = material("#f4f0e2");
        const paper = material("#fffdf3", 0, 0.6);
        const green = material("#275843", 0.1, 0.45);
        const greenLight = material("#9db99b", 0.03, 0.6);
        const greenInk = material("#173c32", 0.1, 0.4);
        const copper = material("#b48b59", 0.45, 0.4);
        const copperDark = material("#805f3e", 0.35, 0.45);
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

        // One scale, one surface, and a clear gap between the work order and each prop.
        const surface = -0.41;
        const baseTrim = box(5.2, 0.1, 3.15, 0.13, greenInk, root, 0, -0.55, 0);
        const baseTop = box(5.2, 0.12, 3.15, 0.13, ivory, root, 0, -0.47, 0);
        const shadowMaterial = new T.ShadowMaterial({ opacity: 0.13 });
        materials.add(shadowMaterial);
        const shadow = mesh(
          new T.PlaneGeometry(24, 24),
          shadowMaterial,
          root,
          0,
          -0.61,
          0,
        );
        shadow.rotation.x = -Math.PI / 2;
        shadow.castShadow = false;

        // The portrait work order stays upright and keeps its physical size throughout.
        const receipt = new T.Group();
        root.add(receipt);
        box(1.73, 2.23, 0.12, 0.055, greenLight, receipt);
        box(1.62, 2.13, 0.06, 0.028, paper, receipt, 0, 0, 0.08);
        box(0.48, 0.16, 0.16, 0.055, copper, receipt, 0, 1.08, 0.08);
        box(0.87, 0.1, 0.022, 0.01, green, receipt, -0.12, 0.72, 0.125);
        box(0.43, 0.055, 0.022, 0.01, greenLight, receipt, -0.34, 0.48, 0.125);
        for (let i = 0; i < 3; i++) {
          box(
            i === 2 ? 0.73 : 1.12,
            0.043,
            0.018,
            0.008,
            grey,
            receipt,
            i === 2 ? -0.19 : 0,
            0.17 - i * 0.2,
            0.126,
          );
        }
        const photos = new T.Group();
        receipt.add(photos);
        box(0.48, 0.33, 0.023, 0.011, greenLight, photos, -0.32, -0.61, 0.132);
        box(0.48, 0.33, 0.023, 0.011, green, photos, 0.27, -0.61, 0.132);
        box(0.21, 0.025, 0.018, 0.008, ivory, photos, -0.32, -0.61, 0.15);
        box(0.21, 0.025, 0.018, 0.008, ivory, photos, 0.27, -0.61, 0.15);
        const approval = new T.Group();
        receipt.add(approval);
        const seal = cylinder(0.23, 0.23, 0.055, green, approval);
        seal.rotation.x = Math.PI / 2;
        stroke(
          [
            [-0.105, 0, 0.045],
            [-0.025, -0.075, 0.045],
            [0.12, 0.09, 0.045],
          ],
          0.027,
          white,
          approval,
        );
        approval.position.set(0.45, -0.76, 0.19);

        const stageProps: THREE.Group[] = [];
        const prop = () => {
          const group = new T.Group();
          root.add(group);
          stageProps.push(group);
          return group;
        };

        // Room and bell share the same footing, bevels, and restrained brass details.
        const room = prop();
        const door = new T.Group();
        door.position.set(0.06, surface, -0.25);
        door.scale.setScalar(0.8);
        room.add(door);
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
            depth: 0.18,
            bevelEnabled: true,
            bevelSegments: 3,
            steps: 1,
            bevelSize: 0.035,
            bevelThickness: 0.035,
            curveSegments: 24,
          }),
          ivory,
          door,
        );
        box(1.2, 2.08, 0.14, 0.06, green, door, 0, 1.05, 0.06);
        box(0.46, 0.19, 0.03, 0.014, copper, door, 0, 1.65, 0.15);
        box(0.3, 0.055, 0.06, 0.022, copper, door, 0.31, 0.92, 0.16);
        const alert = cylinder(
          0.17,
          0.17,
          0.035,
          copper,
          door,
          -0.29,
          1.16,
          0.18,
        );
        alert.rotation.x = Math.PI / 2;
        stroke(
          [
            [-0.29, 1.23, 0.21],
            [-0.29, 1.14, 0.21],
          ],
          0.018,
          greenInk,
          door,
        );
        mesh(
          new T.SphereGeometry(0.02, 12, 8),
          greenInk,
          door,
          -0.29,
          1.08,
          0.21,
        );
        const bell = new T.Group();
        bell.position.set(-0.3, surface, 0.84);
        bell.scale.setScalar(0.63);
        room.add(bell);
        cylinder(0.52, 0.57, 0.1, copperDark, bell, 0, 0.05, 0);
        cylinder(0.5, 0.53, 0.06, copper, bell, 0, 0.12, 0);
        mesh(
          new T.SphereGeometry(0.46, 36, 20, 0, Math.PI * 2, 0, Math.PI / 2),
          copper,
          bell,
          0,
          0.16,
          0,
        );
        cylinder(0.055, 0.055, 0.12, copperDark, bell, 0, 0.65, 0);
        cylinder(0.11, 0.11, 0.055, copper, bell, 0, 0.72, 0);

        // Each stage occupies the same separate right-hand slot at a similar visual mass.
        const badgeCard = prop();
        box(1.36, 1.78, 0.14, 0.06, green, badgeCard, 0, surface + 0.9, 0);
        box(0.43, 0.14, 0.15, 0.055, copper, badgeCard, 0, surface + 1.8, 0.02);
        mesh(
          new T.SphereGeometry(0.19, 24, 16),
          ivory,
          badgeCard,
          0,
          surface + 1.2,
          0.1,
        );
        box(0.64, 0.24, 0.09, 0.04, ivory, badgeCard, 0, surface + 0.86, 0.11);
        box(
          0.64,
          0.047,
          0.02,
          0.009,
          greenLight,
          badgeCard,
          0,
          surface + 0.46,
          0.09,
        );
        box(
          0.4,
          0.04,
          0.02,
          0.009,
          greenLight,
          badgeCard,
          0,
          surface + 0.29,
          0.09,
        );
        stroke(
          [
            [-1.09, surface + 1.08, 0.18],
            [-0.77, surface + 1.08, 0.18],
          ],
          0.035,
          copper,
          badgeCard,
        );
        stroke(
          [
            [-0.89, surface + 1.2, 0.18],
            [-0.75, surface + 1.08, 0.18],
            [-0.89, surface + 0.96, 0.18],
          ],
          0.035,
          copper,
          badgeCard,
        );

        const photoCamera = prop();
        box(1.68, 1.13, 0.46, 0.12, green, photoCamera, 0, surface + 0.59, 0);
        box(
          0.6,
          0.17,
          0.34,
          0.07,
          greenInk,
          photoCamera,
          -0.2,
          surface + 1.2,
          0,
        );
        const lens = cylinder(
          0.34,
          0.37,
          0.14,
          copper,
          photoCamera,
          0,
          surface + 0.62,
          0.3,
        );
        lens.rotation.x = Math.PI / 2;
        const glass = cylinder(
          0.265,
          0.265,
          0.07,
          black,
          photoCamera,
          0,
          surface + 0.62,
          0.4,
        );
        glass.rotation.x = Math.PI / 2;
        const highlight = cylinder(
          0.17,
          0.17,
          0.013,
          greenInk,
          photoCamera,
          -0.035,
          surface + 0.65,
          0.444,
        );
        highlight.rotation.x = Math.PI / 2;
        box(
          0.23,
          0.115,
          0.025,
          0.011,
          ivory,
          photoCamera,
          0.52,
          surface + 0.94,
          0.245,
        );
        const wrench = new T.Group();
        wrench.position.set(-0.96, surface + 0.72, 0.1);
        wrench.rotation.z = -0.2;
        photoCamera.add(wrench);
        box(0.105, 0.7, 0.1, 0.045, copper, wrench);
        const jaw = mesh(
          new T.TorusGeometry(0.16, 0.055, 10, 22, Math.PI * 1.45),
          copper,
          wrench,
          0,
          0.45,
          0,
        );
        jaw.rotation.z = Math.PI * 0.78;
        mesh(
          new T.TorusGeometry(0.09, 0.04, 10, 22),
          copper,
          wrench,
          0,
          -0.39,
          0,
        );

        const review = prop();
        box(
          1.48,
          0.09,
          1.12,
          0.04,
          greenLight,
          review,
          0,
          surface + 0.045,
          0.12,
        );
        box(1.36, 0.035, 1.0, 0.016, paper, review, 0, surface + 0.105, 0.12);
        const stamp = new T.Group();
        review.add(stamp);
        cylinder(0.4, 0.44, 0.16, copper, stamp, 0, 0.08, 0);
        cylinder(0.4, 0.4, 0.035, copperDark, stamp, 0, -0.005, 0);
        cylinder(0.11, 0.14, 0.55, copper, stamp, 0, 0.43, 0);
        cylinder(0.28, 0.31, 0.32, green, stamp, 0, 0.79, 0);
        mesh(
          new T.SphereGeometry(0.28, 30, 18, 0, Math.PI * 2, 0, Math.PI / 2),
          green,
          stamp,
          0,
          0.95,
          0,
        );
        stroke(
          [
            [-0.12, 0.84, 0.295],
            [-0.025, 0.74, 0.31],
            [0.135, 0.91, 0.295],
          ],
          0.028,
          white,
          stamp,
        );

        // Fade independent copies: shared page/platform materials never change opacity.
        const fadeMaterials = (
          group: THREE.Group,
          excluded: THREE.Object3D[] = [],
        ) => {
          const copies = new Map<THREE.Material, THREE.Material>();
          group.traverse((object) => {
            if (!(object instanceof T.Mesh)) return;
            let parent = object.parent;
            while (parent && parent !== group) {
              if (excluded.includes(parent)) return;
              parent = parent.parent;
            }
            const clone = (original: THREE.Material) => {
              let copy = copies.get(original);
              if (!copy) {
                copy = original.clone();
                copy.transparent = true;
                materials.add(copy);
                copies.set(original, copy);
              }
              return copy;
            };
            object.material = Array.isArray(object.material)
              ? object.material.map(clone)
              : clone(object.material);
          });
          return [...copies.values()];
        };
        const stageMaterials = stageProps.map((group) => fadeMaterials(group));
        const receiptMaterials = fadeMaterials(receipt, [photos, approval]);
        const photoMaterials = fadeMaterials(photos);
        const sealMaterials = fadeMaterials(approval);
        const fade = (
          group: THREE.Group,
          owned: THREE.Material[],
          alpha: number,
        ) => {
          group.visible = alpha > 0.001;
          owned.forEach((mat) => {
            mat.opacity = alpha;
            mat.depthWrite = alpha > 0.995;
          });
          group.traverse((object) => {
            if (object instanceof T.Mesh) object.castShadow = alpha > 0.55;
          });
        };

        // Keep the assembled pose of every part; the scroll playhead pulls these
        // layers apart and brings them back, without accumulating transforms.
        const partsOf = (group: THREE.Group) => {
          const parts: {
            mesh: THREE.Mesh;
            position: THREE.Vector3;
            rotation: THREE.Euler;
          }[] = [];
          group.traverse((object) => {
            if (object instanceof T.Mesh)
              parts.push({
                mesh: object,
                position: object.position.clone(),
                rotation: object.rotation.clone(),
              });
          });
          return parts;
        };
        const receiptParts = partsOf(receipt);
        const propParts = stageProps.map(partsOf);
        const separate = (
          parts: ReturnType<typeof partsOf>,
          amount: number,
          kind: number,
        ) => {
          parts.forEach((part, index) => {
            let x = 0,
              y = 0,
              z = 0;
            if (kind === -1) {
              x = index === 0 ? -0.22 : 0.08;
              y = index === 2 ? 0.55 : index === 0 ? -0.06 : 0.1;
              z =
                index === 0
                  ? -0.15
                  : index === 1
                    ? 0.17
                    : 0.35 + (index % 3) * 0.06;
            } else if (kind === 2) {
              y = index === 1 ? 0.4 : index === 5 ? 0.18 : 0;
              z = [0, 0.06, 0.4, 0.72, 0.93, 0.24][index] ?? 0.25;
            } else {
              x = index === 0 ? -0.12 : index % 2 ? 0.08 : -0.08;
              y = index === 1 ? 0.4 : 0.06 + (index % 3) * 0.08;
              z = index === 0 ? -0.12 : 0.16 + (index % 4) * 0.14;
            }
            part.mesh.position.set(
              part.position.x + x * amount,
              part.position.y + y * amount,
              part.position.z + z * amount,
            );
            part.mesh.rotation.copy(part.rotation);
            part.mesh.rotation.y += amount * (index === 0 ? -0.045 : 0.025);
          });
        };

        // Capture each complete stage once. The same colored particles flow
        // between these real surfaces, then resolve into the next solid model.
        receipt.position.set(-1.05, 0.705, 0.48);
        receipt.rotation.set(0, 0.27, 0);
        stageProps.forEach((group, index) => {
          group.position.set(1.27, index === 2 ? -0.02 : 0, -0.07);
          group.rotation.set(0, 0.27, 0);
        });
        stamp.position.set(0, surface + 0.24, 0.12);
        const particleCount = window.matchMedia("(max-width: 700px)").matches
          ? 1100
          : 1600;
        const shapes = stageProps.map((group, index) => {
          photos.visible = index >= 2;
          approval.visible = index === 3;
          return sampleShape(T, [receipt, group], particleCount, index + 17);
        });
        particleFlow = createParticleFlow(T, root, shapes);

        scene.add(new T.HemisphereLight("#fffaf0", "#b8c7bc", 2.4));
        key = new T.DirectionalLight("#fff8e9", 3.1);
        key.position.set(-3, 8, 6);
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
        const fill = new T.DirectionalLight("#e4eee7", 1.3);
        fill.position.set(5, 3, -4);
        scene.add(fill);
        const rim = new T.DirectionalLight("#ffffff", 0.9);
        rim.position.set(-4, 2, -5);
        scene.add(rim);

        let portrait = false;
        const size = () => {
          const w = Math.max(1, element.clientWidth),
            h = Math.max(1, element.clientHeight);
          const aspect = w / h;
          portrait = window.matchMedia("(max-width: 900px)").matches;
          const height = Math.max(4.4, (portrait ? 5.2 : 6.2) / aspect);
          camera.left = (-height * aspect) / 2;
          camera.right = (height * aspect) / 2;
          camera.top = height / 2;
          camera.bottom = -height / 2;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h, false);
        };

        const pose = () => {
          const p = values.current.progress;
          const ease = (start: number, end: number) =>
            T.MathUtils.smootherstep(p, start, end);
          const phase = p - Math.floor(p);
          const split = Math.sin(phase * Math.PI) ** 2;
          const handoff = transitionAt(p);
          const solid = Math.max(handoff.outgoing, handoff.incoming);
          receipt.position.set(-1.05, 0.705 + split * 0.04, 0.48);
          receipt.rotation.set(0, 0.27 + 0.025 * Math.sin(p * Math.PI), 0);
          receipt.scale.setScalar(1);
          separate(receiptParts, split * 0.3, -1);
          fade(receipt, receiptMaterials, solid);
          baseTrim.position.y = -0.55 - split * 0.04;
          baseTop.position.y = -0.47 + split * 0.06;
          stageProps.forEach((group, index) => {
            const distance = p - index;
            const alpha =
              index === handoff.from
                ? handoff.outgoing
                : index === handoff.to
                  ? handoff.incoming
                  : 0;
            const exploded =
              T.MathUtils.smoothstep(Math.abs(distance), 0.025, 0.35) * 0.3;
            separate(propParts[index], exploded, index);
            group.position.set(
              1.27 + distance * 0.1,
              index === 2 ? -0.02 : 0,
              -0.07,
            );
            group.rotation.set(0, 0.27 - distance * 0.1, 0);
            group.scale.setScalar(1);
            fade(group, stageMaterials[index], alpha);
          });
          const press = ease(2.55, 2.86);
          const release = ease(2.88, 3);
          stamp.position.set(
            0,
            surface + 0.28 - 0.16 * press + 0.12 * release,
            0.12,
          );
          stamp.rotation.set(0, 0, 0);
          fade(photos, photoMaterials, ease(1.65, 2) * solid);
          fade(approval, sealMaterials, ease(2.65, 2.9) * solid);
          particleFlow?.update(p);

          // One composition beside the copy, with a fixed camera throughout.
          root.position.set(0, 0, 0);
          root.rotation.set(0, 0, 0);
          root.scale.setScalar(1);
          camera.position.set(5.8, 6.2, 12);
          camera.lookAt(0, 0.32, 0);
          element.dataset.renderedProgress = p.toFixed(4);
          element.dataset.separation = split.toFixed(4);
          element.dataset.particles = handoff.particles.toFixed(4);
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
          // A pending draw reads the latest playhead; replacing it on every
          // smoothed scroll frame could starve rendering until scrolling stops.
          if (raf) return;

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
        <ScenePoster stage={stage} progress={scrub} frozen={ready} />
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
