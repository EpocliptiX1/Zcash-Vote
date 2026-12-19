// Browser stand-in for Node's `assert` (circomlibjs imports it).
export default function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
assert.equal = (a, b, m) => { if (a != b) throw new Error(m || `assert.equal: ${a} != ${b}`); };
assert.ok = assert;
