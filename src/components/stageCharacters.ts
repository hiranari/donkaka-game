import type { ChartCue, Lane } from 'donkaka-chart';
import type { JudgmentType } from '../engine/gameEngine';

export type PerformerPose = 'idle' | 'playing' | 'kamae' | 'kakegoe' | 'pose' | 'celebrate';
export type StrikeTarget = 'face' | 'rim';

export interface HandAnimationState {
  strikeTimer: number;
  strikeTarget: StrikeTarget;
  reactionKind: 'none' | 'happy' | 'miss';
  reactionTimer: number;
}

export interface PerformersState {
  left: HandAnimationState;
  right: HandAnimationState;
}

export function createInitialPerformersState(): PerformersState {
  return {
    left: {
      strikeTimer: 0,
      strikeTarget: 'face',
      reactionKind: 'none',
      reactionTimer: 0,
    },
    right: {
      strikeTimer: 0,
      strikeTarget: 'face',
      reactionKind: 'none',
      reactionTimer: 0,
    },
  };
}

export function findActiveCue(
  cues: readonly ChartCue[] | undefined,
  beat: number,
): ChartCue | undefined {
  if (!cues) return undefined;
  return cues.find((cue) => {
    const dur = cue.durationBeats ?? 1.25;
    return beat >= cue.beat && beat <= cue.beat + dur;
  });
}

export function resolvePerformerPose(
  isPlaying: boolean,
  isFinished: boolean,
  activeCue: ChartCue | undefined,
  countInRemaining: number,
): PerformerPose {
  if (isFinished) return 'celebrate';
  if (!isPlaying) return 'idle';
  if (activeCue) {
    if (activeCue.type === 'kamae') return 'kamae';
    if (activeCue.type === 'kakegoe') return 'kakegoe';
    if (activeCue.type === 'pose') return 'pose';
  }
  if (countInRemaining > 0 && countInRemaining <= 2) {
    return 'kamae';
  }
  return 'playing';
}

export function triggerPerformerStrike(
  state: PerformersState,
  lane: Lane,
): void {
  const isLeft = lane <= 1;
  const target: StrikeTarget = lane === 0 || lane === 3 ? 'rim' : 'face';
  const hand = isLeft ? state.left : state.right;
  hand.strikeTimer = 1;
  hand.strikeTarget = target;
}

export function triggerPerformerReaction(
  state: PerformersState,
  lane: Lane,
  judgment: JudgmentType,
): void {
  const hand = lane <= 1 ? state.left : state.right;
  if (judgment === 'MISS') {
    hand.reactionKind = 'miss';
    hand.reactionTimer = 0.45;
  } else {
    hand.reactionKind = 'happy';
    hand.reactionTimer = judgment === 'PERFECT' ? 0.55 : 0.35;
  }
}

export function stepPerformersState(state: PerformersState, dt: number): void {
  for (const hand of [state.left, state.right]) {
    if (hand.strikeTimer > 0) {
      hand.strikeTimer = Math.max(0, hand.strikeTimer - dt * 6.0);
    }
    if (hand.reactionTimer > 0) {
      hand.reactionTimer = Math.max(0, hand.reactionTimer - dt);
      if (hand.reactionTimer === 0) {
        hand.reactionKind = 'none';
      }
    }
  }
}

export interface BackdropDrawParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  horizonY: number;
  centerX: number;
  topWidth: number;
  bottomWidth: number;
  currentBeat: number;
  isPlaying: boolean;
  combo: number;
}

/**
 * ステージ左右奥に提灯（ちょうちん）を描画（中央上空・HUDコーナーを邪魔しない配置）
 */
