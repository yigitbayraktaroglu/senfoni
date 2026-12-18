import { agentTools } from "../../../shared/tools";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { AdditiveBlending, type AmbientLight, QuadraticBezierCurve3, type Sprite, Vector3 } from "three";
import { QuadraticBezierLine } from "@react-three/drei";
import type { PlanResponse } from "../../../shared/schemas";
import type { RunState } from "../../../shared/runState";
import { ToolTags } from "../ToolActivity";
import { CONDUCTOR_ID, cardMeta, conductorLabel, statusLabel } from "../ListView";
import { BATON_TIP, Conductor } from "./Conductor";
import { stageLayout, type StageLayout } from "./layout";
import { damp, getGlowTexture, GREEN, type SeatLook } from "./look";
import { SEAT_DELAY, useSuccessTime } from "./motion";
import { Musician } from "./Musician";

/** The time of the last cue, shared so the conductor's baton can flick when a musician is cued. */
export interface CueClock {
  last: number;
}

interface StageViewProps {
  plan: PlanResponse | null;
  run: RunState | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

/** Label elements by selection id; the projector updates them on resize. */
type LabelRefs = Map<string, HTMLElement>;

/** Beside the podium, so the label covers neither the front row nor the stage edge. */
const CONDUCTOR_ANCHOR: [number, number, number] = [0.85, 0.6, 0];
const SEAT_LABEL_Y = 1.25;

export default function StageView({ plan, run, selectedId, onSelect }: StageViewProps) {
  const layout = useMemo(() => stageLayout(plan?.order ?? [], plan?.depths ?? {}), [plan]);
  const labelRefs = useRef<LabelRefs>(new Map());
  const anchors = useMemo(() => {
    const map = new Map<string, Vector3>([[CONDUCTOR_ID, new Vector3(...CONDUCTOR_ANCHOR)]]);
    for (const seat of Object.values(layout.seats)) map.set(seat.id, new Vector3(seat.x, SEAT_LABEL_Y, seat.z));
    return map;
  }, [layout]);
  const register = (id: string) => (node: HTMLElement | null) => {
    if (node) labelRefs.current.set(id, node);
    else labelRefs.current.delete(id);
  };
  const phase = run?.conductor.phase ?? "planned";
  const sentBack = run?.conductor.notes.length ?? 0;

  return (
    <div className="stage-view">
      <Canvas dpr={[1, 2]} camera={{ fov: 38, near: 0.1, far: 120 }} gl={{ antialias: true }}>
        <Scene plan={plan} run={run} selectedId={selectedId} onSelect={onSelect} layout={layout} />
        <LabelProjector anchors={anchors} labels={labelRefs} />
      </Canvas>
      {/* Labels are plain buttons over the canvas: readable on a projector and reachable by keyboard. */}
      <div className="seat-labels">
        <button
          ref={register(CONDUCTOR_ID)}
          type="button"
          className="seat-label conductor-label"
          data-phase={phase}
          aria-pressed={selectedId === CONDUCTOR_ID}
          onClick={() => onSelect(CONDUCTOR_ID)}
        >
          <span className="seat-name">Conductor</span>
          <span className="seat-status">
            {plan ? conductorLabel(phase) : "Waiting for a plan"}
            {sentBack ? <span className="seat-meta"> · {sentBack} sent back</span> : null}
          </span>
        </button>
        {plan?.order.map((id, index) => {
          const agent = plan.plan.agents.find((item) => item.id === id);
          if (!agent) return null;
          const state = run?.agents[id];
          const meta = state ? cardMeta(state) : "";
          return (
            <button
              key={id}
              ref={register(id)}
              type="button"
              className="seat-label"
              style={{ animationDelay: `${index * SEAT_DELAY}s` }}
              data-status={state?.status ?? "planned"}
              aria-pressed={selectedId === id}
              onClick={() => onSelect(id)}
            >
              <span className="seat-name">{agent.name}</span>
              <ToolTags tools={agentTools(agent)} state={state} compact />
              <span className="seat-status">
                {state ? statusLabel(state.status) : agent.operation ? "Direct" : agent.role}
                {meta ? <span className="seat-meta"> · {meta}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
      {plan ? (
        <p className="stage-caption">
          <span className="stage-plan-name">{plan.plan.name}</span>
          <span className="stage-hint">Front row starts at once. Each row back waits for the rows in front.</span>
        </p>
      ) : (
        <div className="stage-empty">
          <p className="empty-title">No plan yet</p>
          <p className="empty">
            Describe a goal and press Generate. The conductor seats a team of agents here, one row for each step, and
            agents in the same row play at the same time.
          </p>
        </div>
      )}
    </div>
  );
}

function Scene({ plan, run, selectedId, onSelect, layout }: StageViewProps & { layout: StageLayout }) {
  const cues = useMemo<CueClock>(() => ({ last: -Infinity }), []);
  const extent = layout.extent;
  const phase = run?.conductor.phase ?? "planned";
  const finished = run?.status === "succeeded";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const house = useRef<AmbientLight>(null);
  useFrame((_, delta) => {
    if (house.current) {
      const target = finished ? .75 : run ? .12 : .32;
      house.current.intensity = damp(house.current.intensity, target, 4, delta);
    }
  });

  return (
    <>
      <color attach="background" args={["#0d0b0a"]} />
      <fog attach="fog" args={["#0d0b0a", extent * 1.6 + 10, extent * 1.6 + 30]} />
      <ambientLight ref={house} color="#fff1dd" intensity={.32} />
      <hemisphereLight args={["#ffe7c2", "#120c08", finished ? 0.8 : 0.4]} />
      <directionalLight position={[0, 6, 10]} intensity={0.25} color="#ffe2b8" />
      <CameraRig layout={layout} />

      <Floor layout={layout} />

      <Conductor
        phase={plan ? phase : "planned"}
        selected={selectedId === CONDUCTOR_ID}
        onSelect={() => onSelect(CONDUCTOR_ID)}
        cues={cues}
      />

      {plan ? <DependencyArcs reducedMotion={reducedMotion} plan={plan} run={run} layout={layout} /> : null}

      {plan?.plan.agents.map((agent) => {
        const seat = layout.seats[agent.id];
        if (!seat) return null;
        const state = run?.agents[agent.id];
        const look: SeatLook = state ? state.status : "planned";
        return (
          <Musician
            key={agent.id}
            agent={agent}
            seat={seat}
            index={plan.order.indexOf(agent.id)}
            reducedMotion={reducedMotion}
            finished={finished}
            look={look}
            state={state}
            selected={selectedId === agent.id}
            onSelect={onSelect}
            batonTip={BATON_TIP}
            cues={cues}
          />
        );
      })}
    </>
  );
}

interface Box { x: number; y: number; w: number; h: number }

function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.w + 10 && a.x + a.w + 10 > b.x && a.y < b.y + b.h + 10 && a.y + a.h + 10 > b.y;
}

/** Keep labels close to their musicians while leaving space for neighbouring seats and labels. */
function LabelProjector({ anchors, labels }: { anchors: Map<string, Vector3>; labels: React.RefObject<LabelRefs> }) {
  const camera = useThree(state => state.camera);
  const size = useThree(state => state.size);
  useEffect(() => {
    const place = () => {
      const occupied: Box[] = [{ x: size.width - 156, y: 0, w: 156, h: 54 }];
      const points = [];
      for (const [id, anchor] of anchors) {
        const element = labels.current.get(id);
        if (!element) continue;
        const point = anchor.clone().project(camera);
        const x = (point.x + 1) * size.width / 2;
        const y = (1 - point.y) * size.height / 2;
        if (id === CONDUCTOR_ID) occupied.push({ x: x - 85, y: y - 42, w: 68, h: 84 });
        else occupied.push({ x: x - 22, y: y - 25, w: 44, h: 54 });
        points.push({ element, x, y, w: element.offsetWidth, h: element.offsetHeight, id });
      }
      // Place the back row first so a card cannot jump above the next row.
      points.sort((a, b) => a.y - b.y);
      for (const { element, x, y, w, h, id } of points) {
        const clamp = (left: number) => Math.max(8, Math.min(left, size.width - w - 8));
        const side = id === CONDUCTOR_ID ? 12 : 36;
        const candidates = [
          { x: clamp(x - w / 2), y: y - h - 40, w, h },
          { x: clamp(x + side), y: y - h / 2, w, h },
          { x: clamp(x - w - side), y: y - h / 2, w, h },
          { x: clamp(x - w / 2), y: y + 44, w, h },
        ];
        if (id === CONDUCTOR_ID) candidates.shift();
        else if (Math.abs(x - size.width / 2) > 1) {
          // Prefer the open space outside the arc for the left and right sections.
          const outward = x < size.width / 2 ? 2 : 1;
          candidates.unshift(...candidates.splice(outward, 1));
        }
        const fits = (box: Box) => box.y >= 8 && box.y + h <= size.height - 8 && !occupied.some(other => overlaps(box, other));
        let best = candidates.find(fits);
        if (!best) {
          // Closest free placements touch an obstacle edge or align with the anchor.
          const xs = [clamp(x - w / 2), ...occupied.flatMap(r => [clamp(r.x - w - 10), clamp(r.x + r.w + 10)])];
          const ys = [y - h / 2, 8, size.height - h - 8, ...occupied.flatMap(r => [r.y - h - 10, r.y + r.h + 10])];
          let distance = Infinity;
          for (const top of ys) {
            for (const left of xs) {
              const d = (left + w / 2 - x) ** 2 + (top + h / 2 - y) ** 2;
              const box = { x: left, y: top, w, h };
              if (d < distance && fits(box)) {
                best = box;
                distance = d;
              }
            }
          }
        }
        const box = best ?? candidates[0]!;
        occupied.push(box);
        // Draw from the nearest card edge, stopping just short of the musician.
        const startX = Math.max(6, Math.min(w - 6, x - box.x));
        const startY = Math.max(6, Math.min(h - 6, y - box.y));
        const dx = x - box.x - startX;
        const dy = y - box.y - startY;
        element.style.setProperty("--line-length", `${Math.max(0, Math.hypot(dx, dy) - 18)}px`);
        element.style.setProperty("--line-position", `translate(${startX}px, ${startY}px) rotate(${Math.atan2(dy, dx)}rad)`);
        element.style.visibility = "visible";
        element.style.transform = `translate3d(${box.x}px, ${box.y}px, 0)`;
      }
    };
    const observer = new ResizeObserver(place);
    for (const element of labels.current.values()) observer.observe(element);
    place();
    return () => observer.disconnect();
  }, [anchors, labels, camera, size]);
  return null;
}

/** Frames the seats: wide rows push the camera back, deep plans raise it. */
function CameraRig({ layout }: { layout: StageLayout }) {
  const camera = useThree((three) => three.camera);
  const width = useThree((three) => three.size.width);
  const height = useThree((three) => three.size.height);
  const { extent, halfWidth } = layout;

  useLayoutEffect(() => {
    const aspect = width / Math.max(1, height);
    const halfV = (38 / 2) * (Math.PI / 180);
    const halfH = Math.atan(Math.tan(halfV) * aspect);
    // Room for the labels beside the outer seats, and for the podium and the back row up and down.
    const across = (halfWidth + 2.2) / Math.tan(halfH);
    const deep = (extent + 3.5) / 2 / Math.tan(halfV);
    const distance = Math.max(across, deep * 0.92, 10);
    const target = { x: 0, y: 0.6, z: -extent * 0.45 };
    const pitch = 0.86;
    camera.position.set(target.x, target.y + Math.sin(pitch) * distance, target.z + Math.cos(pitch) * distance);
    camera.lookAt(target.x, target.y, target.z);
    camera.updateProjectionMatrix();
  }, [camera, extent, halfWidth, width, height]);

  return null;
}

function Floor({ layout }: { layout: StageLayout }) {
  const radius = layout.extent + 2;
  return (
    <group>
      {/* Half disc behind the conductor (z < 0), and an apron in front of the podium. */}
      <mesh rotation-x={-Math.PI / 2}>
        <circleGeometry args={[radius, 96, 0, Math.PI]} />
        <meshStandardMaterial color="#3b2a1e" roughness={0.7} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, 1.25]}>
        <planeGeometry args={[radius * 2, 2.5]} />
        <meshStandardMaterial color="#3b2a1e" roughness={0.7} />
      </mesh>
      <mesh position={[0, -0.12, 2.5]}>
        <boxGeometry args={[radius * 2, 0.25, 0.25]} />
        <meshStandardMaterial color="#6b4b2e" />
      </mesh>
      {layout.radii.map((r) => (
        <mesh key={r} rotation-x={-Math.PI / 2} position-y={0.006}>
          <ringGeometry args={[r - 0.015, r + 0.015, 96, 1, 0, Math.PI]} />
          <meshBasicMaterial color="#7a6248" transparent opacity={0.35} />
        </mesh>
      ))}
    </group>
  );
}

/** Faint arcs from each agent to the agents waiting on it; an arc brightens once its source has finished. */
function dependencyPaths(plan: PlanResponse, layout: StageLayout) {
  const arcs: Array<{ key: string; from: Point; to: Point; mid: Point; source: string }> = [];
  for (const agent of plan.plan.agents) {
    const to = layout.seats[agent.id];
    if (!to) continue;
    for (const dep of agent.dependsOn) {
      const from = layout.seats[dep];
      if (!from) continue;
      const lift = 1.2 + 0.25 * Math.hypot(to.x - from.x, to.z - from.z);
      arcs.push({
        key: `${dep}->${agent.id}`,
        from: [from.x, 1.0, from.z],
        to: [to.x, 1.0, to.z],
        mid: [(from.x + to.x) / 2, 1.0 + lift, (from.z + to.z) / 2],
        source: dep,
      });
    }
  }
  return arcs;
}

interface DependencyProps {
  plan: PlanResponse;
  run: RunState | null;
  layout: StageLayout;
  reducedMotion: boolean;
}

function DependencyArcs({ plan, run, layout, reducedMotion }: DependencyProps) {
  const arcs = useMemo(() => dependencyPaths(plan, layout), [plan, layout]);
  return arcs.map((arc) => {
    const done = run?.agents[arc.source]?.status === "succeeded";
    return (
      <group key={arc.key}>
        <QuadraticBezierLine
          start={arc.from}
          end={arc.to}
          mid={arc.mid}
          color={done ? GREEN : "#a08868"}
          lineWidth={done ? 2 : 1.4}
          transparent
          opacity={done ? .7 : .4}
          depthWrite={false}
        />
        {!reducedMotion && <Handoff from={arc.from} mid={arc.mid} to={arc.to} done={done} />}
      </group>
    );
  });
}

type Point = [number, number, number];

function Handoff({ from, mid, to, done }: { from: Point; mid: Point; to: Point; done: boolean }) {
  const clock = useThree((state) => state.clock);
  const at = useSuccessTime(done, clock);
  const lights = useRef<Array<Sprite | null>>([]);
  const curve = useMemo(() => new QuadraticBezierCurve3(
    new Vector3(...from), new Vector3(...mid), new Vector3(...to),
  ), [from, mid, to]);

  useFrame(() => {
    const age = clock.elapsedTime - at.current;
    for (const [i, light] of lights.current.entries()) {
      if (!light) continue;
      const p = (age - i * .038) / .86;
      light.visible = p >= 0 && p < 1;
      if (!light.visible) continue;
      curve.getPoint(p, light.position);
      light.material.opacity = Math.min(1, (1 - p) * 6) / (1 + i * .5);
    }
  });

  return (
    <>
      {[.92, .58, .42, .3, .19].map((size, i) => (
        <sprite key={size} ref={(node) => { lights.current[i] = node; }} visible={false} scale={size}>
          <spriteMaterial map={getGlowTexture()} color={i ? "#ffb54b" : "#fff3b3"}
            transparent depthWrite={false} blending={AdditiveBlending} />
        </sprite>
      ))}
    </>
  );
}
