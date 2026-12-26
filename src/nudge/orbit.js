import * as THREE from "https://esm.sh/three@0.169.0";
import { OrbitControls } from "https://esm.sh/three@0.169.0/examples/jsm/controls/OrbitControls.js";
import { gstime, propagate, twoline2satrec } from "https://esm.sh/satellite.js@5.0.0";
import { sunward, toScene } from "./frame.js";

const MINE = new THREE.Color("#ffffff");
const THEIRS = new THREE.Color("#ff7a7a");
const BURN = new THREE.Color("#ffb067");
const TRAIL = 44;

function spot(draw) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  draw(canvas.getContext("2d"));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const disc = () =>
  spot((pen) => {
    const glow = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
    glow.addColorStop(0, "rgba(255,255,255,1)");
    glow.addColorStop(0.36, "rgba(255,255,255,1)");
    glow.addColorStop(0.46, "rgba(255,255,255,0.28)");
    glow.addColorStop(1, "rgba(255,255,255,0)");
    pen.fillStyle = glow;
    pen.fillRect(0, 0, 64, 64);
  });

const hoop = () =>
  spot((pen) => {
    pen.strokeStyle = "#fff";
    pen.lineWidth = 6;
    pen.beginPath();
    pen.arc(32, 32, 24, 0, Math.PI * 2);
    pen.stroke();
  });

const DOTS = 15000;
const GAZE = 0.42;
const LEAN = 0.36;

function landOf(image) {
  const width = 720;
  const height = 360;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  pen.drawImage(image, 0, 0, width, height);
  const { data } = pen.getImageData(0, 0, width, height);
  const out = [];
  const turn = Math.PI * (3 - Math.sqrt(5));
  for (let at = 0; at < DOTS; at += 1) {
    const y = 1 - ((at + 0.5) / DOTS) * 2;
    const r = Math.sqrt(1 - y * y);
    const x = Math.cos(at * turn) * r;
    const z = Math.sin(at * turn) * r;
    const column = Math.min(width - 1, Math.floor((Math.atan2(-z, x) / (2 * Math.PI) + 0.5) * width));
    const line = Math.min(height - 1, Math.floor((Math.acos(y) / Math.PI) * height));
    const pixel = (line * width + column) * 4;
    if (data[pixel + 2] <= data[pixel] * 1.12 + 6) {
      out.push(x, y, z);
    }
  }
  return new Float32Array(out);
}

function globe(sun, onReady) {
  const group = new THREE.Group();
  group.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(0.994, 72, 72),
      new THREE.ShaderMaterial({
        uniforms: { sun: { value: sun } },
        vertexShader: `
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            vNormal = normalize(mat3(modelMatrix) * normal);
            vView = normalize(cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 sun;
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            float rim = pow(1.0 - max(0.0, dot(vNormal, vView)), 3.0);
            float day = smoothstep(-0.2, 0.5, dot(vNormal, sun));
            gl_FragColor = vec4(vec3(0.018, 0.026, 0.038) + vec3(0.03, 0.05, 0.075) * day + vec3(0.3, 0.42, 0.55) * rim * (0.35 + 0.65 * day), 1.0);
          }
        `,
      }),
    ),
  );

  const lines = [];
  const push = (lat, lon) => lines.push(Math.cos(lat) * Math.cos(lon) * 0.997, Math.sin(lat) * 0.997, -Math.cos(lat) * Math.sin(lon) * 0.997);
  const RAD = Math.PI / 180;
  for (let lat = -60; lat <= 60; lat += 30) {
    for (let lon = 0; lon < 360; lon += 4) {
      push(lat * RAD, lon * RAD);
      push(lat * RAD, (lon + 4) * RAD);
    }
  }
  for (let lon = 0; lon < 360; lon += 30) {
    for (let lat = -88; lat < 88; lat += 4) {
      push(lat * RAD, lon * RAD);
      push((lat + 4) * RAD, lon * RAD);
    }
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
  group.add(new THREE.LineSegments(mesh, new THREE.LineBasicMaterial({ color: 0x9fc4e8, transparent: true, opacity: 0.09, depthWrite: false })));

  const axis = new THREE.BufferGeometry();
  axis.setAttribute("position", new THREE.Float32BufferAttribute([0, -1.21, 0, 0, -0.99, 0, 0, 0.99, 0, 0, 1.21, 0], 3));
  group.add(new THREE.LineSegments(axis, new THREE.LineBasicMaterial({ color: 0xdcebfa, transparent: true, opacity: 0.34, depthWrite: false })));
  const spine = new THREE.BufferGeometry();
  spine.setAttribute("position", new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0], 3));
  group.add(new THREE.LineSegments(spine, new THREE.LineBasicMaterial({ color: 0xdcebfa, transparent: true, opacity: 0.1, depthTest: false, depthWrite: false })));

  const size = { value: 2 };
  const image = new Image();
  image.addEventListener("load", () => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(landOf(image), 3));
    group.add(
      new THREE.Points(
        geometry,
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          uniforms: { sun: { value: sun }, size },
          vertexShader: `
            uniform vec3 sun;
            uniform float size;
            varying float vLight;
            void main() {
              vec3 normal = normalize(mat3(modelMatrix) * position);
              vec3 eye = normalize(cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz);
              float facing = max(0.0, dot(normal, eye));
              vLight = (0.26 + 0.74 * smoothstep(-0.12, 0.4, dot(normal, sun))) * smoothstep(0.0, 0.3, facing);
              gl_PointSize = size * (0.55 + 0.45 * facing);
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `,
          fragmentShader: `
            varying float vLight;
            void main() {
              float edge = 1.0 - smoothstep(0.34, 0.5, length(gl_PointCoord - 0.5));
              gl_FragColor = vec4(0.8, 0.9, 1.0, edge * vLight);
            }
          `,
        }),
      ),
    );
    onReady();
  });
  image.src = "assets/textures/earth_day.jpg";
  return { group, size };
}

