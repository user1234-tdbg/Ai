import React, { useEffect, useId, useRef } from 'react';
import type { LiveVoiceStatus } from '../lib/liveVoice.ts';

interface TdbgAlphaVoiceAvatarProps {
  status: LiveVoiceStatus;
  levelsRef: React.MutableRefObject<{ input: number; output: number; smooth: number }>;
  className?: string;
}

const MOUTH_BAR_WEIGHTS = [0.46, 0.78, 0.96, 1.0, 0.94, 0.74, 0.44];
const MOUTH_BAR_X = [116, 120.5, 125, 129.5, 134, 138.5, 143];

interface ArmPose {
  shoulder: number;
  elbow: number;
  wrist: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function setTransform(el: Element | null, value: string): void {
  if (el && (el as SVGElement | HTMLElement).style) {
    (el as SVGElement | HTMLElement).style.transform = value;
  }
}

/**
 * Full-body standing humanoid TDBG ALPHA presenter (head to feet).
 * Uses real-time speech-envelope beat detection so gestures are concise, repeatable,
 * grounded on planted feet, and tightly synchronized with live spoken explanations.
 * Zero React re-renders per frame — driven purely via GPU-composited transforms.
 */
export const TdbgAlphaVoiceAvatar = React.memo(function TdbgAlphaVoiceAvatar({
  status,
  levelsRef,
  className = '',
}: TdbgAlphaVoiceAvatarProps) {
  const uid = useId().replace(/:/g, '');

  const upperBodyRef = useRef<SVGGElement | null>(null);
  const torsoGroupRef = useRef<SVGGElement | null>(null);
  const headGroupRef = useRef<SVGGElement | null>(null);
  const browLeftRef = useRef<SVGPathElement | null>(null);
  const browRightRef = useRef<SVGPathElement | null>(null);
  const pupilLeftRef = useRef<SVGGElement | null>(null);
  const pupilRightRef = useRef<SVGGElement | null>(null);

  // Arms & hands
  const leftShoulderRef = useRef<SVGGElement | null>(null);
  const leftElbowRef = useRef<SVGGElement | null>(null);
  const leftWristRef = useRef<SVGGElement | null>(null);
  const rightShoulderRef = useRef<SVGGElement | null>(null);
  const rightElbowRef = useRef<SVGGElement | null>(null);
  const rightWristRef = useRef<SVGGElement | null>(null);

  // Subtle grounded legs & pelvis weight transfer
  const leftLegRef = useRef<SVGGElement | null>(null);
  const rightLegRef = useRef<SVGGElement | null>(null);
  const leftFootRef = useRef<SVGGElement | null>(null);
  const rightFootRef = useRef<SVGGElement | null>(null);

  // Audio-reactive studio elements
  const haloRef = useRef<HTMLDivElement | null>(null);
  const floorShadowRef = useRef<SVGEllipseElement | null>(null);
  const coreRef = useRef<SVGPathElement | null>(null);
  const leftWave1Ref = useRef<SVGPathElement | null>(null);
  const leftWave2Ref = useRef<SVGPathElement | null>(null);
  const rightWave1Ref = useRef<SVGPathElement | null>(null);
  const rightWave2Ref = useRef<SVGPathElement | null>(null);
  const mouthBarsRef = useRef<Array<SVGRectElement | null>>([]);
  const irisLeftRef = useRef<SVGEllipseElement | null>(null);
  const irisRightRef = useRef<SVGEllipseElement | null>(null);

  const statusRef = useRef<LiveVoiceStatus>(status);
  statusRef.current = status;

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId: number | null = null;
    let phase = 0;
    let frameCount = 0;

    // Smoothed kinematic state
    // (In SVG coords, +deg = clockwise. Left arm out = +shoulder, Right arm out = -shoulder.)
    const leftArm: ArmPose = { shoulder: 12, elbow: -18, wrist: -4 };
    const rightArm: ArmPose = { shoulder: -12, elbow: 18, wrist: 4 };
    let headTilt = 0;
    let headNod = 0;
    let browLift = 0;
    let bodyDropY = 0;
    let gazeX = 0;
    let gazeY = 0;
    let targetGazeX = 0;
    let targetGazeY = 0;
    let nextGazeChange = 85;

    // Speech-synchronized beat & phrase tracker
    let prevVoice = 0;
    let beatPulse = 0; // sharp vigorous emphasis stroke triggered on each vocal peak
    let lastBeatFrame = -20;
    let phraseCount = 0;
    let nextPhraseSwitch = 90;
    let beatSide: 1 | -1 = 1;

    const tick = () => {
      frameCount += 1;

      const st = statusRef.current;
      const lv = levelsRef.current;

      const isSpeaking = st === 'speaking';
      const isListening = st === 'listening';
      const isMuted = st === 'muted';
      const isConnecting = st === 'connecting';
      const isError = st === 'error';

      // Faster, punchier continuous cadence while actively speaking
      phase += isSpeaking ? 0.115 : 0.062;

      const rawVoice = isSpeaking ? Math.min(1, lv.output * 1.55) : 0;
      const rawUser = isListening ? Math.min(1, lv.input * 1.35) : 0;

      // Fast attack, energetic sustained envelope synchronized to live speech
      const targetEnergy = isSpeaking
        ? Math.max(0.32, rawVoice)
        : isListening
        ? rawUser
        : isConnecting
        ? 0.08
        : 0;
      const smoothRate = targetEnergy > lv.smooth ? 0.42 : 0.2;
      lv.smooth += (targetEnergy - lv.smooth) * smoothRate;
      const energy = Math.min(1, lv.smooth);

      if (isSpeaking) {
        // Trigger a sharp vigorous emphasis beat on every vocal rising edge
        const rising = rawVoice - prevVoice > 0.055 && rawVoice > 0.14;
        if ((rising && frameCount - lastBeatFrame >= 12) || frameCount - lastBeatFrame >= 28) {
          beatPulse = Math.max(beatPulse, 0.72 + Math.min(0.45, rawVoice * 0.6));
          lastBeatFrame = frameCount;
          beatSide = beatSide === 1 ? -1 : 1;
        }
        // Keep cycling crisply across 4 energetic explanation gestures throughout the reply
        if (frameCount >= nextPhraseSwitch) {
          phraseCount = (phraseCount + 1) % 4;
          nextPhraseSwitch = frameCount + 75 + ((frameCount * 19) % 45);
        }
      }
      prevVoice = rawVoice;
      beatPulse *= 0.85;

      // Attentive eye contact straight ahead with brief lively glances while speaking
      if (frameCount >= nextGazeChange) {
        if (isSpeaking) {
          const r = (frameCount * 13) % 10;
          targetGazeX = r < 5 ? 0 : r < 8 ? 1.15 : -1.15;
          targetGazeY = r === 9 ? -0.35 : 0;
          nextGazeChange = frameCount + 60 + ((frameCount * 17) % 45);
        } else {
          targetGazeX = 0;
          targetGazeY = 0;
          nextGazeChange = frameCount + 95;
        }
      }
      gazeX = lerp(gazeX, targetGazeX, 0.1);
      gazeY = lerp(gazeY, targetGazeY, 0.1);

      // Default strictly upright, proud standing stance
      let lTarget: ArmPose = { shoulder: 10, elbow: -14, wrist: -4 };
      let rTarget: ArmPose = { shoulder: -10, elbow: 14, wrist: 4 };
      let tHeadTilt = 0;
      let tHeadNod = 0;
      let tBrowLift = 0;
      let tDropY = 0;

      if (!prefersReduced) {
        if (isSpeaking) {
          // Continuous vigorous motion modulated tightly by real voice amplitude + emphasis beats
          const fastA = Math.sin(phase * 1.9);
          const fastB = Math.cos(phase * 1.55);
          const drive = 0.65 + energy * 0.85 + beatPulse * 0.55;
          const punch = beatPulse * (0.85 + energy * 0.6);

          if (phraseCount === 0) {
            // 1. Vigorous double open-palm explanation (both arms sweeping & pumping with speech)
            lTarget = {
              shoulder: 34 + drive * 12 + fastA * 10,
              elbow: -116 - punch * 24 - fastB * 18,
              wrist: -24 - fastA * 22 - punch * 18,
            };
            rTarget = {
              shoulder: -34 - drive * 12 - fastB * 10,
              elbow: 116 + punch * 24 + fastA * 18,
              wrist: 24 + fastB * 22 + punch * 18,
            };
          } else if (phraseCount === 1) {
            // 2. Vigorous right-hand emphasis projection + active countering left hand
            lTarget = {
              shoulder: 26 + fastB * 9 + punch * 6,
              elbow: -96 - fastA * 18 - punch * 10,
              wrist: -18 - fastB * 16,
            };
            rTarget = {
              shoulder: -46 - drive * 10 + fastA * 8,
              elbow: -84 - fastA * 22 + punch * 20,
              wrist: 16 + fastA * 26 + punch * 18,
            };
          } else if (phraseCount === 2) {
            // 3. Rapid alternating presenter cadence (strictly synced opposite-phase beats)
            const swing = Math.sin(phase * 2.15);
            lTarget = {
              shoulder: 36 + swing * 16 + punch * 8 * (beatSide === 1 ? 1 : -0.4),
              elbow: -108 - swing * 24 - punch * 14 * (beatSide === 1 ? 1 : 0.2),
              wrist: -22 - swing * 22 - beatSide * punch * 14,
            };
            rTarget = {
              shoulder: -36 + swing * 16 - punch * 8 * (beatSide === -1 ? 1 : -0.4),
              elbow: 108 - swing * 24 + punch * 14 * (beatSide === -1 ? 1 : 0.2),
              wrist: 22 - swing * 22 + beatSide * punch * 14,
            };
          } else {
            // 4. Vigorous left-hand emphasis projection + active countering right hand
            lTarget = {
              shoulder: 46 + drive * 10 - fastB * 8,
              elbow: 84 + fastB * 22 - punch * 20,
              wrist: -16 - fastB * 26 - punch * 18,
            };
            rTarget = {
              shoulder: -26 - fastA * 9 - punch * 6,
              elbow: 96 + fastB * 18 + punch * 10,
              wrist: 18 + fastA * 16,
            };
          }

          // Crisp vertical speech-synced nod + expressive eyebrows (NO slouch/lean!)
          tHeadNod = punch * 2.8 + fastA * 1.1;
          tHeadTilt = fastB * 1.2;
          tBrowLift = -punch * 1.9 - energy * 0.9;
          tDropY = Math.sin(phase * 1.9) * 0.8 + punch * 0.9;
        } else if (isListening) {
          const userTalking = rawUser > 0.08;
          const breath = Math.sin(phase * 0.55);
          lTarget = {
            shoulder: 10 + breath * 0.8,
            elbow: -16 - (userTalking ? rawUser * 14 : 0),
            wrist: -4,
          };
          rTarget = {
            shoulder: -10 - breath * 0.8,
            elbow: 16 + (userTalking ? rawUser * 14 : 0),
            wrist: 4,
          };
          tHeadTilt = 0;
          tHeadNod = userTalking ? Math.sin(phase * 1.9) * (1.2 + rawUser * 2.0) : 0;
          tBrowLift = userTalking ? -1.0 : -0.15;
          tDropY = breath * 0.5;
        } else if (isConnecting) {
          // Energetic upright greeting wave beside head
          const wave = Math.sin(phase * 3.8);
          lTarget = { shoulder: 10, elbow: -14, wrist: -4 };
          rTarget = {
            shoulder: -64,
            elbow: -74 + wave * 16,
            wrist: wave * 24,
          };
          tHeadTilt = 0;
          tHeadNod = Math.sin(phase * 1.6) * 0.8;
          tBrowLift = -0.4;
        } else if (isError) {
          lTarget = { shoulder: 28, elbow: 74, wrist: -16 };
          rTarget = { shoulder: -28, elbow: -74, wrist: 16 };
          tHeadTilt = 0;
          tBrowLift = -0.7;
        } else if (isMuted) {
          lTarget = { shoulder: 10, elbow: -12, wrist: -3 };
          rTarget = { shoulder: -10, elbow: 12, wrist: 3 };
          tHeadNod = 0;
        }
      }

      // Snappy vigorous response while speaking, crisp return when idle
      const kShoulder = isSpeaking ? 0.24 : 0.1;
      const kElbow = isSpeaking ? 0.28 : 0.11;
      const kWrist = isSpeaking ? 0.34 : 0.13;

      leftArm.shoulder = lerp(leftArm.shoulder, lTarget.shoulder, kShoulder);
      leftArm.elbow = lerp(leftArm.elbow, lTarget.elbow, kElbow);
      leftArm.wrist = lerp(leftArm.wrist, lTarget.wrist, kWrist);

      rightArm.shoulder = lerp(rightArm.shoulder, rTarget.shoulder, kShoulder);
      rightArm.elbow = lerp(rightArm.elbow, rTarget.elbow, kElbow);
      rightArm.wrist = lerp(rightArm.wrist, rTarget.wrist, kWrist);

      headTilt = lerp(headTilt, tHeadTilt, 0.18);
      headNod = lerp(headNod, tHeadNod, 0.28);
      browLift = lerp(browLift, tBrowLift, 0.28);
      bodyDropY = lerp(bodyDropY, tDropY, 0.22);

      // Apply arm & hand transforms
      setTransform(leftShoulderRef.current, `rotate(${leftArm.shoulder.toFixed(2)}deg)`);
      setTransform(leftElbowRef.current, `rotate(${leftArm.elbow.toFixed(2)}deg)`);
      setTransform(leftWristRef.current, `rotate(${leftArm.wrist.toFixed(2)}deg)`);

      setTransform(rightShoulderRef.current, `rotate(${rightArm.shoulder.toFixed(2)}deg)`);
      setTransform(rightElbowRef.current, `rotate(${rightArm.elbow.toFixed(2)}deg)`);
      setTransform(rightWristRef.current, `rotate(${rightArm.wrist.toFixed(2)}deg)`);

      // Strictly upright torso — zero leaning or lateral sway, only crisp vertical speech pulse & breathing
      setTransform(
        upperBodyRef.current,
        `translate3d(0px, ${bodyDropY.toFixed(2)}px, 0)`
      );
      if (torsoGroupRef.current && !prefersReduced) {
        const breathY = 1 + Math.sin(phase * 0.9) * 0.009 + energy * 0.008;
        torsoGroupRef.current.style.transform = `scaleY(${breathY.toFixed(4)})`;
      }

      // Legs and feet remain strictly straight, symmetrical, and firmly planted flat on the floor
      setTransform(leftLegRef.current, 'rotate(0deg)');
      setTransform(rightLegRef.current, 'rotate(0deg)');
      setTransform(leftFootRef.current, 'rotate(0deg)');
      setTransform(rightFootRef.current, 'rotate(0deg)');

      // Centered crisp floor shadow
      if (floorShadowRef.current) {
        floorShadowRef.current.setAttribute('cx', '130');
        floorShadowRef.current.setAttribute('rx', (58 + energy * 3 + beatPulse * 2).toFixed(1));
      }

      // Head nod, tilt, brows, and gaze
      setTransform(headGroupRef.current, `translate3d(0, ${headNod.toFixed(2)}px, 0) rotate(${headTilt.toFixed(2)}deg)`);
      setTransform(browLeftRef.current, `translate3d(0, ${browLift.toFixed(2)}px, 0)`);
      setTransform(browRightRef.current, `translate3d(0, ${browLift.toFixed(2)}px, 0)`);
      setTransform(pupilLeftRef.current, `translate3d(${gazeX.toFixed(2)}px, ${gazeY.toFixed(2)}px, 0)`);
      setTransform(pupilRightRef.current, `translate3d(${gazeX.toFixed(2)}px, ${gazeY.toFixed(2)}px, 0)`);

      // Ambient studio backdrop glow behind presenter
      if (haloRef.current) {
        const haloScale = prefersReduced ? 1 : 1 + energy * 0.18;
        const haloOp = isMuted ? 0.14 : isConnecting ? 0.22 + Math.sin(phase * 1.1) * 0.06 : 0.2 + energy * 0.36;
        haloRef.current.style.transform = `scale(${haloScale.toFixed(3)})`;
        haloRef.current.style.opacity = `${Math.max(0.08, Math.min(0.68, haloOp)).toFixed(2)}`;
      }

      // Real-time lip-sync equalizer mouth bars
      for (let i = 0; i < MOUTH_BAR_WEIGHTS.length; i++) {
        const bar = mouthBarsRef.current[i];
        if (!bar) continue;
        const weight = MOUTH_BAR_WEIGHTS[i];
        let hNorm = 0.14;
        if (isSpeaking) {
          const wave = 0.5 + 0.5 * Math.sin(phase * 4.2 + i * 0.95);
          const harmonic = 0.62 + 0.38 * Math.cos(phase * 2.9 - i * 1.3);
          hNorm = 0.18 + energy * weight * wave * harmonic * 1.2;
        } else if (isListening && rawUser > 0.03) {
          const wave = 0.55 + 0.45 * Math.sin(phase * 2.9 + i * 0.7);
          hNorm = 0.15 + Math.min(0.65, rawUser) * weight * wave;
        } else if (isConnecting) {
          const shimmer = 0.5 + 0.5 * Math.sin(phase * 2.0 - i * 0.55);
          hNorm = 0.14 + shimmer * 0.2 * weight;
        } else if (isMuted) {
          hNorm = 0.09;
        } else {
          hNorm = 0.16 + Math.sin(phase * 0.65 + i * 0.35) * 0.03 * weight;
        }
        const barH = Math.max(1.6, Math.min(10.6, hNorm * 10.4));
        bar.setAttribute('y', (72.2 - barH / 2).toFixed(2));
        bar.setAttribute('height', barH.toFixed(2));
      }

      // Expressive iris size
      const eyeRx = isMuted ? 3.2 : 3.9 + energy * 0.48;
      const eyeRy = isMuted ? 1.1 : 2.35 + energy * 0.32;
      if (irisLeftRef.current) {
        irisLeftRef.current.setAttribute('rx', eyeRx.toFixed(2));
        irisLeftRef.current.setAttribute('ry', eyeRy.toFixed(2));
      }
      if (irisRightRef.current) {
        irisRightRef.current.setAttribute('rx', eyeRx.toFixed(2));
        irisRightRef.current.setAttribute('ry', eyeRy.toFixed(2));
      }

      // Chest hexagonal resonator
      if (coreRef.current) {
        coreRef.current.style.opacity = (isMuted ? 0.25 : 0.45 + energy * 0.52).toFixed(2);
      }

      // Ear acoustic arcs
      const wave1Op = isMuted ? 0 : Math.min(0.95, (isSpeaking || isListening ? 0.12 : 0.04) + energy * 0.85);
      const wave2Op = isMuted ? 0 : Math.min(0.85, Math.max(0, (energy - 0.12) * 0.95));
      const wavePulse = prefersReduced ? 0 : Math.sin(phase * 2.6) * energy * 1.6;

      if (leftWave1Ref.current) {
        leftWave1Ref.current.style.opacity = wave1Op.toFixed(2);
        leftWave1Ref.current.style.transform = `translate3d(${(-wavePulse).toFixed(2)}px, 0, 0)`;
      }
      if (rightWave1Ref.current) {
        rightWave1Ref.current.style.opacity = wave1Op.toFixed(2);
        rightWave1Ref.current.style.transform = `translate3d(${wavePulse.toFixed(2)}px, 0, 0)`;
      }
      if (leftWave2Ref.current) {
        leftWave2Ref.current.style.opacity = wave2Op.toFixed(2);
        leftWave2Ref.current.style.transform = `translate3d(${(-wavePulse * 1.8).toFixed(2)}px, 0, 0)`;
      }
      if (rightWave2Ref.current) {
        rightWave2Ref.current.style.opacity = wave2Op.toFixed(2);
        rightWave2Ref.current.style.transform = `translate3d(${(wavePulse * 1.8).toFixed(2)}px, 0, 0)`;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [levelsRef]);

  const accentColor =
    status === 'error'
      ? '#EF4444'
      : status === 'muted'
      ? '#9CA3AF'
      : status === 'speaking'
      ? '#38BDF8'
      : status === 'listening'
      ? '#10A37F'
      : '#64748B';

  const haloGradient =
    status === 'error'
      ? 'radial-gradient(circle, rgba(239,68,68,0.30) 0%, rgba(239,68,68,0.06) 50%, transparent 74%)'
      : status === 'muted'
      ? 'radial-gradient(circle, rgba(148,163,184,0.18) 0%, transparent 70%)'
      : status === 'speaking'
      ? 'radial-gradient(circle, rgba(56,189,248,0.30) 0%, rgba(14,165,233,0.10) 50%, transparent 74%)'
      : status === 'listening'
      ? 'radial-gradient(circle, rgba(16,163,127,0.26) 0%, rgba(56,189,248,0.08) 50%, transparent 74%)'
      : 'radial-gradient(circle, rgba(100,116,139,0.20) 0%, transparent 70%)';

  const shellGradId = `va-shell-${uid}`;
  const sideShadowId = `va-shadow-${uid}`;
  const chestGradId = `va-chest-${uid}`;
  const limbGradId = `va-limb-${uid}`;
  const neckGradId = `va-neck-${uid}`;
  const panelGradId = `va-panel-${uid}`;
  const visorBgId = `va-visor-${uid}`;
  const helmetBandId = `va-band-${uid}`;
  const pauldronGradId = `va-pauldron-${uid}`;
  const footGradId = `va-foot-${uid}`;

  return (
    <div
      className={`relative flex items-center justify-center select-none ${className}`}
      aria-label="Robot complet TDBG Alpha animé avec bras, mains et pieds"
    >
      {/* Subtle studio ambient glow behind full standing robot */}
      <div
        ref={haloRef}
        className="pointer-events-none absolute h-[320px] w-[280px] rounded-full blur-3xl transition-[background] duration-500 sm:h-[380px] sm:w-[340px]"
        style={{ background: haloGradient, opacity: 0.22, willChange: 'transform, opacity' }}
      />

      {/* Full-body standing humanoid TDBG ALPHA (head to feet) */}
      <svg
        viewBox="0 0 260 326"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="relative z-10 h-[328px] w-auto max-h-[54dvh] max-w-[92vw] overflow-visible drop-shadow-[0_18px_32px_rgba(15,23,42,0.16)] dark:drop-shadow-[0_22px_38px_rgba(0,0,0,0.55)] sm:h-[388px] lg:h-[432px]"
      >
        <defs>
          <linearGradient id={shellGradId} x1="100" y1="20" x2="160" y2="86" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F8FAFC" />
            <stop offset="30%" stopColor="#DCE3EB" />
            <stop offset="70%" stopColor="#AEB9C6" />
            <stop offset="100%" stopColor="#727E8C" />
          </linearGradient>

          <linearGradient id={sideShadowId} x1="100" y1="42" x2="160" y2="78" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#475569" stopOpacity="0.28" />
            <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0" />
            <stop offset="100%" stopColor="#1E293B" stopOpacity="0.34" />
          </linearGradient>

          <linearGradient id={chestGradId} x1="130" y1="88" x2="130" y2="178" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#E4E9F0" />
            <stop offset="48%" stopColor="#BAC4D0" />
            <stop offset="100%" stopColor="#5D6979" />
          </linearGradient>

          <linearGradient id={limbGradId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#E2E8F0" />
            <stop offset="50%" stopColor="#B8C2CE" />
            <stop offset="100%" stopColor="#6D7A8A" />
          </linearGradient>

          <linearGradient id={pauldronGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#B8C2CE" />
            <stop offset="100%" stopColor="#647080" />
          </linearGradient>

          <linearGradient id={neckGradId} x1="116" y1="76" x2="144" y2="96" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1E293B" />
            <stop offset="50%" stopColor="#334155" />
            <stop offset="100%" stopColor="#0F172A" />
          </linearGradient>

          <linearGradient id={panelGradId} x1="130" y1="26" x2="158" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="100%" stopColor="#0F172A" />
          </linearGradient>

          <linearGradient id={visorBgId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0B1120" />
            <stop offset="100%" stopColor="#1E293B" />
          </linearGradient>

          <linearGradient id={helmetBandId} x1="86" y1="5" x2="174" y2="23" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1F2937" />
            <stop offset="50%" stopColor="#0B1120" />
            <stop offset="100%" stopColor="#1F2937" />
          </linearGradient>

          <linearGradient id={footGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#CBD5E1" />
            <stop offset="65%" stopColor="#64748B" />
            <stop offset="100%" stopColor="#1E293B" />
          </linearGradient>
        </defs>

        {/* Grounded studio floor shadow */}
        <ellipse ref={floorShadowRef} cx="130" cy="316" rx="58" ry="6.5" fill="#0F172A" fillOpacity="0.18" />

        {/* ===== FULL PLANTED LEFT LEG & FOOT ===== */}
        <g
          ref={leftLegRef}
          style={{ transformOrigin: '108px 186px', transformBox: 'view-box', willChange: 'transform' }}
        >
          {/* Hip ball joint */}
          <circle cx="109" cy="186" r="8.5" fill="#1E293B" stroke="#475569" strokeWidth="1.2" />
          {/* Thigh armor */}
          <path
            d="M97 188 L121 188 L119 242 L99 242 Z"
            fill={`url(#${limbGradId})`}
            stroke="#475569"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          <line x1="103" y1="194" x2="103" y2="236" stroke="#F8FAFC" strokeWidth="1.15" strokeOpacity="0.45" strokeLinecap="round" />
          {/* Knee joint */}
          <rect x="97.5" y="239" width="23" height="11" rx="5.5" fill="#1E293B" stroke="#64748B" strokeWidth="1.1" />
          <circle cx="109" cy="244.5" r="2.2" fill={accentColor} fillOpacity="0.65" style={{ transition: 'fill 300ms ease' }} />
          {/* Shin / lower leg */}
          <path
            d="M99 249 L119 249 L117 297 L101 297 Z"
            fill={`url(#${limbGradId})`}
            stroke="#475569"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path d="M102 273 L116 273" stroke="#64748B" strokeWidth="0.9" strokeOpacity="0.55" />
          {/* Ankle joint */}
          <circle cx="109" cy="298" r="6" fill="#1E293B" stroke="#64748B" strokeWidth="1.05" />
          {/* Planted sculpted left foot */}
          <g
            ref={leftFootRef}
            style={{ transformOrigin: '109px 308px', transformBox: 'view-box', willChange: 'transform' }}
          >
            <path
              d="M94 301 L119 301 L122 311 C122 313 120.5 314.5 118 314.5 L87 314.5 C84 314.5 82.5 312.5 83.2 310 C84.5 305 88.5 301 94 301 Z"
              fill={`url(#${footGradId})`}
              stroke="#334155"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <rect x="85" y="312.2" width="35" height="2.6" rx="1.3" fill="#0F172A" />
          </g>
        </g>

        {/* ===== FULL PLANTED RIGHT LEG & FOOT ===== */}
        <g
          ref={rightLegRef}
          style={{ transformOrigin: '152px 186px', transformBox: 'view-box', willChange: 'transform' }}
        >
          {/* Hip ball joint */}
          <circle cx="151" cy="186" r="8.5" fill="#1E293B" stroke="#475569" strokeWidth="1.2" />
          {/* Thigh armor */}
          <path
            d="M139 188 L163 188 L161 242 L141 242 Z"
            fill={`url(#${limbGradId})`}
            stroke="#475569"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          <line x1="157" y1="194" x2="157" y2="236" stroke="#F8FAFC" strokeWidth="1.15" strokeOpacity="0.45" strokeLinecap="round" />
          {/* Knee joint */}
          <rect x="139.5" y="239" width="23" height="11" rx="5.5" fill="#1E293B" stroke="#64748B" strokeWidth="1.1" />
          <circle cx="151" cy="244.5" r="2.2" fill={accentColor} fillOpacity="0.65" style={{ transition: 'fill 300ms ease' }} />
          {/* Shin / lower leg */}
          <path
            d="M141 249 L161 249 L159 297 L143 297 Z"
            fill={`url(#${limbGradId})`}
            stroke="#475569"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path d="M144 273 L158 273" stroke="#64748B" strokeWidth="0.9" strokeOpacity="0.55" />
          {/* Ankle joint */}
          <circle cx="151" cy="298" r="6" fill="#1E293B" stroke="#64748B" strokeWidth="1.05" />
          {/* Planted sculpted right foot */}
          <g
            ref={rightFootRef}
            style={{ transformOrigin: '151px 308px', transformBox: 'view-box', willChange: 'transform' }}
          >
            <path
              d="M141 301 L166 301 C171.5 301 175.5 305 176.8 310 C177.5 312.5 176 314.5 173 314.5 L142 314.5 C139.5 314.5 138 313 138 311 Z"
              fill={`url(#${footGradId})`}
              stroke="#334155"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <rect x="140" y="312.2" width="35" height="2.6" rx="1.3" fill="#0F172A" />
          </g>
        </g>

        {/* Pelvis armor plate */}
        <path
          d="M100 172 L160 172 L163 185 C154 192 140 192 135 190 L130 193 L125 190 C120 192 106 192 97 185 Z"
          fill={`url(#${chestGradId})`}
          stroke="#475569"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <line x1="130" y1="174" x2="130" y2="191" stroke="#475569" strokeWidth="0.9" strokeOpacity="0.6" />

        {/* ===== UPPER BODY (subtle human weight shift & breath) ===== */}
        <g
          ref={upperBodyRef}
          style={{ transformOrigin: '130px 176px', transformBox: 'view-box', willChange: 'transform' }}
        >
          {/* Torso & Waist */}
          <g
            ref={torsoGroupRef}
            style={{ transformOrigin: '130px 174px', transformBox: 'view-box', willChange: 'transform' }}
          >
            {/* Tapered abdominal core */}
            <path
              d="M102 145 L158 145 L153 174 C146 178 114 178 107 174 Z"
              fill="#1E293B"
              stroke="#475569"
              strokeWidth="1.2"
            />
            <path d="M105 154 Q130 158 155 154 M106 164 Q130 168 154 164" stroke="#64748B" strokeWidth="1" opacity="0.65" fill="none" />
            <rect x="121" y="148" width="18" height="24" rx="4" fill="#334155" stroke="#64748B" strokeWidth="0.9" />

            {/* Sculpted chest armor bust */}
            <path
              d="M88 101 C90 93 105 89 130 89 C155 89 170 93 172 101 L166 144 C156 151 104 151 94 144 Z"
              fill={`url(#${chestGradId})`}
              stroke="#475569"
              strokeWidth="1.4"
            />
            <path
              d="M102 93 C112 101 121 104 130 104 C139 104 148 101 158 93"
              stroke="#64748B"
              strokeWidth="1.25"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d="M106 146 L109 106 M154 146 L151 106"
              stroke="#64748B"
              strokeWidth="1"
              strokeOpacity="0.6"
              strokeLinecap="round"
            />
            <path d="M94 128 Q130 136 166 128" stroke="#64748B" strokeWidth="0.9" strokeOpacity="0.45" fill="none" />

            {/* Hexagonal chest resonator */}
            <path
              d="M130 106 L138.5 110.7 L138.5 119 L130 123 L121.5 119 L121.5 110.7 Z"
              fill="#0F172A"
              stroke="#64748B"
              strokeWidth="1.15"
            />
            <path
              ref={coreRef}
              d="M130 109.5 L135 112.3 L135 117.3 L130 119.7 L125 117.3 L125 112.3 Z"
              fill={accentColor}
              fillOpacity="0.72"
              stroke="#E2E8F0"
              strokeWidth="0.6"
              style={{ opacity: 0.48, transition: 'fill 300ms ease' }}
            />

            {/* Shoulder pauldrons */}
            <path
              d="M76 108 C77 93 86 88 102 89 L98 112 Z"
              fill={`url(#${pauldronGradId})`}
              stroke="#475569"
              strokeWidth="1.25"
            />
            <path
              d="M184 108 C183 93 174 88 158 89 L162 112 Z"
              fill={`url(#${pauldronGradId})`}
              stroke="#475569"
              strokeWidth="1.25"
            />
          </g>

          {/* Articulated mechanical neck */}
          <path
            d="M117 77 L143 77 L146 94 C139 97.5 121 97.5 114 94 Z"
            fill={`url(#${neckGradId})`}
            stroke="#475569"
            strokeWidth="1.1"
          />
          <path d="M116 83 Q130 85.2 144 83 M115 88 Q130 90.2 145 88" stroke="#64748B" strokeWidth="1" fill="none" />
          <line x1="119" y1="78" x2="116.5" y2="94" stroke="#94A3B8" strokeWidth="1.1" strokeOpacity="0.6" />
          <line x1="141" y1="78" x2="143.5" y2="94" stroke="#94A3B8" strokeWidth="1.1" strokeOpacity="0.6" />

          {/* Moving Head Group */}
          <g
            ref={headGroupRef}
            style={{ transformOrigin: '130px 76px', transformBox: 'view-box', willChange: 'transform' }}
          >
            {/* Ear acoustic wave arcs */}
            <path
              ref={leftWave1Ref}
              d="M87.5 47 C83.8 53 83.8 61 87.5 67"
              stroke={accentColor}
              strokeWidth="1.7"
              strokeLinecap="round"
              fill="none"
              style={{ opacity: 0, transition: 'stroke 300ms ease', willChange: 'transform, opacity' }}
            />
            <path
              ref={leftWave2Ref}
              d="M82.5 42 C77 51 77 63 82.5 72"
              stroke={accentColor}
              strokeWidth="1.35"
              strokeLinecap="round"
              fill="none"
              style={{ opacity: 0, transition: 'stroke 300ms ease', willChange: 'transform, opacity' }}
            />
            <path
              ref={rightWave1Ref}
              d="M172.5 47 C176.2 53 176.2 61 172.5 67"
              stroke={accentColor}
              strokeWidth="1.7"
              strokeLinecap="round"
              fill="none"
              style={{ opacity: 0, transition: 'stroke 300ms ease', willChange: 'transform, opacity' }}
            />
            <path
              ref={rightWave2Ref}
              d="M177.5 42 C183 51 183 63 177.5 72"
              stroke={accentColor}
              strokeWidth="1.35"
              strokeLinecap="round"
              fill="none"
              style={{ opacity: 0, transition: 'stroke 300ms ease', willChange: 'transform, opacity' }}
            />

            {/* Ear audio modules */}
            <g>
              <rect x="92.5" y="45" width="9" height="23" rx="4.2" fill="#475569" stroke="#334155" strokeWidth="1.2" />
              <rect x="94.8" y="49.5" width="4" height="14" rx="2" fill="#94A3B8" opacity="0.65" />
              <circle cx="96.8" cy="56.5" r="1.8" fill={accentColor} style={{ transition: 'fill 300ms ease' }} />
            </g>
            <g>
              <rect x="158.5" y="45" width="9" height="23" rx="4.2" fill="#475569" stroke="#334155" strokeWidth="1.2" />
              <rect x="161.2" y="49.5" width="4" height="14" rx="2" fill="#94A3B8" opacity="0.65" />
              <circle cx="163.2" cy="56.5" r="1.8" fill={accentColor} style={{ transition: 'fill 300ms ease' }} />
            </g>

            {/* Head shell */}
            <path
              d="M100 48 C100 27 112.5 19.5 130 19.5 C147.5 19.5 160 27 160 48 C160 60 155.5 70 146.2 77.5 C140.5 82 135.5 84 130 84 C124.5 84 119.5 82 113.8 77.5 C104.5 70 100 60 100 48 Z"
              fill={`url(#${shellGradId})`}
              stroke="#475569"
              strokeWidth="1.5"
            />
            <path
              d="M100 48 C100 27 112.5 19.5 130 19.5 C147.5 19.5 160 27 160 48 C160 60 155.5 70 146.2 77.5 C140.5 82 135.5 84 130 84 C124.5 84 119.5 82 113.8 77.5 C104.5 70 100 60 100 48 Z"
              fill={`url(#${sideShadowId})`}
            />
            <path
              d="M107 34 C111 26.5 119 23.5 127 23.5"
              stroke="#FFFFFF"
              strokeWidth="1.6"
              strokeOpacity="0.62"
              strokeLinecap="round"
              fill="none"
            />

            {/* Right cranium neural slate inlay */}
            <path
              d="M130 21 C145 21.5 157.6 28.5 157.8 46 L157.8 49 L130 49 Z"
              fill={`url(#${panelGradId})`}
              stroke="#475569"
              strokeWidth="1.05"
            />
            <g strokeLinecap="round" fill="none" opacity="0.78">
              <path d="M133.5 28 Q141 24.5 146.5 30 Q151 33.5 149 40.5" stroke="#94A3B8" strokeWidth="1.2" />
              <path d="M133 36 Q139.5 33 143.2 38 Q146.8 42.5 154 41.5" stroke="#64748B" strokeWidth="1.15" />
              <path d="M136.5 44 Q144 41 150.5 45" stroke="#CBD5E1" strokeWidth="1.05" />
              <circle cx="141" cy="27.8" r="1.2" fill="#CBD5E1" />
              <circle cx="149.5" cy="38.8" r="1.2" fill="#94A3B8" />
              <circle cx="136.5" cy="39.8" r="1.05" fill="#94A3B8" />
            </g>

            {/* Face panel seams */}
            <path d="M104.5 40 Q116 36.5 130 37.8 Q144 36.5 155.5 40" stroke="#64748B" strokeWidth="0.95" strokeOpacity="0.65" fill="none" />
            <path d="M102.5 60 C109 71 118.5 76.5 130 76.5 C141.5 76.5 151 71 157.5 60" stroke="#64748B" strokeWidth="0.9" strokeOpacity="0.45" fill="none" />
            <line x1="130" y1="22" x2="130" y2="37.8" stroke="#475569" strokeWidth="0.9" strokeOpacity="0.55" />

            {/* Expressive brow ridges */}
            <path ref={browLeftRef} d="M107 48.5 L122.5 50.2" stroke="#334155" strokeWidth="1.65" strokeLinecap="round" style={{ willChange: 'transform' }} />
            <path ref={browRightRef} d="M153 48.5 L137.5 50.2" stroke="#334155" strokeWidth="1.65" strokeLinecap="round" style={{ willChange: 'transform' }} />

            {/* Humanoid blinking eyes with live gaze */}
            <g className="companion-eye">
              <rect x="107.2" y="51.2" width="15.4" height="7" rx="3.5" fill={`url(#${visorBgId})`} stroke="#475569" strokeWidth="0.85" />
              <g ref={pupilLeftRef} style={{ willChange: 'transform' }}>
                <ellipse ref={irisLeftRef} cx="114.9" cy="54.7" rx="3.9" ry="2.35" fill={accentColor} style={{ transition: 'fill 300ms ease' }} />
                <circle cx="114.9" cy="54.7" r="1.35" fill="#E0F2FE" opacity="0.88" />
                <circle cx="116" cy="53.9" r="0.7" fill="#FFFFFF" opacity="0.92" />
              </g>
            </g>
            <g className="companion-eye">
              <rect x="137.4" y="51.2" width="15.4" height="7" rx="3.5" fill={`url(#${visorBgId})`} stroke="#475569" strokeWidth="0.85" />
              <g ref={pupilRightRef} style={{ willChange: 'transform' }}>
                <ellipse ref={irisRightRef} cx="145.1" cy="54.7" rx="3.9" ry="2.35" fill={accentColor} style={{ transition: 'fill 300ms ease' }} />
                <circle cx="145.1" cy="54.7" r="1.35" fill="#E0F2FE" opacity="0.88" />
                <circle cx="146.2" cy="53.9" r="0.7" fill="#FFFFFF" opacity="0.92" />
              </g>
            </g>

            {/* Nose & cheek seams */}
            <path d="M130 53 L127.6 62.5 L132.4 62.5" stroke="#475569" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M104.5 62.5 L112 66.2 M155.5 62.5 L148 66.2" stroke="#64748B" strokeWidth="0.9" strokeOpacity="0.52" strokeLinecap="round" />

            {/* Acoustic lip-sync mouth visor */}
            <rect x="111.5" y="66.2" width="37" height="12" rx="6" fill={`url(#${visorBgId})`} stroke="#475569" strokeWidth="0.95" />
            {MOUTH_BAR_X.map((xPos, i) => (
              <rect
                key={xPos}
                ref={(el) => {
                  mouthBarsRef.current[i] = el;
                }}
                x={xPos - 1.15}
                y={71.4}
                width="2.3"
                height="1.8"
                rx="1.15"
                fill={status === 'muted' ? '#64748B' : accentColor}
                style={{ transition: 'fill 260ms ease' }}
              />
            ))}

            {/* Chin plate bevel */}
            <path d="M124.2 79.4 L135.8 79.4 L133 82.4 L127 82.4 Z" fill="#94A3B8" stroke="#475569" strokeWidth="0.8" opacity="0.72" />

            {/* Engraved crown plate: "TDBG ALPHA" */}
            <rect x="85.5" y="4" width="89" height="18.5" rx="9.25" fill={`url(#${helmetBandId})`} stroke="#64748B" strokeWidth="1.35" />
            <text
              x="130"
              y="16.4"
              textAnchor="middle"
              fill="#F8FAFC"
              fontSize="9.8"
              fontWeight="700"
              fontFamily="'Plus Jakarta Sans', system-ui, -apple-system, sans-serif"
              letterSpacing="1.1"
            >
              TDBG ALPHA
            </text>
          </g>

          {/* ===== ARTICULATED LEFT ARM & 5-FINGER HUMAN HAND ===== */}
          <g
            ref={leftShoulderRef}
            style={{ transformOrigin: '86px 104px', transformBox: 'view-box', willChange: 'transform' }}
          >
            <circle cx="86" cy="104" r="6.5" fill="#1E293B" stroke="#475569" strokeWidth="1.1" />
            <path d="M78 106 L92 106 L89.5 142 L74.5 142 Z" fill={`url(#${limbGradId})`} stroke="#475569" strokeWidth="1.2" strokeLinejoin="round" />
            <line x1="82" y1="111" x2="79.5" y2="137" stroke="#F8FAFC" strokeWidth="1" strokeOpacity="0.45" strokeLinecap="round" />

            <g
              ref={leftElbowRef}
              style={{ transformOrigin: '82px 142px', transformBox: 'view-box', willChange: 'transform' }}
            >
              <circle cx="82" cy="142" r="5.6" fill="#1E293B" stroke="#64748B" strokeWidth="1" />
              <path d="M75.5 144 L88.5 144 L86.5 174 L77.5 174 Z" fill={`url(#${limbGradId})`} stroke="#475569" strokeWidth="1.15" strokeLinejoin="round" />
              <path d="M78 158 L86 158" stroke="#64748B" strokeWidth="0.9" strokeOpacity="0.6" />

              <g
                ref={leftWristRef}
                style={{ transformOrigin: '82px 175px', transformBox: 'view-box', willChange: 'transform' }}
              >
                <rect x="77.5" y="172.5" width="9" height="4.8" rx="2.4" fill="#1E293B" stroke="#64748B" strokeWidth="0.9" />
                <path d="M74.5 177 C74.2 183 75 189 77.5 191.5 L86.8 191.5 C89.5 189 90.2 183 89.5 177 Z" fill="#CBD5E1" stroke="#475569" strokeWidth="1.1" strokeLinejoin="round" />
                <circle cx="82" cy="183.5" r="2.2" fill={accentColor} fillOpacity="0.6" style={{ transition: 'fill 300ms ease' }} />
                <path d="M88.5 178.5 L94.5 182.5 C96 183.5 95.4 186.2 93.4 185.8 L88.5 183.2 Z" fill="#DCE3EB" stroke="#475569" strokeWidth="1" strokeLinejoin="round" />
                <rect x="73.8" y="189.5" width="2.8" height="7.5" rx="1.4" fill="#DCE3EB" stroke="#475569" strokeWidth="0.85" />
                <rect x="77.3" y="190.5" width="3.0" height="9.2" rx="1.5" fill="#DCE3EB" stroke="#475569" strokeWidth="0.85" />
                <rect x="81.1" y="190.8" width="3.0" height="10.0" rx="1.5" fill="#DCE3EB" stroke="#475569" strokeWidth="0.85" />
                <rect x="84.9" y="190.2" width="2.9" height="8.8" rx="1.45" fill="#DCE3EB" stroke="#475569" strokeWidth="0.85" />
              </g>
            </g>
          </g>

          {/* ===== ARTICULATED RIGHT ARM & 5-FINGER HUMAN HAND ===== */}
          <g
            ref={rightShoulderRef}
            style={{ transformOrigin: '174px 104px', transformBox: 'view-box', willChange: 'transform' }}
          >
            <circle cx="174" cy="104" r="6.5" fill="#1E293B" stroke="#475569" strokeWidth="1.1" />
            <path d="M168 106 L182 106 L185.5 142 L170.5 142 Z" fill={`url(#${limbGradId})`} stroke="#475569" strokeWidth="1.2" strokeLinejoin="round" />
            <line x1="178" y1="111" x2="180.5" y2="137" stroke="#F8FAFC" strokeWidth="1" strokeOpacity="0.45" strokeLinecap="round" />

            <g
              ref={rightElbowRef}
              style={{ transformOrigin: '178px 142px', transformBox: 'view-box', willChange: 'transform' }}
            >
              <circle cx="178" cy="142" r="5.6" fill="#1E293B" stroke="#64748B" strokeWidth="1" />
              <path d="M171.5 144 L184.5 144 L182.5 174 L173.5 174 Z" fill={`url(#${limbGradId})`} stroke="#475569" strokeWidth="1.15" strokeLinejoin="round" />
              <path d="M174 158 L182 158" stroke="#64748B" strokeWidth="0.9" strokeOpacity="0.6" />

              <g
                ref={rightWristRef}
                style={{ transformOrigin: '178px 175px', transformBox: 'view-box', willChange: 'transform' }}
              >
                <rect x="173.5" y="172.5" width="9" height="4.8" rx="2.4" fill="#1E293B" stroke="#64748B" strokeWidth="0.9" />
                <path d="M170.5 177 C169.8 183 170.5 189 173.2 191.5 L182.5 191.5 C185 189 185.8 183 185.5 177 Z" fill="#CBD5E1" stroke="#475569" strokeWidth="1.1" strokeLinejoin="round" />
                <circle cx="178" cy="183.5" r="2.2" fill={accentColor} fillOpacity="0.6" style={{ transition: 'fill 300ms ease' }} />
                <path d="M171.5 178.5 L165.5 182.5 C164 183.5 164.6 186.2 166.6 185.8 L171.5 183.2 Z" fill="#DCE3EB" stroke="#475569" strokeWidth="1" strokeLinejoin="round" />
                <rect x="172.2" y="190.2" width="2.9" height="8.8" rx="1.45" fill="#DCE3EB" stroke="#475569" strokeWidth="0.85" />
                <rect x="175.9" y="190.8" width="3.0" height="10.0" rx="1.5" fill="#DCE3EB" stroke="#475569" strokeWidth="0.85" />
                <rect x="179.7" y="190.5" width="3.0" height="9.2" rx="1.5" fill="#DCE3EB" stroke="#475569" strokeWidth="0.85" />
                <rect x="183.4" y="189.5" width="2.8" height="7.5" rx="1.4" fill="#DCE3EB" stroke="#475569" strokeWidth="0.85" />
              </g>
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
});
