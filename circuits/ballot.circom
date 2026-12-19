pragma circom 2.0.0;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/mux1.circom";

// One Merkle level: hash (left,right) in the right order.
template MerkleLevel() {
    signal input cur;
    signal input sibling;
    signal input isRight; // 1 if `cur` is the right child
    signal output out;

    isRight * (1 - isRight) === 0;

    component mL = Mux1();
    mL.c[0] <== cur;     mL.c[1] <== sibling; mL.s <== isRight; // left  = isRight ? sibling : cur
    component mR = Mux1();
    mR.c[0] <== sibling; mR.c[1] <== cur;     mR.s <== isRight; // right = isRight ? cur : sibling

    component h = Poseidon(2);
    h.inputs[0] <== mL.out;
    h.inputs[1] <== mR.out;
    out <== h.out;
}

// Anonymous, weighted, one-vote-per-proposal ballot.
// Proves: "I am a leaf of the snapshot tree with root `root`, my weight is `weight`,
// I vote `choice` on `proposalId`, and `nullifier` is my unique tag for this proposal"
// -- without revealing which leaf is mine.
template Ballot(DEPTH) {
    // private
    signal input secret;
    signal input pathElements[DEPTH];
    signal input pathIndices[DEPTH];
    // public
    signal input root;
    signal input proposalId;
    signal input choice;
    signal input weight;
    signal output nullifier;

    // commitment C = Poseidon(secret): the voter shows C to the registrar at registration.
    // leaf = Poseidon(C, weight): the REGISTRAR computes this with the weight from the snapshot,
    // so a voter cannot claim a bigger weight than they were given.
    component commitH = Poseidon(1);
    commitH.inputs[0] <== secret;
    component leafH = Poseidon(2);
    leafH.inputs[0] <== commitH.out;
    leafH.inputs[1] <== weight;

    component lvl[DEPTH];
    signal cur[DEPTH + 1];
    cur[0] <== leafH.out;
    for (var i = 0; i < DEPTH; i++) {
        lvl[i] = MerkleLevel();
        lvl[i].cur <== cur[i];
        lvl[i].sibling <== pathElements[i];
        lvl[i].isRight <== pathIndices[i];
        cur[i + 1] <== lvl[i].out;
    }
    root === cur[DEPTH];

    // nullifier = Poseidon(secret, proposalId): same voter + same proposal => same tag
    component nullH = Poseidon(2);
    nullH.inputs[0] <== secret;
    nullH.inputs[1] <== proposalId;
    nullifier <== nullH.out;

    // choice is 0 or 1, and is bound into the proof
    choice * (1 - choice) === 0;
    signal choiceSq;
    choiceSq <== choice * choice;
}

component main { public [root, proposalId, choice, weight] } = Ballot(10);