export class Orbits {
  #due = true;

  constructor(root, { mineTle, otherTle, atMs }) {
    this.root = root;
    this.atMs = atMs;
    this.mine = twoline2satrec(mineTle[0], mineTle[1]);
    this.other = twoline2satrec(otherTle[0], otherTle[1]);
    this.meet = this.#at(this.mine, atMs);
    if (!this.meet || !this.#at(this.other, atMs)) {
      throw new Error("The elements could not be propagated.");
    }

    this.canvas = document.createElement("canvas");
    this.canvas.className = "nudge__globe-canvas";
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);

    const { group, size } = globe(new THREE.Vector3(...Object.values(sunward(atMs))), () => {
      this.#due = true;
    });
    this.earth = group;
    this.dots = size;
    this.scene.add(group);

    this.reach = 1.15;
    this.minutes = (2 * Math.PI) / this.mine.no;
    this.#ring(this.mine, MINE, 0.4);
    this.#ring(this.other, THEIRS, 0.55);

    this.dot = disc();
    this.loop = hoop();
    this.craft = this.#mark(this.dot, MINE, 15);
    this.threat = this.#mark(this.dot, THEIRS, 13);
    this.crossing = this.#mark(this.loop, THEIRS, 19);
    this.fire = this.#mark(this.loop, BURN, 15);
    this.crossing.position.copy(this.meet);
    this.trails = [this.#trail(this.mine, MINE), this.#trail(this.other, THEIRS)];

    this.tags = {
      fire: this.#tag("Burn", "is-burn"),
      crossing: this.#tag("Closest", "is-close"),
    };
    root.replaceChildren(this.canvas, this.tags.fire, this.tags.crossing);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableZoom = false;
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.rotateSpeed = 0.5;
    this.controls.addEventListener("change", () => {
      this.#due = true;
    });

    const ahead = this.#at(this.mine, atMs + this.minutes * 7500);
    const normal = new THREE.Vector3().crossVectors(this.meet, ahead).normalize();
    const face = this.meet.clone().normalize().multiplyScalar(0.9).addScaledVector(normal, 0.5);
    const turn = Math.atan2(face.z, face.x);
    const rise = Math.max(0.08, Math.min(GAZE, 1.4 + Math.asin(this.meet.y / this.meet.length())));
    this.gaze = new THREE.Vector3(Math.cos(rise) * Math.cos(turn), Math.sin(rise), Math.cos(rise) * Math.sin(turn));
    this.resize();
  }

