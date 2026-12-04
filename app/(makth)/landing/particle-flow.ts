import type * as THREE from "three";
import { transitionAt } from "./story-motion";

type Engine = typeof import("./scene-engine");
type Sample = {
  position: [number, number, number];
  color: [number, number, number];
};

/** Sample the actual model surfaces, so the same dots can form the next model. */
export function sampleShape(
  T: Engine,
  objects: THREE.Object3D[],
  count: number,
  seed: number,
): Sample[] {
  const triangles: {
    a: THREE.Vector3;
    b: THREE.Vector3;
    c: THREE.Vector3;
    area: number;
    color: THREE.Color;
  }[] = [];
  let total = 0;
  const random = (n: number) => {
    const value = Math.sin(n * 12.9898 + seed * 78.233) * 43758.5453;
    return value - Math.floor(value);
  };
  for (const root of objects) {
    root.updateWorldMatrix(true, true);
    root.traverseVisible((object) => {
      if (!(object instanceof T.Mesh)) return;
      const geometry = object.geometry;
      const position = geometry.getAttribute("position");
      const indices = geometry.getIndex();
      const length = indices?.count ?? position.count;
      const mat = (
        Array.isArray(object.material) ? object.material[0] : object.material
      ) as THREE.MeshPhysicalMaterial;
      if (!mat.color) return;
      for (let i = 0; i < length; i += 3) {
        const vertex = (offset: number) =>
          new T.Vector3()
            .fromBufferAttribute(
              position,
              indices ? indices.getX(offset) : offset,
            )
            .applyMatrix4(object.matrixWorld);
        const a = vertex(i),
          b = vertex(i + 1),
          c = vertex(i + 2);
        const area = b.clone().sub(a).cross(c.clone().sub(a)).length() * 0.5;
        if (area < 1e-9) continue;
        total += area;
        const color = mat.color.clone();
        if (color.r + color.g + color.b > 2) color.set("#91b09c");
        triangles.push({ a, b, c, area: total, color });
      }
    });
  }
  if (!triangles.length) throw new Error("Particle shape has no surface");
  const samples: Sample[] = [];
  for (let i = 0; i < count; i++) {
    const target = random(i * 3 + 1) * total;
    let lo = 0,
      hi = triangles.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (triangles[mid].area < target) lo = mid + 1;
      else hi = mid;
    }
    const triangle = triangles[lo];
    const u = Math.sqrt(random(i * 3 + 2)),
      v = random(i * 3 + 3);
    const point = triangle.a
      .clone()
      .multiplyScalar(1 - u)
      .addScaledVector(triangle.b, u * (1 - v))
      .addScaledVector(triangle.c, u * v);
    samples.push({
      position: [point.x, point.y, point.z],
      color: [triangle.color.r, triangle.color.g, triangle.color.b],
    });
  }
  // Spatial correspondence keeps the flow readable rather than turning into random static.
  return samples.sort(
    (a, b) =>
      a.position[0] * 0.7 +
      a.position[1] * 0.2 +
      a.position[2] * 0.1 -
      (b.position[0] * 0.7 + b.position[1] * 0.2 + b.position[2] * 0.1),
  );
}

export function createParticleFlow(
  T: Engine,
  root: THREE.Group,
  shapes: Sample[][],
) {
  const count = shapes[0].length;
  const geometry = new T.SphereGeometry(1, 6, 4);
  const material = new T.MeshPhysicalMaterial({
    color: "#ffffff",
    roughness: 0.5,
    metalness: 0.12,
    transparent: true,
    depthWrite: false,
  });
  const cloud = new T.InstancedMesh(geometry, material, count);
  cloud.instanceMatrix.setUsage(T.DynamicDrawUsage);
  cloud.frustumCulled = false;
  cloud.castShadow = false;
  cloud.receiveShadow = false;
  root.add(cloud);
  const matrix = new T.Matrix4(),
    color = new T.Color();
  return {
    update(progress: number) {
      const state = transitionAt(progress);
      cloud.visible = state.particles > 0.001;
      material.opacity = state.particles;
      if (!cloud.visible) return state;
      const a = shapes[state.from],
        b = shapes[state.to];
      const t = state.morph,
        arc = Math.sin(Math.PI * t);
      for (let i = 0; i < count; i++) {
        const source = a[i],
          target = b[i];
        const angle = i * 2.399963 + t * Math.PI * 1.2;
        const spread = (0.2 + (i % 11) / 15) * arc;
        const x =
          source.position[0] * (1 - t) +
          target.position[0] * t +
          Math.cos(angle) * spread;
        const y =
          source.position[1] * (1 - t) +
          target.position[1] * t +
          arc * 0.4 +
          Math.sin(angle * 0.7) * spread * 0.5;
        const z =
          source.position[2] * (1 - t) +
          target.position[2] * t +
          Math.sin(angle) * spread * 0.65;
        const radius = 0.016 + (i % 4) * 0.004;
        matrix.makeScale(radius, radius, radius);
        matrix.setPosition(x, y, z);
        cloud.setMatrixAt(i, matrix);
        color.setRGB(
          source.color[0] * (1 - t) + target.color[0] * t,
          source.color[1] * (1 - t) + target.color[1] * t,
          source.color[2] * (1 - t) + target.color[2] * t,
        );
        cloud.setColorAt(i, color);
      }
      cloud.instanceMatrix.needsUpdate = true;
      if (cloud.instanceColor) cloud.instanceColor.needsUpdate = true;
      return state;
    },
    dispose() {
      root.remove(cloud);
      cloud.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
