import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { QuadraticBezierLine } from "@react-three/drei";
import { AdditiveBlending, type Group, type Mesh, type MeshBasicMaterial, type MeshStandardMaterial, SpotLight } from "three";
import type { Agent, Role } from "../../../shared/schemas";
import type { AgentState } from "../../../shared/runState";
import { AMBER, LOOKS, type SeatLook, damp, dampColor, getGlowTexture } from "./look";
import type { Seat } from "./layout";
import { bowAngle, entrance, SEAT_DELAY, useSuccessTime } from "./motion";
import type { CueClock } from "./StageView";

const HEAD_Y = 1.55;
const CUE_SECONDS = 1.4;
const NOTE_SECONDS = 1.9;
const NOTE_POOL = 9;
const NOTES_PER_SEARCH = 3;

interface MusicianProps {
  agent: Agent;
  seat: Seat;
  look: SeatLook;
  state: AgentState | undefined;
  selected: boolean;
  onSelect: (id: string) => void;
  batonTip: [number, number, number];
  cues: CueClock;
  index: number;
  finished: boolean;
  reducedMotion: boolean;
}

export function Musician({ agent, seat, look, state, selected, onSelect, batonTip, cues, index, finished, reducedMotion }: MusicianProps) {
  const clock = useThree((three) => three.clock);
  const ensemble = useRef<Group>(null);
  const seatedAt = useMemo(() => clock.elapsedTime + index * SEAT_DELAY, [clock, index, seat]);
  const finale = useSuccessTime(finished, clock);
  const figure = useRef<Group>(null);
  const bow = useRef<Group>(null);
  const bodyMat = useRef<MeshStandardMaterial>(null);
  const sheetMat = useRef<MeshStandardMaterial>(null);
  const glowMat = useRef<MeshBasicMaterial>(null);
  const cueLine = useRef<{ material: { opacity: number }; visible: boolean } | null>(null);
  const notes = useRef<Array<Group | null>>([]);
  const [hovered, setHovered] = useState(false);

  const spot = useMemo(() => {
    const light = new SpotLight("#ffffff", 0, 14, 0.3, 0.55, 1.6);
    light.position.set(seat.x, 7, seat.z + 1.2);
    light.target.position.set(seat.x, 0, seat.z);
    return light;
  }, [seat.x, seat.z]);

  // One-shot effects come from state changes seen after mount, so switching views mid-run replays nothing.
  const cueKey = state?.startedAt != null ? `${state.attempt}:${state.startedAt}` : null;
  const seenCue = useRef(cueKey);
  const cueAt = useRef(-Infinity);
  useEffect(() => {
    if (cueKey === seenCue.current) return;
    seenCue.current = cueKey;
    if (cueKey !== null && state?.status === "running") {
      cueAt.current = clock.elapsedTime;
      cues.last = clock.elapsedTime;
    }
  }, [cueKey, state?.status, clock, cues]);

  const searchCount = state?.searches.length ?? 0;
  const seenSearches = useRef(searchCount);
  const spawns = useRef<Array<{ at: number; ox: number; oz: number; sway: number }>>([]);
  const nextSlot = useRef(0);
  useEffect(() => {
    const added = searchCount - seenSearches.current;
    seenSearches.current = searchCount;
    if (added <= 0) return;
    for (let i = 0; i < Math.min(added, 2) * NOTES_PER_SEARCH; i += 1) {
      spawns.current[nextSlot.current] = {
        at: clock.elapsedTime + i * 0.18,
        ox: (Math.random() - 0.5) * 0.7,
        oz: (Math.random() - 0.5) * 0.4,
        sway: Math.random() * Math.PI * 2,
      };
      nextSlot.current = (nextSlot.current + 1) % NOTE_POOL;
    }
  }, [searchCount, clock]);

  const target = LOOKS[look];
  const running = look === "running";
  const skipped = look === "skipped";

  useFrame((_, delta) => {
    const t = clock.elapsedTime;
    const scale = reducedMotion || state ? 1 : entrance(t - seatedAt);
    ensemble.current?.scale.setScalar(scale);
    if (bodyMat.current) {
      dampColor(bodyMat.current.color, target.body, 4, delta);
      dampColor(bodyMat.current.emissive, target.emissive, 4, delta);
      const pulse = running ? 0.08 * Math.sin(t * 3.2) : 0;
      bodyMat.current.emissiveIntensity = damp(bodyMat.current.emissiveIntensity, target.emissiveIntensity + pulse, 4, delta);
    }
    if (sheetMat.current) {
      sheetMat.current.emissiveIntensity = damp(sheetMat.current.emissiveIntensity, running ? 0.45 : 0.03, 4, delta);
    }
    dampColor(spot.color, target.light, 4, delta);
    spot.intensity = damp(spot.intensity, target.intensity * scale, 3, delta);
    if (glowMat.current) {
      if (target.glow) dampColor(glowMat.current.color, target.glow, 4, delta);
      glowMat.current.opacity = damp(glowMat.current.opacity, target.glow ? (running ? 0.5 + 0.12 * Math.sin(t * 3.2) : 0.38) : 0, 4, delta);
    }
    if (figure.current) {
      figure.current.rotation.x = !reducedMotion && look === "succeeded" ? bowAngle(t - finale.current) : 0;
      figure.current.position.y = .48 + (running ? Math.sin(t * 4 + seat.x) * .03 : 0);
    }
    if (bow.current) {
      bow.current.rotation.z = running ? Math.sin(t * 7 + seat.x) * 0.35 : damp(bow.current.rotation.z, 0, 6, delta);
    }
    if (cueLine.current) {
      const age = t - cueAt.current;
      const opacity = age >= 0 && age < CUE_SECONDS ? 0.95 * (1 - age / CUE_SECONDS) : 0;
      cueLine.current.material.opacity = opacity;
      cueLine.current.visible = opacity > 0.01;
    }
    for (let i = 0; i < NOTE_POOL; i += 1) {
      const note = notes.current[i];
      if (!note) continue;
      const spawn = spawns.current[i];
      const age = spawn ? t - spawn.at : -1;
      if (!spawn || age < 0 || age > NOTE_SECONDS) {
        note.visible = false;
        continue;
      }
      const p = age / NOTE_SECONDS;
      note.visible = true;
      note.position.set(seat.x + spawn.ox + Math.sin(t * 2.4 + spawn.sway) * 0.1, HEAD_Y + 0.35 + p * 1.7, seat.z + spawn.oz);
      note.scale.setScalar(1.1 - p * 0.6);
      const mat = (note.children[0] as Mesh | undefined)?.material as MeshBasicMaterial | undefined;
      if (mat) mat.opacity = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
    }
  });

  useEffect(() => {
    if (!hovered) return;
    document.body.style.cursor = "pointer";
    return () => {
      document.body.style.cursor = "";
    };
  }, [hovered]);

  const head: [number, number, number] = [seat.x, HEAD_Y + 0.15, seat.z];
  const cueMid: [number, number, number] = [(batonTip[0] + seat.x) / 2, Math.max(batonTip[1], HEAD_Y) + 0.9, (batonTip[2] + seat.z) / 2];

  return (
    <>
      <primitive object={spot} />
      <primitive object={spot.target} />

      <mesh rotation-x={-Math.PI / 2} position={[seat.x, 0.012, seat.z]}>
        <planeGeometry args={[2.6, 2.6]} />
        <meshBasicMaterial
          ref={glowMat}
          map={getGlowTexture()}
          transparent
          opacity={0}
          depthWrite={false}
          blending={AdditiveBlending}
          color={AMBER}
        />
      </mesh>

      {selected ? (
        <mesh rotation-x={-Math.PI / 2} position={[seat.x, 0.02, seat.z]}>
          <ringGeometry args={[0.95, 1.02, 64]} />
          <meshBasicMaterial color={AMBER} transparent opacity={0.85} />
        </mesh>
      ) : null}

      <group
        ref={ensemble}
        position={[seat.x, 0, seat.z]}
        rotation-y={seat.facing}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(agent.id);
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
      >
        <Chair dim={skipped} />
        <group ref={figure} visible={!skipped} position-y={.48}>
          <group position-y={-.48}>
            <mesh position-y={0.95}>
              <capsuleGeometry args={[0.26, 0.55, 6, 16]} />
              <meshStandardMaterial ref={bodyMat} color={LOOKS.planned.body} roughness={0.55} />
            </mesh>
            <mesh position-y={HEAD_Y}>
              <sphereGeometry args={[0.2, 24, 16]} />
              <meshStandardMaterial color="#e8d8c0" roughness={0.6} />
            </mesh>
            <Instrument role={agent.role} bow={bow} />
          </group>
        </group>
        <mesh position={[0, 0.55, 0.62]}>
          <cylinderGeometry args={[0.02, 0.02, 1.1]} />
          <meshStandardMaterial color="#2a2018" />
        </mesh>
        <mesh position={[0, 1.15, 0.6]} rotation-x={0.5}>
          <boxGeometry args={[0.55, 0.38, 0.02]} />
          <meshStandardMaterial ref={sheetMat} color="#e9dcc4" emissive="#e9dcc4" emissiveIntensity={0.03} />
        </mesh>
        {/* A larger invisible target so small figures are easy to click. */}
        <mesh position-y={1} visible={false}>
          <cylinderGeometry args={[0.6, 0.6, 2.2]} />
        </mesh>
      </group>

      <QuadraticBezierLine
        ref={cueLine as never}
        start={batonTip}
        end={head}
        mid={cueMid}
        color={AMBER}
        lineWidth={2.5}
        transparent
        opacity={0}
        depthWrite={false}
      />

      {Array.from({ length: NOTE_POOL }, (_, i) => (
        <group
          key={i}
          visible={false}
          ref={(node) => {
            notes.current[i] = node;
          }}
        >
          <mesh>
            <sphereGeometry args={[0.075, 12, 10]} />
            <meshBasicMaterial color="#ffcf7a" transparent opacity={0} depthWrite={false} />
          </mesh>
          <mesh position={[0.065, 0.14, 0]}>
            <boxGeometry args={[0.018, 0.28, 0.018]} />
            <meshBasicMaterial color="#ffcf7a" />
          </mesh>
        </group>
      ))}

    </>
  );
}