export function drawFestivalLanterns({
  ctx,
  width,
  horizonY,
  centerX,
  topWidth,
  currentBeat,
  isPlaying,
  combo,
}: BackdropDrawParams): void {
  const topLeft = centerX - topWidth / 2;
  const topRight = centerX + topWidth / 2;
  const swayPhase = isPlaying ? currentBeat * Math.PI * 0.5 : performance.now() / 1200;
  const feverBoost = combo >= 10 ? 0.16 : 0;

  // 左・右の袖に2連提灯
  const wings: Array<{ startX: number; endX: number; side: -1 | 1 }> = [
    { startX: Math.max(18, topLeft * 0.22), endX: topLeft - 10, side: -1 },
    { startX: topRight + 10, endX: Math.min(width - 18, width - (width - topRight) * 0.22), side: 1 },
  ];

  for (const wing of wings) {
    if (wing.endX - wing.startX < 40) continue;
    const midX = (wing.startX + wing.endX) / 2;
    const cordY = Math.max(16, horizonY * 0.92);

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 224, 150, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(wing.startX, cordY * 0.72);
    ctx.quadraticCurveTo(midX, cordY + 10, wing.endX, cordY * 0.95);
    ctx.stroke();

    const ratios = [0.32, 0.72];
    ratios.forEach((r, idx) => {
      const lx = wing.startX + (wing.endX - wing.startX) * r;
      const ly = cordY * (0.78 + r * 0.16) + Math.sin(r * Math.PI) * 7;
      const sway = Math.sin(swayPhase + idx * 1.1 + wing.side) * 0.08;
      const lanternW = Math.max(11, Math.min(18, (wing.endX - wing.startX) * 0.11));
      const lanternH = lanternW * 1.35;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(sway);

      // 提灯のあたたかい光輪
      const glow = ctx.createRadialGradient(0, lanternH * 0.5, 2, 0, lanternH * 0.5, lanternW * 2.2);
      glow.addColorStop(0, `rgba(255, 160, 75, ${0.32 + feverBoost})`);
      glow.addColorStop(1, 'rgba(255, 120, 50, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, lanternH * 0.5, lanternW * 2.2, 0, Math.PI * 2);
      ctx.fill();

      // 提灯本体
      ctx.fillStyle = idx % 2 === 0 ? '#ef4444' : '#f59e0b';
      ctx.beginPath();
      ctx.ellipse(0, lanternH * 0.55, lanternW * 0.55, lanternH * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // 口枠（上下の黒帯）
      ctx.fillStyle = '#1f1218';
      ctx.fillRect(-lanternW * 0.34, 1, lanternW * 0.68, 3);
      ctx.fillRect(-lanternW * 0.34, lanternH - 1, lanternW * 0.68, 3);

      // 提灯の横筋
      ctx.strokeStyle = 'rgba(40, 10, 10, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-lanternW * 0.45, lanternH * 0.42);
      ctx.lineTo(lanternW * 0.45, lanternH * 0.42);
      ctx.moveTo(-lanternW * 0.45, lanternH * 0.68);
      ctx.lineTo(lanternW * 0.45, lanternH * 0.68);
      ctx.stroke();

      ctx.restore();
    });

    ctx.restore();
  }
}

export interface PerformersDrawParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  horizonY: number;
  judgeY: number;
  centerX: number;
  bottomWidth: number;
  currentBeat: number;
  isPlaying: boolean;
  pose: PerformerPose;
  activeCue?: ChartCue;
  state: PerformersState;
  combo: number;
}

/**
 * 奥行き4レーンの左右に控えるお祭り和太鼓キャラクター（左：どん太 / 右：かか丸）を描画
 */
export function drawStagePerformers({
  ctx,
  width,
  height,
  horizonY,
  judgeY,
  centerX,
  bottomWidth,
  currentBeat,
  isPlaying,
  pose,
  activeCue,
  state,
  combo,
}: PerformersDrawParams): void {
  // 中段高さ (y ≈ 0.50 * H) でのレーン外縁を計算し、レーンと重ならない袖位置に配置
  const midScale = 0.58;
  const midHalfLaneW = (bottomWidth * midScale) / 2;
  const leftWingSpace = Math.max(0, centerX - midHalfLaneW);
  const rightWingSpace = Math.max(0, width - (centerX + midHalfLaneW));
  const minWing = Math.min(leftWingSpace, rightWingSpace);

  // 極端に横幅が狭い場合のみ縮める
  if (minWing < 44) return;

  const charUnit = Math.max(18, Math.min(height * 0.165, minWing * 0.36, 46));
  const baseY = horizonY + (judgeY - horizonY) * 0.58;
  const leftX = leftWingSpace * 0.5;
  const rightX = width - rightWingSpace * 0.5;

  drawSinglePerformer({
    ctx,
    x: leftX,
    y: baseY,
    unit: charUnit,
    side: 'L',
    happiColor: '#2563eb',
    happiAccent: '#93c5fd',
    drumColor: '#3b82f6',
    handState: state.left,
    currentBeat,
    isPlaying,
    pose,
    activeCue,
    combo,
  });

  drawSinglePerformer({
    ctx,
    x: rightX,
    y: baseY,
    unit: charUnit,
    side: 'R',
    happiColor: '#dc2626',
    happiAccent: '#fca5a5',
    drumColor: '#ef4444',
    handState: state.right,
    currentBeat,
    isPlaying,
    pose,
    activeCue,
    combo,
  });
}

interface SinglePerformerParams {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  unit: number;
  side: 'L' | 'R';
  happiColor: string;
  happiAccent: string;
  drumColor: string;
  handState: HandAnimationState;
  currentBeat: number;
  isPlaying: boolean;
  pose: PerformerPose;
  activeCue?: ChartCue;
  combo: number;
}

function drawSinglePerformer({
  ctx,
  x,
  y,
  unit,
  side,
  happiColor,
  happiAccent,
  drumColor,
  handState,
  currentBeat,
  isPlaying,
  pose,
  activeCue,
  combo,
}: SinglePerformerParams): void {
  const dir = side === 'L' ? 1 : -1; // 内側（レーン方向）を向く
  const beatWave = isPlaying
    ? Math.abs(Math.sin(currentBeat * Math.PI))
    : Math.abs(Math.sin(performance.now() / 650));

  let bobY = -beatWave * unit * (pose === 'kakegoe' || pose === 'celebrate' ? 0.22 : 0.1);
  if (pose === 'kamae') {
    bobY = unit * 0.06; // 重心を少し落として構える
  }

  const strike = handState.strikeTimer;
  const isCueTargeted =
    !activeCue?.hand ||
    activeCue.hand === 'both' ||
    activeCue.hand === side;

  ctx.save();
  ctx.translate(x, y);

  // 木製の舞台お立ち台（影＆ステージ板）
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.beginPath();
  ctx.ellipse(0, unit * 1.15, unit * 1.15, unit * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#4a2c1d';
  ctx.strokeStyle = 'rgba(255, 215, 130, 0.32)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-unit * 1.05, unit * 0.92, unit * 2.1, unit * 0.28, 6);
  ctx.fill();
  ctx.stroke();

  // フィニッシュ・フィーバー時の金色後光
  if ((pose === 'pose' && isCueTargeted) || combo >= 10) {
    ctx.save();
    ctx.translate(0, bobY - unit * 0.1);
    const halo = ctx.createRadialGradient(0, 0, unit * 0.2, 0, 0, unit * 1.5);
    halo.addColorStop(0, 'rgba(255, 209, 102, 0.42)');
    halo.addColorStop(1, 'rgba(255, 209, 102, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, unit * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // --- 相棒のミニ和太鼓（キャラクターの内側手前） ---
  const drumX = dir * unit * 0.68;
  const drumY = unit * 0.52;
  const drumSquash = 1 + strike * 0.12;

  ctx.save();
  ctx.translate(drumX, drumY);
  ctx.scale(drumSquash, 2 - drumSquash);

  // 太鼓の脚
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = Math.max(2, unit * 0.11);
  ctx.beginPath();
  ctx.moveTo(-unit * 0.25, unit * 0.15);
  ctx.lineTo(-unit * 0.36, unit * 0.44);
  ctx.moveTo(unit * 0.25, unit * 0.15);
  ctx.lineTo(unit * 0.36, unit * 0.44);
  ctx.stroke();

  // 太鼓の胴
  ctx.fillStyle = '#9a3412';
  ctx.strokeStyle = '#431407';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(0, unit * 0.08, unit * 0.48, unit * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 太鼓の皮（上面）
  ctx.fillStyle = '#fef3c7';
  ctx.strokeStyle = drumColor;
  ctx.lineWidth = Math.max(2, unit * 0.09);
  ctx.beginPath();
  ctx.ellipse(0, -unit * 0.04, unit * 0.44, unit * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 打撃ヒット閃光
  if (strike > 0.15) {
    const hitOffsetX = handState.strikeTarget === 'rim' ? -dir * unit * 0.28 : 0;
    ctx.fillStyle =
      handState.strikeTarget === 'rim'
        ? `rgba(125, 211, 252, ${strike})`
        : `rgba(255, 209, 102, ${strike})`;
    ctx.beginPath();
    ctx.arc(hitOffsetX, -unit * 0.05, unit * (0.24 + strike * 0.16), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // --- キャラクター本体 ---
  ctx.save();
  ctx.translate(-dir * unit * 0.15, bobY);

  // 胴体（法被・はっぴ）
  ctx.fillStyle = happiColor;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-unit * 0.44, unit * 0.08, unit * 0.88, unit * 0.82, unit * 0.22);
  ctx.fill();
  ctx.stroke();

  // 白い襟・帯
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.moveTo(-unit * 0.16, unit * 0.08);
  ctx.lineTo(0, unit * 0.42);
  ctx.lineTo(unit * 0.16, unit * 0.08);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ffd166';
  ctx.fillRect(-unit * 0.44, unit * 0.56, unit * 0.88, unit * 0.12);

  // 頭部
  const headY = -unit * 0.24;
  ctx.fillStyle = '#fde6c4';
  ctx.strokeStyle = '#451a03';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, headY, unit * 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // ねじり鉢巻
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-unit * 0.4, headY - unit * 0.24, unit * 0.8, unit * 0.16);
  ctx.fillStyle = happiColor;
  ctx.beginPath();
  ctx.moveTo(-unit * 0.34, headY - unit * 0.24);
  ctx.lineTo(-unit * 0.1, headY - unit * 0.08);
  ctx.lineTo(unit * 0.02, headY - unit * 0.08);
  ctx.lineTo(-unit * 0.22, headY - unit * 0.24);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(unit * 0.05, headY - unit * 0.24);
  ctx.lineTo(unit * 0.28, headY - unit * 0.08);
  ctx.lineTo(unit * 0.38, headY - unit * 0.08);
  ctx.lineTo(unit * 0.17, headY - unit * 0.24);
  ctx.closePath();
  ctx.fill();

  // 鉢巻の結び目（外側）
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-dir * unit * 0.42, headY - unit * 0.16, unit * 0.1, 0, Math.PI * 2);
  ctx.fill();

  // ほっぺ
  ctx.fillStyle = 'rgba(248, 113, 113, 0.5)';
  ctx.beginPath();
  ctx.arc(-unit * 0.22, headY + unit * 0.1, unit * 0.08, 0, Math.PI * 2);
  ctx.arc(unit * 0.22, headY + unit * 0.1, unit * 0.08, 0, Math.PI * 2);
  ctx.fill();

  // 表情（目・口）
  drawFaceExpression(ctx, 0, headY, unit, dir, pose, handState.reactionKind);

  // バチ＆腕のモーション
  drawArmsAndBachi({
    ctx,
    unit,
    dir,
    happiAccent,
    pose,
    isCueTargeted,
    strike,
    strikeTarget: handState.strikeTarget,
    beatWave,
  });

  ctx.restore();

  // 掛け声吹き出し（kakegoe / kamae / pose のラベル表示・上端はみ出し防止）
  if (activeCue?.label && isCueTargeted) {
    ctx.save();
    ctx.font = `900 ${Math.max(10, Math.round(unit * 0.34))}px "Noto Sans JP", sans-serif`;
    const textW = ctx.measureText(activeCue.label).width;
    const padX = Math.max(8, unit * 0.24);
    const bw = textW + padX * 2;
    const bh = Math.max(18, unit * 0.54);
    const bubbleY = Math.max(-y + bh / 2 + 28, bobY - unit * 1.15);

    ctx.fillStyle = '#ffd166';
    ctx.strokeStyle = '#451a03';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-bw / 2, bubbleY - bh / 2, bw, bh, bh / 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#2d0c00';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(activeCue.label, 0, bubbleY + 0.5);
    ctx.restore();
  }

  ctx.restore();
}

function drawFaceExpression(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  unit: number,
  dir: number,
  pose: PerformerPose,
  reaction: HandAnimationState['reactionKind'],
): void {
  const eyeOffsetX = unit * 0.14;
  const eyeY = cy + unit * 0.01;
  ctx.strokeStyle = '#1e1b4b';
  ctx.fillStyle = '#1e1b4b';
  ctx.lineWidth = Math.max(1.5, unit * 0.055);
  ctx.lineCap = 'round';

  if (reaction === 'miss') {
    // > < 表情
    ctx.beginPath();
    ctx.moveTo(cx - eyeOffsetX - unit * 0.06, eyeY - unit * 0.05);
    ctx.lineTo(cx - eyeOffsetX + unit * 0.03, eyeY);
    ctx.lineTo(cx - eyeOffsetX - unit * 0.06, eyeY + unit * 0.05);
    ctx.moveTo(cx + eyeOffsetX + unit * 0.06, eyeY - unit * 0.05);
    ctx.lineTo(cx + eyeOffsetX - unit * 0.03, eyeY);
    ctx.lineTo(cx + eyeOffsetX + unit * 0.06, eyeY + unit * 0.05);
    ctx.stroke();
  } else if (reaction === 'happy' || pose === 'pose' || pose === 'celebrate') {
    // にっこり ^ ^ 目
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(cx + s * eyeOffsetX, eyeY + unit * 0.03, unit * 0.06, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }
  } else {
    // 通常・構えのパッチリ目
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(cx + s * eyeOffsetX + dir * unit * 0.02, eyeY, unit * 0.055, 0, Math.PI * 2);
      ctx.fill();
    }
    if (pose === 'kamae') {
      // きりっと眉
      ctx.beginPath();
      ctx.moveTo(cx - eyeOffsetX - unit * 0.06, eyeY - unit * 0.11);
      ctx.lineTo(cx - eyeOffsetX + unit * 0.05, eyeY - unit * 0.07);
      ctx.moveTo(cx + eyeOffsetX + unit * 0.06, eyeY - unit * 0.11);
      ctx.lineTo(cx + eyeOffsetX - unit * 0.05, eyeY - unit * 0.07);
      ctx.stroke();
    }
  }

  // 口
  ctx.beginPath();
  if (pose === 'kakegoe' || pose === 'pose' || pose === 'celebrate') {
    ctx.fillStyle = '#e11d48';
    ctx.arc(cx + dir * unit * 0.02, cy + unit * 0.18, unit * 0.08, 0, Math.PI);
    ctx.fill();
  } else {
    ctx.arc(cx + dir * unit * 0.02, cy + unit * 0.16, unit * 0.07, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  }
}

function drawArmsAndBachi({
  ctx,
  unit,
  dir,
  happiAccent,
  pose,
  isCueTargeted,
  strike,
  strikeTarget,
  beatWave,
}: {
  ctx: CanvasRenderingContext2D;
  unit: number;
  dir: number;
  happiAccent: string;
  pose: PerformerPose;
  isCueTargeted: boolean;
  strike: number;
  strikeTarget: StrikeTarget;
  beatWave: number;
}): void {
  // 腕の起点（肩）
  const shoulderX = dir * unit * 0.34;
  const shoulderY = unit * 0.24;

  // バチ角度計算
  let armAngle: number;
  if (strike > 0.05) {
    // 打ち下ろしスイング（フチなら少し手前角度）
    const hitAngle = strikeTarget === 'rim' ? 0.28 : 0.48;
    armAngle = dir * (hitAngle - (1 - strike) * 0.25);
  } else if (pose === 'kamae' && isCueTargeted) {
    // 構えポーズ：バチを高く斜めに構える
    armAngle = -dir * 1.15;
  } else if ((pose === 'kakegoe' || pose === 'pose' || pose === 'celebrate') && isCueTargeted) {
    // 掛け声・キメ・勝利：元気よくバンザイ振り上げ
    armAngle = -dir * (1.35 + beatWave * 0.2);
  } else {
    // リズム待機：太鼓の上で軽くバウンス
    armAngle = dir * (-0.35 + beatWave * 0.22);
  }

  ctx.save();
  ctx.translate(shoulderX, shoulderY);
  ctx.rotate(armAngle);

  // 袖・腕
  ctx.strokeStyle = happiAccent;
  ctx.lineWidth = Math.max(4, unit * 0.22);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(dir * unit * 0.42, unit * 0.05);
  ctx.stroke();

  // 手
  ctx.fillStyle = '#fde6c4';
  ctx.beginPath();
  ctx.arc(dir * unit * 0.44, unit * 0.05, unit * 0.11, 0, Math.PI * 2);
  ctx.fill();

  // バチ（白木のバチ）
  ctx.strokeStyle = '#fef08a';
  ctx.lineWidth = Math.max(2.5, unit * 0.1);
  ctx.beginPath();
  ctx.moveTo(dir * unit * 0.38, unit * 0.05);
  ctx.lineTo(dir * unit * 0.88, -unit * 0.08);
  ctx.stroke();

  ctx.restore();
}
