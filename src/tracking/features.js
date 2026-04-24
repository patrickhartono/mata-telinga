// Pure feature-extraction helpers: landmarks/matrix -> features.
// No side effects, no DOM, no imports.

// MediaPipe Face Landmarker landmark indices.
const LEFT_EYE_OUTER = 33;
const RIGHT_EYE_OUTER = 263;
const NOSE_TIP = 1;

/**
 * Normalized Euclidean distance between the outer eye landmarks.
 * MediaPipe returns landmarks in [0,1] image space, so this is
 * unitless (image-fraction). Depth proxy: larger = closer to camera.
 *
 * @param {Array<{x:number, y:number, z:number}>} landmarks
 * @returns {number}
 */
export function extractInterocularDistance(landmarks) {
  const a = landmarks[LEFT_EYE_OUTER];
  const b = landmarks[RIGHT_EYE_OUTER];
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Midpoint of the two outer eye landmarks in normalized [0,1] image space
 * (raw, not mirrored). Used by Phase 2's particle-field anchor. Added to
 * Phase 1's feature set as a purely additive extension — existing fields
 * (IOD, nose, rotation) retain their original semantics.
 *
 * @param {Array<{x:number, y:number, z:number}>} landmarks
 * @returns {{x:number, y:number}}
 */
export function extractEyeMidpoint(landmarks) {
  const a = landmarks[LEFT_EYE_OUTER];
  const b = landmarks[RIGHT_EYE_OUTER];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Nose tip position in [0,1] image space (raw, not mirrored).
 * Video dimensions are accepted for future use (e.g. pixel-space output)
 * but not needed here: MediaPipe already returns normalized coords.
 *
 * @param {Array<{x:number, y:number, z:number}>} landmarks
 * @param {number} _videoWidth
 * @param {number} _videoHeight
 * @returns {{x:number, y:number}}
 */
export function extractNose(landmarks, _videoWidth, _videoHeight) {
  const n = landmarks[NOSE_TIP];
  return { x: n.x, y: n.y };
}

/**
 * Extract YXZ Euler angles from MediaPipe's facial transformation matrix.
 * Returned angles are radians: pitch (up/down nod), yaw (left/right turn),
 * roll (head tilt).
 *
 * Convention: the 16-element flat array is treated as COLUMN-MAJOR, so
 * element at row r, column c lives at index c*4 + r. This matches the
 * OpenGL / THREE.js convention (Matrix4.fromArray uses column-major).
 * The user-facing plan flagged this as a deviation from "row-major" in
 * the prompt — if DoD rotation checks come out axis-swapped, flip the
 * indexing to row-major (m[r*4+c]) here.
 *
 * YXZ decomposition for R = Ry(yaw) * Rx(pitch) * Rz(roll):
 *   m[1][2] = -sin(pitch)            → pitch = asin(-m[1][2])
 *   m[0][2] = sin(yaw)*cos(pitch)    → yaw   = atan2(m[0][2], m[2][2])
 *   m[1][0] = cos(pitch)*sin(roll)   → roll  = atan2(m[1][0], m[1][1])
 *
 * @param {ArrayLike<number>} matrix  16-element flat 4x4 matrix.
 * @returns {{pitch:number, yaw:number, roll:number}}
 */
export function extractRotation(matrix) {
  // Column-major: m[row + col*4].
  const m12 = matrix[9];   // row 1, col 2
  const m02 = matrix[8];   // row 0, col 2
  const m22 = matrix[10];  // row 2, col 2
  const m10 = matrix[1];   // row 1, col 0
  const m11 = matrix[5];   // row 1, col 1

  const clamped = Math.max(-1, Math.min(1, -m12));
  const pitch = Math.asin(clamped);
  const yaw = Math.atan2(m02, m22);
  const roll = Math.atan2(m10, m11);

  return { pitch, yaw, roll };
}