function Chair({ dim }: { dim: boolean }) {
  return (
    <group>
      <mesh position-y={0.22}>
        <boxGeometry args={[0.7, 0.45, 0.6]} />
        <meshStandardMaterial color={dim ? "#141010" : "#1d1612"} />
      </mesh>
      <mesh position={[0, 0.7, -0.27]}>
        <boxGeometry args={[0.7, 0.55, 0.06]} />
        <meshStandardMaterial color={dim ? "#141010" : "#1d1612"} />
      </mesh>
    </group>
  );
}

const WOOD = "#7a4a26";

/** Role shapes from primitives: violin, cello, horn, keyboard. */
function Instrument({ role, bow }: { role: Role; bow: React.RefObject<Group | null> }) {
  switch (role) {
    case "researcher":
      return (
        <group>
          <mesh position={[0.2, 1.28, 0.2]} rotation={[0.3, 0, 0.9]}>
            <boxGeometry args={[0.14, 0.42, 0.06]} />
            <meshStandardMaterial color={WOOD} roughness={0.4} />
          </mesh>
          <group ref={bow} position={[0.05, 1.2, 0.32]}>
            <mesh rotation-z={-0.5}>
              <cylinderGeometry args={[0.008, 0.008, 0.6]} />
              <meshStandardMaterial color="#d8c8a8" />
            </mesh>
          </group>
        </group>
      );
    case "analyst":
      return (
        <group>
          <mesh position={[0, 0.72, 0.36]} rotation-x={-0.15}>
            <boxGeometry args={[0.36, 0.78, 0.16]} />
            <meshStandardMaterial color={WOOD} roughness={0.4} />
          </mesh>
          <mesh position={[0, 1.3, 0.28]} rotation-x={-0.15}>
            <cylinderGeometry args={[0.025, 0.025, 0.45]} />
            <meshStandardMaterial color="#3a2416" />
          </mesh>
          <group ref={bow} position={[0, 0.85, 0.5]}>
            <mesh rotation-z={Math.PI / 2}>
              <cylinderGeometry args={[0.008, 0.008, 0.7]} />
              <meshStandardMaterial color="#d8c8a8" />
            </mesh>
          </group>
        </group>
      );
    case "critic":
      return (
        <group ref={bow} position={[0.18, 1.05, 0.26]}>
          <mesh rotation-y={Math.PI / 2}>
            <torusGeometry args={[0.15, 0.035, 10, 28]} />
            <meshStandardMaterial color="#c9a24a" metalness={0.6} roughness={0.3} />
          </mesh>
          <mesh position={[0, 0.1, 0.18]} rotation-x={Math.PI / 2}>
            <coneGeometry args={[0.09, 0.18, 20, 1, true]} />
            <meshStandardMaterial color="#c9a24a" metalness={0.6} roughness={0.3} side={2} />
          </mesh>
        </group>
      );
    case "writer":
      return (
        <group>
          <mesh position={[0, 0.78, 0.42]}>
            <boxGeometry args={[0.95, 0.1, 0.32]} />
            <meshStandardMaterial color="#141010" roughness={0.3} />
          </mesh>
          <mesh position={[0, 0.84, 0.48]}>
            <boxGeometry args={[0.85, 0.02, 0.14]} />
            <meshStandardMaterial color="#efe6d6" />
          </mesh>
          <group ref={bow} position={[0, 0.9, 0.36]} />
        </group>
      );
  }
}
