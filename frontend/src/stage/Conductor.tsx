import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { type Group, type MeshStandardMaterial, SpotLight } from "three";
import type { ConductorPhase } from "../../../shared/runState";
import { AMBER, GREEN, damp, dampColor } from "./look";
import type { CueClock } from "./StageView";

/** Where the baton tip rests, in world coordinates; cue lines start here. */
export const BATON_TIP: [number, number, number] = [0.3, 2.05, -0.68];

interface ConductorProps {
  phase: ConductorPhase | "planned";
  selected: boolean;
  onSelect: () => void;
  cues: CueClock;
}

export function Conductor({ phase, selected, onSelect, cues }: ConductorProps) {
  const clock = useThree((three) => three.clock);
  const arm = useRef<Group>(null);
  const bodyMat = useRef<MeshStandardMaterial>(null);
  const [hovered, setHovered] = useState(false);
  const closing = phase === "closing";
  const done = phase === "answered" || phase === "delivered";

  const spot = useMemo(() => {
    const light = new SpotLight("#fff0d8", 70, 12, 0.35, 0.6, 1.6);
    light.position.set(1, 7, 2.5);
    light.target.position.set(0, 0, 0);
    return light;
  }, []);

  useFrame((_, delta) => {
    const t = clock.elapsedTime;
    dampColor(spot.color, done ? GREEN : closing ? "#ffc46b" : "#fff0d8", 3, delta);
    spot.intensity = damp(spot.intensity, closing ? 150 : done ? 90 : 70, 3, delta);
    if (bodyMat.current) {
      bodyMat.current.emissiveIntensity = damp(bodyMat.current.emissiveIntensity, closing ? 0.3 + 0.1 * Math.sin(t * 3) : 0.06, 4, delta);
    }
    if (arm.current) {
      // A flick of the baton on every cue, a steady beat while reviewing, at rest otherwise.
      const sinceCue = t - cues.last;
      const flick = sinceCue >= 0 && sinceCue < 0.6 ? Math.sin((sinceCue / 0.6) * Math.PI) * 0.7 : 0;
      const beat = closing ? Math.sin(t * 4) * 0.25 : 0;
      arm.current.rotation.x = damp(arm.current.rotation.x, 0.9 + flick + beat, 14, delta);
    }
  });

  useEffect(() => {
    if (!hovered) return;
    document.body.style.cursor = "pointer";
    return () => {
      document.body.style.cursor = "";
    };
  }, [hovered]);

  return (
    <>
      <primitive object={spot} />
      <primitive object={spot.target} />
      <group
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
      >
        <mesh position-y={0.17}>
          <cylinderGeometry args={[0.7, 0.8, 0.35, 40]} />
          <meshStandardMaterial color="#2a2018" />
        </mesh>
        {selected ? (
          <mesh rotation-x={-Math.PI / 2} position-y={0.36}>
            <ringGeometry args={[0.72, 0.79, 64]} />
            <meshBasicMaterial color={AMBER} transparent opacity={0.85} />
          </mesh>
        ) : null}
        {/* Faces the musicians (-z); the audience sees its back. */}
        <group position-y={0.35} rotation-y={Math.PI}>
          <mesh position-y={0.85}>
            <capsuleGeometry args={[0.27, 0.6, 6, 16]} />
            <meshStandardMaterial ref={bodyMat} color="#1c1714" emissive={AMBER} emissiveIntensity={0.06} roughness={0.5} />
          </mesh>
          <mesh position-y={1.5}>
            <sphereGeometry args={[0.21, 24, 16]} />
            <meshStandardMaterial color="#e8d8c0" roughness={0.6} />
          </mesh>
          <group ref={arm} position={[-0.3, 1.25, 0]} rotation-x={0.9}>
            <mesh position-y={0.2}>
              <cylinderGeometry args={[0.05, 0.05, 0.42]} />
              <meshStandardMaterial color="#1c1714" />
            </mesh>
            <mesh position-y={0.62}>
              <cylinderGeometry args={[0.011, 0.011, 0.5]} />
              <meshStandardMaterial color="#ffffff" emissive="#ffe2a8" emissiveIntensity={1} />
            </mesh>
          </group>
        </group>
        <mesh position-y={1.2} visible={false}>
          <cylinderGeometry args={[0.8, 0.8, 2.4]} />
        </mesh>
      </group>
    </>
  );
}
