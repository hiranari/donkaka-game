import { useRef, useState } from 'react';
import { LANE_DEFINITIONS, type Lane } from 'donkaka-chart';

interface Props {
  onHitLane: (lane: Lane) => void;
  externalPressedLanes?: readonly boolean[];
}

/**
 * コンセプトB：判定ライン付近〜画面下端を直接タップする4分割マルチタッチ領域
 * 下部パッドの箱をなくし、Canvas上の4レーンと一体化する透明オーバーレイ。
 */
export function TouchPads({ onHitLane, externalPressedLanes }: Props) {
  const [pressedLanes, setPressedLanes] = useState<[boolean, boolean, boolean, boolean]>([
    false,
    false,
    false,
    false,
  ]);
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
    <div
      className="direct-lane-zones"
      role="group"
      aria-label="4レーン直接タップ領域"
    >
      {LANE_DEFINITIONS.map((laneDef) => {
        const isActive =
          pressedLanes[laneDef.lane] ||
          Boolean(externalPressedLanes?.[laneDef.lane]);

        return (
          <button
            key={laneDef.lane}
            type="button"
            aria-label={`${laneDef.label}（${laneDef.hand === 'L' ? '左手' : '右手'}）`}
            className={`lane-tap-zone lane-tap-${laneDef.lane} ${isActive ? 'is-active' : ''}`}
            style={
              {
                '--zone-glow': laneDef.glowColor,
              } as React.CSSProperties
            }
            onPointerDown={(e) => handlePointerDown(laneDef.lane, e)}
            onPointerUp={handlePointerRelease}
            onPointerCancel={handlePointerRelease}
            onContextMenu={(e) => e.preventDefault()}
          >
            <span className="zone-key-hint">{laneDef.defaultKey}</span>
          </button>
        );
      })}
    </div>
  );
}
