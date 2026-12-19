// Compiles the circuit and runs a LOCAL Groth16 setup.
// DEV ONLY: single-party "ceremony" with fixed entropy. NOT secure for production.
import { execSync } from "node:child_process";
import fs from "node:fs";
const run = (c, cwd) => { console.log("> " + c); execSync(c, { stdio: "inherit", cwd }); };

fs.rmSync("build", { recursive: true, force: true });
fs.mkdirSync("build", { recursive: true });

// circom2 (WASM build) only writes outputs reliably from inside the circuit's directory.
run("npx circom2 ballot.circom --r1cs --wasm --sym -l ../node_modules", "circuits");
fs.renameSync("circuits/ballot_js", "build/ballot_js");
fs.renameSync("circuits/ballot.r1cs", "build/ballot.r1cs");
fs.renameSync("circuits/ballot.sym", "build/ballot.sym");

run("npx snarkjs powersoftau new bn128 13 build/pot13_0.ptau");
run('npx snarkjs powersoftau contribute build/pot13_0.ptau build/pot13_1.ptau --name="dev" -e="dev entropy only"');
run("npx snarkjs powersoftau prepare phase2 build/pot13_1.ptau build/pot13_final.ptau");
run("npx snarkjs groth16 setup build/ballot.r1cs build/pot13_final.ptau build/ballot_0.zkey");
run('npx snarkjs zkey contribute build/ballot_0.zkey build/ballot.zkey --name="dev" -e="dev entropy only"');
run("npx snarkjs zkey export verificationkey build/ballot.zkey build/verification_key.json");
console.log("\nDone. Circuit + keys in build/");
