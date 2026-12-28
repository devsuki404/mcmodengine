/**
 * Small matrix helpers for Bedrock bones. Matrices are flat arrays of 16 numbers, row by row.
 * Bedrock rotates a bone around its pivot: x first, then y, then z, with x and z turning the way Java does (y points up here).
 */
const BoneMath = (() => {
    const RAD = Math.PI / 180;
    const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

    function multiply(a, b) {
        const o = new Array(16);
        for (let r = 0; r < 16; r += 4) {
            const a0 = a[r], a1 = a[r + 1], a2 = a[r + 2], a3 = a[r + 3];
            o[r] = a0 * b[0] + a1 * b[4] + a2 * b[8] + a3 * b[12];
            o[r + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9] + a3 * b[13];
            o[r + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10] + a3 * b[14];
            o[r + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11] + a3 * b[15];
        }
        return o;
    }

    const apply = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];

    /** Rotation in degrees, as Bedrock geometry and animations write it. */
    function rotation(x, y, z) {
        const cx = Math.cos(x * RAD), sx = Math.sin(x * RAD), cy = Math.cos(y * RAD), sy = Math.sin(y * RAD), cz = Math.cos(z * RAD), sz = Math.sin(z * RAD);
        // Rz * Ry * Rx in a space where y points down, turned over to y up
        return [
            cz * cy, -(cz * sy * sx - sz * cx), cz * sy * cx + sz * sx, 0,
            -(sz * cy), sz * sy * sx + cz * cx, -(sz * sy * cx - cz * sx), 0,
            -sy, -(cy * sx), cy * cx, 0,
            0, 0, 0, 1
        ];
    }

    /** parent * move(position) * turn and scale around the pivot. */
    function bone(parent, pivot, rot, position, scale) {
        const [px, py, pz] = pivot;
        let m = rotation(rot[0], rot[1], rot[2]);
        if (scale) for (let r = 0; r < 12; r += 4) { m[r] *= scale[0]; m[r + 1] *= scale[1]; m[r + 2] *= scale[2]; }
        const ox = position ? position[0] : 0, oy = position ? position[1] : 0, oz = position ? position[2] : 0;
        m[3] = px + ox - (m[0] * px + m[1] * py + m[2] * pz);
        m[7] = py + oy - (m[4] * px + m[5] * py + m[6] * pz);
        m[11] = pz + oz - (m[8] * px + m[9] * py + m[10] * pz);
        return parent ? multiply(parent, m) : m;
    }

    /** Matrices of every bone. pose: Map(name -> { rotation, position, scale }) added to the rest pose. */
    function matrices(bones, pose) {
        const byName = new Map(bones.map(b => [String(b.name).toLowerCase(), b])), out = new Map();
        const get = (b, depth) => {
            const key = String(b.name).toLowerCase();
            if (out.has(key)) return out.get(key);
            const parent = b.parent && depth < 64 ? byName.get(String(b.parent).toLowerCase()) : null;
            const p = pose && pose.get(key), r = b.rotation || [0, 0, 0], a = p && p.rotation;
            const m = bone(parent && parent !== b ? get(parent, depth + 1) : null, b.pivot || [0, 0, 0], a ? [r[0] + a[0], r[1] + a[1], r[2] + a[2]] : r, p && p.position, p && p.scale);
            out.set(key, m);
            return m;
        };
        for (const b of bones) get(b, 0);
        return out;
    }

    /** The eight corners of a cube after its own rotation. */
    function corners(cube) {
        const inf = cube.inflate || 0, [ox, oy, oz] = cube.origin, [w, h, d] = cube.size;
        const xs = [ox - inf, ox + w + inf], ys = [oy - inf, oy + h + inf], zs = [oz - inf, oz + d + inf];
        const m = cube.rotation && cube.rotation.some(Boolean) ? bone(null, cube.pivot || [ox + w / 2, oy + h / 2, oz + d / 2], cube.rotation) : null;
        const out = [];
        for (const x of xs) for (const y of ys) for (const z of zs) out.push(m ? apply(m, x, y, z) : [x, y, z]);
        return out;
    }

    /** { min, max } around all cubes in a pose, or null for a model without cubes. */
    function bounds(bones, mats = matrices(bones), filter = null) {
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (const b of bones) {
            if (filter && !filter(b)) continue;
            const m = mats.get(String(b.name).toLowerCase());
            for (const c of b.cubes || []) for (const p of corners(c)) {
                const q = apply(m, p[0], p[1], p[2]);
                for (let i = 0; i < 3; i++) { if (q[i] < min[i]) min[i] = q[i]; if (q[i] > max[i]) max[i] = q[i]; }
            }
        }
        return min[0] === Infinity ? null : { min, max };
    }

    return { identity, multiply, apply, rotation, bone, matrices, corners, bounds };
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { BoneMath };
} else if (typeof self !== 'undefined') {
    self.BoneMath = BoneMath;
}