  #at(satrec, ms) {
    const position = propagate(satrec, new Date(ms))?.position;
    if (!position || !Number.isFinite(position.x)) {
      return null;
    }
    const { x, y, z } = toScene(position);
    return new THREE.Vector3(x, y, z);
  }

  #ring(satrec, colour, opacity) {
    const spanMs = ((2 * Math.PI) / satrec.no) * 60_000;
    const points = [];
    for (let step = 0; step <= 220; step += 1) {
      const point = this.#at(satrec, this.atMs + (step / 220 - 0.5) * spanMs);
      if (point) {
        points.push(point);
        this.reach = Math.max(this.reach, point.length());
      }
    }
    this.scene.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false }),
      ),
    );
  }

  #mark(map, color, size) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
    const points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ map, color, size: size * this.renderer.getPixelRatio(), sizeAttenuation: false, transparent: true, depthWrite: false }),
    );
    points.frustumCulled = false;
    this.scene.add(points);
    return points;
  }

  #trail(satrec, colour) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TRAIL * 3), 3));
    const tint = new Float32Array(TRAIL * 3);
    for (let at = 0; at < TRAIL; at += 1) {
      const fade = (1 - at / (TRAIL - 1)) ** 1.6;
      tint.set([colour.r * fade, colour.g * fade, colour.b * fade], at * 3);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(tint, 3));
    const line = new THREE.Line(
      geometry,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    line.frustumCulled = false;
    this.scene.add(line);
    return { satrec, line };
  }

  #tag(text, tone) {
    const node = document.createElement("span");
    node.className = `nudge__globe-tag ${tone}`;
    node.textContent = text;
    return node;
  }

  resize() {
    const width = this.root.clientWidth;
    const height = this.root.clientHeight;
    if (!width || !height) {
      return;
    }
    this.renderer.setSize(width, height, false);
    this.dots.value = Math.max(1.9, Math.min(width, height) / 125) * this.renderer.getPixelRatio();
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const half = (this.camera.fov * Math.PI) / 360;
    const tight = Math.min(half, Math.atan(Math.tan(half) * this.camera.aspect));
    const far = (this.reach * 1.06) / Math.sin(tight);
    const along = this.camera.position.lengthSq() > 1 ? this.camera.position.clone().normalize() : this.gaze;
    this.camera.position.copy(along.multiplyScalar(far));
    this.camera.far = far * 4;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.#due = true;
  }

  burn(ms) {
    const point = this.#at(this.mine, ms);
    if (point) {
      this.fire.position.copy(point);
      this.#due = true;
    }
  }

  at(ms) {
    if (ms === this.shown) {
      return;
    }
    this.shown = ms;
    const here = this.#at(this.mine, ms);
    const there = this.#at(this.other, ms);
    if (here) {
      this.craft.position.copy(here);
    }
    if (there) {
      this.threat.position.copy(there);
    }
    const back = (this.minutes * 60_000 * 0.2) / TRAIL;
    for (const { satrec, line } of this.trails) {
      const held = line.geometry.attributes.position;
      for (let step = 0; step < TRAIL; step += 1) {
        const point = this.#at(satrec, ms - step * back);
        if (point) {
          held.setXYZ(step, point.x, point.y, point.z);
        }
      }
      held.needsUpdate = true;
    }
    this.earth.rotation.y = gstime(new Date(ms));
    this.#due = true;
  }

  frame() {
    this.controls.update();
    if (!this.#due) {
      return;
    }
    this.#due = false;
    this.camera.rotateZ(LEAN);
    this.renderer.render(this.scene, this.camera);
    this.#pin(this.tags.fire, this.fire.position, -1);
    this.#pin(this.tags.crossing, this.crossing.position, 1);
    this.camera.rotateZ(-LEAN);
  }

  #pin(node, point, side) {
    const eye = this.camera.position;
    const ray = point.clone().sub(eye);
    const length = ray.length();
    ray.divideScalar(length);
    const near = -eye.dot(ray);
    const clear = eye.lengthSq() - near * near;
    const hidden = near > 0 && clear < 1 && near - Math.sqrt(1 - clear) < length - 0.01;
    const flat = point.clone().project(this.camera);
    const x = ((flat.x + 1) / 2) * this.root.clientWidth;
    const y = ((1 - flat.y) / 2) * this.root.clientHeight;
    node.style.transform = `translate(${x.toFixed(1)}px, ${(y + side * 19).toFixed(1)}px) translate(-50%, -50%)`;
    node.classList.toggle("is-hidden", hidden);
  }
}
