import type { TrajectoryFrame } from '@yq-edu/shared';
import type { RobotRig } from './robot-models';

export const WHEEL_RADIUS = 0.16;

/** 从轨迹积分有符号里程与连续转角，暂停、倍速、倒拖回放共用同一位置。 */
export function buildTravelTrack(frames: TrajectoryFrame[]) {
  const distance = new Float64Array(frames.length);
  const angle = new Float64Array(frames.length);
  const progress = new Float64Array(frames.length);
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    const turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
    const yaw = a.yaw + turn / 2;
    const travel = (b.x - a.x) * Math.sin(yaw) + (b.z - a.z) * Math.cos(yaw);
    angle[i] = angle[i - 1] + turn;
    distance[i] = distance[i - 1] + travel;
    progress[i] = progress[i - 1] + Math.abs(travel) + Math.abs(turn) * 0.16;
  }

  return (t: number) => {
    const n = frames.length;
    if (n < 2) return { distance: 0, angle: 0, progress: 0, forward: 0, steer: 0 };
    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const dt = frames[hi].t - frames[lo].t;
    const u = dt > 0 ? Math.max(0, Math.min(1, (t - frames[lo].t) / dt)) : 0;
    const sample = (track: Float64Array) => track[lo] + (track[hi] - track[lo]) * u;
    const ds = progress[hi] - progress[lo];
    const moving = ds > 1e-6 && t < frames[n - 1].t && t > frames[0].t;
    return {
      distance: sample(distance), angle: sample(angle), progress: sample(progress),
      forward: moving ? (distance[hi] - distance[lo]) / ds : 0,
      steer: moving ? (angle[hi] - angle[lo]) / ds : 0,
    };
  };
}

type Travel = ReturnType<ReturnType<typeof buildTravelTrack>>;

/** 两段连杆在矢状面上的解析解。脚踝抵消髋、膝的角度，支撑阶段鞋底保持水平。 */
export function poseDrive(rig: RobotRig, travel: Travel, waiting: boolean) {
  for (const wheel of rig.wheels ?? []) {
    wheel.rotation.x = (travel.distance - wheel.position.x * travel.angle) / WHEEL_RADIUS;
  }
  if (!rig.legs || !rig.bodyGroup) return;
  const quad = rig.legs.length === 4;
  const stride = quad ? 0.36 : 0.18;
  const moving = !waiting && (travel.forward !== 0 || travel.steer !== 0);
  const cycle = travel.progress / stride;
  const bounce = moving ? (quad ? 0.006 : 0.008) * Math.sin(2 * Math.PI * cycle) ** 2 : 0;
  rig.bodyGroup.position.y = bounce;
  rig.bodyGroup.position.x = !quad && moving ? -0.012 * Math.sin(2 * Math.PI * cycle) : 0;
  for (const [i, { hip, knee, ankle, soleHeight, shadow }] of rig.legs.entries()) {
    const phase = (cycle + (i === 0 || i === 3 ? 0 : 0.5)) % 1;
    const swing = Math.max(0, phase * 2 - 1);
    const offset = phase <= 0.5 ? 0.25 - phase : 0.5 * swing * swing * (3 - 2 * swing) - 0.25;
    const lift = moving ? (quad ? 0.058 : 0.032) * Math.sin(Math.PI * swing) ** 2 : 0;
    const z = moving ? stride * offset * (travel.forward - hip.position.x * travel.steer) : 0;
    const drop = hip.position.y + bounce - soleHeight - lift;
    const upper = -knee.position.y;
    const lower = -ankle.position.y;
    const cosine = (drop * drop + z * z - upper * upper - lower * lower) / (2 * upper * lower);
    const bend = (quad ? -1 : 1) * Math.acos(Math.max(-1, Math.min(1, cosine)));
    hip.rotation.x = Math.atan2(-z, drop) - Math.atan2(lower * Math.sin(bend), upper + lower * Math.cos(bend));
    knee.rotation.x = bend;
    ankle.rotation.x = -hip.rotation.x - bend;
    shadow.position.x = hip.position.x + rig.bodyGroup.position.x;
    shadow.position.z = hip.position.z + z;
    shadow.scale.setScalar(1 - lift * 7);
  }
}
