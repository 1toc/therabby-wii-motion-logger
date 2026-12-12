import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { Frame } from "../../../shared/types.js";
import { sensorToModelQuaternion } from "../../../shared/orientation-coordinates.js";
import { fmt } from "./Graph.js";
export function OrientationViewer({ frame }: { frame: Frame }) {
  const mount = useRef<HTMLDivElement>(null),
    current = useRef(frame);
  const [holding, setHolding] = useState(false);
  current.current = frame;
  useEffect(() => {
    if (!mount.current) return;
    const el = mount.current;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "low-power",
      });
    } catch {
      el.textContent = "3D表示を利用できません。下の数値をご確認ください。";
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene(),
      camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    camera.position.set(5, -6, 6);
    camera.up.set(0, 0, 1);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.AmbientLight(0xcddff5, 2));
    const light = new THREE.DirectionalLight(0xffffff, 3);
    light.position.set(3, -4, 8);
    scene.add(light);
    const grid = new THREE.GridHelper(14, 14, 0x34566d, 0x20364a);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -0.5;
    scene.add(grid);
    const remote = new THREE.Group();
    scene.add(remote);
    const shell = new THREE.MeshStandardMaterial({
        color: 0xdde8f1,
        roughness: 0.42,
      }),
      dark = new THREE.MeshStandardMaterial({
        color: 0x74869c,
        roughness: 0.7,
      });
    const box = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
    ) => {
      const obj = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      obj.position.set(x, y, z);
      remote.add(obj);
      return obj;
    };
    box(1.2, 5.3, 0.65, 0, 0, 0, shell);
    box(0.85, 0.12, 0.3, 0, 2.64, 0, dark);
    const button = (
      r: number,
      x: number,
      y: number,
      mat: THREE.Material = dark,
    ) => {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.08, 24), mat);
      b.rotation.x = Math.PI / 2;
      b.position.set(x, y, 0.38);
      remote.add(b);
    };
    box(0.6, 0.19, 0.08, 0, 1.7, 0.38, dark);
    box(0.19, 0.6, 0.08, 0, 1.7, 0.39, dark);
    button(0.23, 0, 0.8);
    [-0.35, 0, 0.35].forEach((x) => button(0.09, x, -0.1));
    button(0.12, 0, -1.3);
    button(0.12, 0, -1.85);
    for (let i = 0; i < 9; i++)
      button(0.025, ((i % 3) - 1) * 0.12, -0.5 - Math.floor(i / 3) * 0.13);
    const led = new THREE.MeshStandardMaterial({
      color: 0x42dbbc,
      emissive: 0x12574e,
    });
    for (let i = 0; i < 4; i++)
      box(0.08, 0.07, 0.04, -0.3 + i * 0.2, -2.35, 0.36, i === 0 ? led : dark);
    const axes = new THREE.AxesHelper(1.7);
    axes.position.set(-2.8, -1.6, 0);
    scene.add(axes);
    const resize = () => {
      const { width, height } = el.getBoundingClientRect();
      renderer.setSize(width, height);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    let id = 0,
      last = 0;
    let lastPose: Frame["orientation"]["quaternion"] = null,
      lastPoseAt = 0,
      lastDevice = "",
      wasHolding = false;
    const draw = (time: number) => {
      id = requestAnimationFrame(draw);
      if (time - last < 32) return;
      last = time;
      const f = current.current, device = `${f.dataSource}:${f.deviceId}`;
      const calibrationRequired = f.dataSource === 'LIVE' && f.quality.calibrationStatus !== 'success';
      const poseValid = f.orientation.valid && !calibrationRequired;
      if (device !== lastDevice) { lastPose = null; lastDevice = device; }
      if (poseValid && f.orientation.quaternion) {
        lastPose = { ...f.orientation.quaternion }; lastPoseAt = time;
      }
      const nextHolding = !poseValid && !!lastPose && f.connection.connected && !f.quality.stale && (calibrationRequired || time - lastPoseAt <= 750);
      if (nextHolding !== wasHolding) { wasHolding = nextHolding; setHolding(nextHolding); }
      const q = poseValid ? f.orientation.quaternion : nextHolding ? lastPose : null;
      remote.visible = !!q;
      if (q) {
        const modelQ = sensorToModelQuaternion(q);
        remote.quaternion.set(modelQ.x, modelQ.y, modelQ.z, modelQ.w);
      }
      renderer.render(scene, camera);
    };
    id = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(id);
      observer.disconnect();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
          const materials = Array.isArray(obj.material)
            ? obj.material
            : [obj.material];
          materials.forEach((m) => m.dispose());
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);
  const o = frame.orientation;
  const calibrationRequired = frame.dataSource === 'LIVE' && frame.quality.calibrationStatus !== 'success';
  const poseValid = o.valid && !calibrationRequired;
  const calibrationNotice = calibrationRequired && frame.connection.connected && !frame.quality.stale && frame.acceleration.valid && frame.gyroscope.valid;
  return (
    <section className="panel orientation">
      <div className="panel-title">
        <h2>姿勢推定</h2>
        <span className="label">ESTIMATED</span>
      </div>
      <div className="orientation-scene">
        <div ref={mount} className="three-mount" />
        {!poseValid && (
          <div className={"empty-overlay" + (holding ? " orientation-holding" : "")}>
            {calibrationNotice ? frame.quality.calibrationStatus === 'collecting' ? '静止校正中（姿勢表示を停止）' : '静止校正が必要です（姿勢表示を停止）' :
              holding ? "ジャイロ再取得中（直前の姿勢を一時表示）" :
              frame.connection.connected && !frame.quality.stale && frame.acceleration.valid && !frame.gyroscope.valid
                ? "ジャイロの受信を復旧しています" : "姿勢推定データなし"}
            <br />
            <small>{calibrationNotice ? '机に置いて「◎ 校正」を行い、完了後に正面を合わせてください' :
              holding ? "数値は欠測として扱います" :
              frame.connection.connected && !frame.quality.stale && frame.acceleration.valid && !frame.gyroscope.valid
                ? "続く場合はMotionPlusの装着状態を確認してください" : "加速度・ジャイロの有効な受信が必要です"}</small>
          </div>
        )}
        <span className="axis-legend">
          <i className="axis-0">X</i> / <i className="axis-1">Y</i> /{" "}
          <i className="axis-2">Z</i>
        </span>
      </div>
      <div className="angles">
        {(["pitch", "roll", "yaw"] as const).map((key, i) => (
          <div key={key}>
            <span>{["Pitch（X）", "Roll（Y）", "Yaw（Z）"][i]}</span>
            <strong>
              {fmt(poseValid ? o[key] : null, 1)}
              <small> °</small>
            </strong>
          </div>
        ))}
      </div>
    </section>
  );
}
