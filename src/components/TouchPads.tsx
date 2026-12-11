import { useRef, useState } from 'react';
import { LANE_DEFINITIONS, type Lane } from 'donkaka-chart';

interface Props {
  onHitLane: (lane: Lane) => void;
  externalPressedLanes?: readonly boolean[];
}

export function TouchPads({ onHitLane, externalPressedLanes }: Props) {
  const [pressedLanes, setPressedLanes] = useState<[boolean, boolean, boolean, boolean]>([
    false,
    false,
    false,
    false,
  ]);
  // マルチタッチ対応: pointerId ごとに押下中のレーンを管理
  const activePointersRef = useRef<Map<number, Lane>>(new Map());

  const syncPressedState = () => {
    const next: [boolean, boolean, boolean, boolean] = [
      false,
      false,
      false,
      false,
    ];
    for (const lane of activePointersRef.current.values()) {
      next[lane] = true;
    }
    setPressedLanes(next);
  };

  const handlePointerDown = (
    lane: Lane,
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unsupported
    }
    activePointersRef.current.set(e.pointerId, lane);
    syncPressedState();
    onHitLane(lane);
  };

  const handlePointerRelease = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (activePointersRef.current.delete(e.pointerId)) {
      syncPressedState();
    }
  };

  return (
    <div className="touch-pads" role="group" aria-label="太鼓タップパッド">
      {LANE_DEFINITIONS.map((laneDef) => {
        const isActive =
          pressedLanes[laneDef.lane] ||
          Boolean(externalPressedLanes?.[laneDef.lane]);

        return (
          <button
            key={laneDef.lane}
            type="button"
            className={`pad-btn pad-lane-${laneDef.lane} ${isActive ? 'is-active' : ''}`}
            style={
              {
                '--pad-color': laneDef.color,
                '--pad-glow': laneDef.glowColor,
              } as React.CSSProperties
            }
            onPointerDown={(e) => handlePointerDown(laneDef.lane, e)}
            onPointerUp={handlePointerRelease}
            onPointerCancel={handlePointerRelease}
            onContextMenu={(e) => e.preventDefault()}
          >
            <span className="pad-hand-badge">
              {laneDef.hand === 'L' ? '左手' : '右手'}
            </span>
            <span className="pad-main-label">{laneDef.label}</span>
            <span className="pad-sub-label">
              {laneDef.position === '面' ? 'ドン' : 'カ'} / Key:{' '}
              {laneDef.defaultKey}
            </span>
          </button>
        );
      })}
    </div>
  );
}
