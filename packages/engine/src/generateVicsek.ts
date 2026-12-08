import { Quaternion } from 'three';
import type { Vector3Tuple } from 'three';
import type { Cubie, CubieType } from './types';
import { createPuzzleConfig } from './generateMenger';

/** Build the center-and-six-faces variant of the 3D Vicsek fractal. */
export const generateVicsek = (level: number): Cubie[] => {
  const config = createPuzzleConfig(level);
  let positions: Vector3Tuple[] = [[0, 0, 0]];
  const offsets: Vector3Tuple[] = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (let scale = 3 ** (config.level - 1); scale >= 1; scale /= 3) {
    positions = positions.flatMap(([x, y, z]) => offsets.map(([dx, dy, dz]): Vector3Tuple => [x + dx * scale, y + dy * scale, z + dz * scale]));
  }
  return positions.map((position) => {
    const exposed = position.filter((value) => Math.abs(value) === config.extent).length;
    const type: CubieType = exposed >= 3 ? 'corner' : exposed === 2 ? 'edge' : exposed === 1 ? 'outer' : 'innerWall';
    return { id: `V${config.level}_${position.join('_')}`, homePosition: position, currentPosition: position, orientation: new Quaternion(), type };
  });
};
